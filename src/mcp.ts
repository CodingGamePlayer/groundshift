import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { brief, detail } from './brief.js'
import { agent, readState } from './ops.js'
import type { Store } from './store.js'

const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const INSTRUCTIONS = `This project uses groundshift to record what a person asked for, what was decided, and the work based on those decisions.
1. Start every conversation with brief. Do not ask again about things already decided.
2. When the person asks for work, save their exact words with record_ask, then add_step for each role.
3. When something needs deciding, do not decide it yourself. Use propose_decision. A person approves it on their screen.
4. When two documents, or a document and a decision, disagree, do not pick one. Use raise_conflict with both sides.
5. When you finish a step, list every decision you actually followed in basis. If one of them changes later, this work comes back for review.
6. While waiting for a person, say so. Do not carry on as if it were approved.
Write records in the language the person uses.`

export function createMcp(store: Store): McpServer {
  const server = new McpServer({ name: 'groundshift', version: VERSION }, { instructions: INSTRUCTIONS })
  const by = z.string().min(1).describe('Role or name of the agent writing this, e.g. planning, design, dev')
  const ask = z.string().describe('Ask id (a-...)')
  const step = z.string().describe('Step id (s-...)')
  const side = z.object({
    source: z.string().describe('Decision id (d-...), or path and place in a document'),
    says: z.string().describe('What that source says'),
  })

  const reply = (run: () => string) => {
    try {
      return { content: [{ type: 'text' as const, text: run() }] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] }
    }
  }

  server.registerTool(
    'brief',
    { description: 'Read the decisions in force and the open asks. Call it when a conversation starts and to check whether a person has answered.', inputSchema: {}, annotations: { readOnlyHint: true } },
    () => reply(() => brief(readState(store))),
  )
  server.registerTool(
    'show',
    { description: 'Read the original record for an id and everything related to it, such as why something was decided and what was rejected.', inputSchema: { id: z.string() }, annotations: { readOnlyHint: true } },
    ({ id }) => reply(() => detail(readState(store), id)),
  )
  server.registerTool(
    'record_ask',
    { description: 'Save what the person asked for, in their exact words. Do not summarize.', inputSchema: { by, text: z.string().describe('Exact words') } },
    ({ by, text }) => reply(() => `Recorded ask ${agent.recordAsk(store, by, text).id}.`),
  )
  server.registerTool(
    'add_step',
    { description: 'Split an ask into pieces of work, one per role.', inputSchema: { by, ask, role: z.string().describe('Role that will do it'), title: z.string().describe('The work') } },
    ({ by, ...input }) => reply(() => `Added step ${agent.addStep(store, by, input).id}.`),
  )
  server.registerTool(
    'update_step',
    {
      description: 'Start or finish a step. To finish, list every decision you followed in basis. A replaced decision is refused.',
      inputSchema: {
        by, step,
        status: z.enum(['doing', 'done']),
        note: z.string().default('').describe('When finishing: the result, such as files, PR, what you checked'),
        basis: z.array(z.string()).default([]).describe('Ids of the decisions followed (d-...)'),
        no_basis_reason: z.string().optional().describe('Only if no decision was followed: why'),
      },
    },
    ({ by, no_basis_reason, ...input }) =>
      reply(() => {
        agent.updateStep(store, by, { ...input, noBasis: no_basis_reason })
        return `${input.status === 'done' ? 'Finished' : 'Started'} step ${input.step}.`
      }),
  )
  server.registerTool(
    'propose_decision',
    {
      description: 'Put something that needs deciding in front of a person. It is not a decision until they approve it. To change an existing decision, set supersedes.',
      inputSchema: {
        by, ask, step: step.optional(),
        topic: z.string().describe('Short topic. Only one decision per topic is in force'),
        what: z.string().describe('The decision, in a sentence or two'),
        why: z.string(),
        rejected: z.array(z.object({ what: z.string(), why: z.string() })).default([]).describe('Options considered and rejected. Do not invent any'),
        supersedes: z.string().optional().describe('Id of the decision to replace (d-...)'),
      },
    },
    ({ by, ...input }) => reply(() => `Proposed ${agent.proposeDecision(store, by, input).id}. It becomes a decision once a person approves it on their screen.`),
  )
  server.registerTool(
    'raise_conflict',
    {
      description: 'When two sources disagree, put both in front of a person instead of picking one.',
      inputSchema: { by, ask, step: step.optional(), topic: z.string(), question: z.string().describe('What the person has to settle, in one sentence'), a: side, b: side },
    },
    ({ by, ...input }) => reply(() => `Raised conflict ${agent.raiseConflict(store, by, input).id}. Wait for the ruling.`),
  )
  server.registerTool(
    'finish_ask',
    { description: 'Report the result once every step of the ask is done.', inputSchema: { by, ask, result: z.string() } },
    ({ by, ...input }) =>
      reply(() => {
        agent.finishAsk(store, by, input)
        return `Finished ask ${input.ask}.`
      }),
  )
  return server
}

export async function serveMcp(store: Store) {
  await createMcp(store).connect(new StdioServerTransport())
}

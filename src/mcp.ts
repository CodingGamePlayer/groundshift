import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { brief, detail } from './brief.js'
import { agent, readState } from './ops.js'
import type { Store } from './store.js'

const INSTRUCTIONS = `이 프로젝트는 사람의 지시, 확정된 결정, 그 결정을 근거로 한 일을 groundshift에 남깁니다.
1. 대화를 시작하면 brief를 읽습니다. 이미 정한 것은 다시 묻지 않습니다.
2. 사람이 일을 시키면 record_ask에 한 말을 그대로 남기고, 역할마다 add_step을 만듭니다.
3. 정해야 할 것이 나오면 스스로 정하지 말고 propose_decision으로 올립니다. 확정은 사람이 화면에서 합니다.
4. 문서끼리, 또는 문서와 결정이 다른 말을 하면 하나를 고르지 말고 raise_conflict로 양쪽을 올립니다.
5. 단계를 끝낼 때는 실제로 따른 결정을 basis에 빠짐없이 적습니다. 나중에 그 결정이 바뀌면 이 일을 다시 보게 됩니다.
6. 사람을 기다리는 동안에는 기다린다고 알리고, 승인된 것처럼 진행하지 않습니다.`

export function createMcp(store: Store): McpServer {
  const server = new McpServer({ name: 'groundshift', version: '0.1.0' }, { instructions: INSTRUCTIONS })
  const by = z.string().min(1).describe('남기는 에이전트의 역할이나 이름. 예: 기획, 디자인, 개발')
  const ask = z.string().describe('지시 번호 (a-...)')
  const step = z.string().describe('단계 번호 (s-...)')
  const side = z.object({
    source: z.string().describe('출처. 결정이면 번호(d-...), 문서면 경로와 위치'),
    says: z.string().describe('그 출처에 적힌 글'),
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
    { description: '지금 유효한 결정과 끝나지 않은 지시를 읽는다. 대화를 시작할 때, 사람의 답을 확인할 때 부른다.', inputSchema: {}, annotations: { readOnlyHint: true } },
    () => reply(() => brief(readState(store))),
  )
  server.registerTool(
    'show',
    { description: '번호 하나의 원문과 관련 기록을 모두 읽는다. 결정의 이유와 버린 안이 궁금할 때 부른다.', inputSchema: { id: z.string() }, annotations: { readOnlyHint: true } },
    ({ id }) => reply(() => detail(readState(store), id)),
  )
  server.registerTool(
    'record_ask',
    { description: '사람이 시킨 일을 한 말 그대로 남긴다. 요약하지 않는다.', inputSchema: { by, text: z.string().describe('사람이 한 말 그대로') } },
    ({ by, text }) => reply(() => `지시 ${agent.recordAsk(store, by, text).id}을(를) 남겼습니다.`),
  )
  server.registerTool(
    'add_step',
    { description: '지시 하나를 이루는 일을 역할별로 나눠 남긴다.', inputSchema: { by, ask, role: z.string().describe('맡을 역할'), title: z.string().describe('할 일') } },
    ({ by, ...input }) => reply(() => `단계 ${agent.addStep(store, by, input).id}을(를) 만들었습니다.`),
  )
  server.registerTool(
    'update_step',
    {
      description: '단계를 시작하거나 끝낸다. 끝낼 때는 따른 결정을 모두 basis에 적는다. 바뀐 결정을 근거로는 끝낼 수 없다.',
      inputSchema: {
        by, step,
        status: z.enum(['doing', 'done']),
        note: z.string().default('').describe('끝낼 때는 결과. 파일, PR, 확인한 것'),
        basis: z.array(z.string()).default([]).describe('근거로 삼은 결정 번호 (d-...)'),
        no_basis_reason: z.string().optional().describe('따른 결정이 정말 없을 때만 그 이유'),
      },
    },
    ({ by, no_basis_reason, ...input }) =>
      reply(() => {
        agent.updateStep(store, by, { ...input, noBasis: no_basis_reason })
        return `단계 ${input.step}을(를) ${input.status === 'done' ? '끝냈습니다' : '시작했습니다'}.`
      }),
  )
  server.registerTool(
    'propose_decision',
    {
      description: '정해야 할 것을 사람에게 올린다. 사람이 승인하기 전에는 결정이 아니다. 있던 결정을 바꾸자는 제안이면 supersedes를 적는다.',
      inputSchema: {
        by, ask, step: step.optional(),
        topic: z.string().describe('짧은 주제. 같은 주제에는 유효한 결정이 하나만 있다'),
        what: z.string().describe('무엇으로 정할지 한두 문장'),
        why: z.string(),
        rejected: z.array(z.object({ what: z.string(), why: z.string() })).default([]).describe('검토하고 버린 안. 지어내지 않는다'),
        supersedes: z.string().optional().describe('대신할 결정 번호 (d-...)'),
      },
    },
    ({ by, ...input }) => reply(() => `제안 ${agent.proposeDecision(store, by, input).id}을(를) 올렸습니다. 사람이 화면에서 승인해야 결정이 됩니다.`),
  )
  server.registerTool(
    'raise_conflict',
    {
      description: '두 출처가 다른 말을 할 때 고르지 않고 사람에게 올린다.',
      inputSchema: { by, ask, step: step.optional(), topic: z.string(), question: z.string().describe('사람이 정할 것을 한 문장으로'), a: side, b: side },
    },
    ({ by, ...input }) => reply(() => `어긋남 ${agent.raiseConflict(store, by, input).id}을(를) 올렸습니다. 판정을 기다리세요.`),
  )
  server.registerTool(
    'finish_ask',
    { description: '지시의 모든 단계가 끝났을 때 결과를 알린다.', inputSchema: { by, ask, result: z.string() } },
    ({ by, ...input }) =>
      reply(() => {
        agent.finishAsk(store, by, input)
        return `지시 ${input.ask}을(를) 끝냈습니다.`
      }),
  )
  return server
}

export async function serveMcp(store: Store) {
  await createMcp(store).connect(new StdioServerTransport())
}

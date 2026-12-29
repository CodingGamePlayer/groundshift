import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { person, readState } from '../src/ops.js'
import { tempStore } from './helpers.js'

const root = fileURLToPath(new URL('..', import.meta.url))

it('에이전트가 stdio로 붙어 지시부터 끝까지 남긴다', async () => {
  const store = tempStore()
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', `${root}src/cli.ts`, 'mcp'], cwd: root, env: { ...(process.env as Record<string, string>), GROUNDSHIFT_ROOT: store.root } }),
  )
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { text: string }[])[0]!.text
    return { text, error: !!result.isError, id: /[asdc]-[0-9a-f]{8}/.exec(text)?.[0] }
  }
  try {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name).sort()
    // 승인과 판정은 에이전트에게 내놓지 않는다
    expect(names).toEqual(['add_step', 'brief', 'finish_ask', 'propose_decision', 'raise_conflict', 'record_ask', 'show', 'update_step'])
    expect(client.getInstructions()).toContain('do not decide it yourself')

    const by = '개발'
    const ask = (await call('record_ask', { by, text: '로그인 만들어 줘' })).id!
    const step = (await call('add_step', { by, ask, role: '개발', title: '로그인' })).id!
    const d = (await call('propose_decision', { by, ask, step, topic: '세션', what: '쿠키', why: '간단함' })).id!
    const early = await call('update_step', { by, step, status: 'done', note: '완료', basis: [d] })
    expect(early.error).toBe(true)

    person.approve(store, '나', { id: d }) // 사람은 다른 프로세스(화면)에서 승인한다
    expect((await call('brief')).text).toContain(`${d} [세션] 쿠키`)
    expect((await call('update_step', { by, step, status: 'done', note: '완료', basis: [d] })).error).toBe(false)
    expect((await call('finish_ask', { by, ask, result: '됨' })).error).toBe(false)
    expect((await call('show', { id: d })).text).toContain('This decision is in force')
    expect(readState(store).asks[0]?.status).toBe('done')
  } finally {
    await client.close()
  }
}, 30_000)

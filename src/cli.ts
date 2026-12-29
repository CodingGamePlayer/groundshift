#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { itemLine, STATUS } from './brief.js'
import { serveMcp } from './mcp.js'
import { readState, refreshWiki } from './ops.js'
import { Store } from './store.js'
import { startWeb } from './web.js'

const HELP = `groundshift <명령>

  init          지금 폴더에 기록을 둘 자리를 만든다
  open          사람이 보는 화면을 연다 (--port 4747, --no-browser)
  status        지시마다 어디까지 갔는지 짧게 보여 준다
  wiki          위키를 기록에서 다시 만든다
  verify        기록이 고쳐지거나 빠지지 않았는지 확인한다 (문제가 있으면 1로 끝남)
  mcp           에이전트가 붙는 MCP 서버를 켠다
`

function gitName(root: string): string {
  try {
    return execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || '사람'
  } catch {
    return '사람'
  }
}

function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { port: { type: 'string', default: '4747' }, 'no-browser': { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } },
  })
  const command = positionals[0]
  if (!command || values.help) return console.log(HELP)

  if (command === 'init') {
    const store = Store.init(process.cwd())
    refreshWiki(store)
    console.log(`groundshift/ 폴더를 만들었습니다. git에 함께 커밋하세요.

에이전트를 붙이려면 (Claude Code):
  claude mcp add --scope project groundshift -- groundshift mcp

사람이 볼 화면:
  groundshift open`)
    return
  }

  const store = Store.find()
  if (!store) throw new Error('기록 폴더가 없습니다. 프로젝트 폴더에서 groundshift init을 먼저 실행하세요.')

  switch (command) {
    case 'mcp':
      return serveMcp(store)
    case 'open': {
      const port = Number(values.port)
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port에는 0부터 65535까지의 수를 적으세요.')
      const { url } = await startWeb(store, gitName(store.root), port)
      console.log(`${url} 에서 열었습니다. 끄려면 Ctrl+C를 누르세요.`)
      if (!values['no-browser']) openBrowser(url)
      return
    }
    case 'status': {
      const state = readState(store)
      for (const ask of state.asks) {
        const done = ask.steps.filter((id) => state.steps.get(id)?.status === 'done').length
        console.log(`${ask.id}  ${STATUS[ask.status]}  ${done}/${ask.steps.length}  ${ask.text.split('\n')[0]}`)
      }
      if (!state.asks.length) console.log('아직 지시가 없습니다.')
      if (state.inbox.length) console.log(`\n사람이 정할 것 ${state.inbox.length}개`)
      for (const item of state.inbox) console.log(`  ${itemLine(item, state)}`)
      return
    }
    case 'wiki':
      if (!refreshWiki(store)) throw new Error('위키에 손댄 곳이 있어 덮어쓰지 않았습니다. groundshift open에서 정해 주세요.')
      return console.log('위키를 다시 만들었습니다.')
    case 'verify': {
      const state = readState(store)
      for (const problem of state.problems) console.error(problem)
      if (state.problems.length) process.exitCode = 1
      else console.log(`기록 ${state.events.length}개를 확인했습니다. 문제가 없습니다.`)
      return
    }
    default:
      throw new Error(`모르는 명령입니다: ${command}\n\n${HELP}`)
  }
}

main().catch((error: Error & { code?: string }) => {
  console.error(error.code === 'EADDRINUSE' ? '그 포트는 이미 쓰고 있습니다. --port로 다른 번호를 적으세요.' : error.message)
  process.exitCode = 1
})

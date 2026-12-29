#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { itemLine, STATUS } from './brief.js'
import { serveMcp } from './mcp.js'
import { readState, refreshWiki } from './ops.js'
import { Store } from './store.js'
import { startWeb } from './web.js'

const HELP = `groundshift <command>

  init          create the folder that holds the records
  open          open the screen for people (--port 4747, --no-browser)
  status        show how far each ask has come
  wiki          rebuild the wiki from the records
  verify        check that no record was changed or lost (exits 1 if so)
  mcp           run the MCP server that agents connect to
`

function gitName(root: string): string {
  try {
    return execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'human'
  } catch {
    return 'human'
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
    console.log(`Created groundshift/. Commit it with your code.

Connect an agent (Claude Code):
  claude mcp add --scope project groundshift -- groundshift mcp

Open your screen:
  groundshift open`)
    return
  }

  const store = Store.find()
  if (!store) throw new Error('No records found. Run groundshift init in your project folder first.')

  switch (command) {
    case 'mcp':
      return serveMcp(store)
    case 'open': {
      const port = Number(values.port)
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a number from 0 to 65535.')
      const { url } = await startWeb(store, gitName(store.root), port)
      console.log(`Open at ${url}. Press Ctrl+C to stop.`)
      if (!values['no-browser']) openBrowser(url)
      return
    }
    case 'status': {
      const state = readState(store)
      for (const ask of state.asks) {
        const done = ask.steps.filter((id) => state.steps.get(id)?.status === 'done').length
        console.log(`${ask.id}  ${STATUS[ask.status]}  ${done}/${ask.steps.length}  ${ask.text.split('\n')[0]}`)
      }
      if (!state.asks.length) console.log('No asks yet.')
      if (state.inbox.length) console.log(`\nWaiting on you: ${state.inbox.length}`)
      for (const item of state.inbox) console.log(`  ${itemLine(item, state)}`)
      return
    }
    case 'wiki':
      if (!refreshWiki(store)) throw new Error('The wiki was edited by hand, so it was not overwritten. Settle it in groundshift open.')
      return console.log('Wiki rebuilt.')
    case 'verify': {
      const state = readState(store)
      for (const problem of state.problems) console.error(problem)
      if (state.problems.length) process.exitCode = 1
      else console.log(`Checked ${state.events.length} records. No problems.`)
      return
    }
    default:
      throw new Error(`Unknown command: ${command}\n\n${HELP}`)
  }
}

main().catch((error: Error & { code?: string }) => {
  console.error(error.code === 'EADDRINUSE' ? 'That port is in use. Pick another with --port.' : error.message)
  process.exitCode = 1
})

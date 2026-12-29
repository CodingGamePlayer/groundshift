import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { person, readState } from './ops.js'
import type { Store } from './store.js'

const ACTIONS = ['approve', 'decline', 'rule', 'review', 'resetWiki'] as const

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      body += chunk
      if (body.length > 200_000) {
        fail(new Error('That text is too long.'))
        req.destroy()
      }
    })
    req.on('end', () => done(body))
    req.on('error', fail)
  })
}

/** 이 컴퓨터에서만 열리는 화면. 다른 사이트가 대신 누르지 못하게 Host와 토큰을 확인한다. */
export function startWeb(store: Store, by: string, port: number): Promise<{ url: string; server: Server }> {
  const token = randomBytes(24).toString('hex')
  const page = readFileSync(new URL('./page.html', import.meta.url), 'utf8').replace('__TOKEN__', token)

  const server = createServer(async (req, res) => {
    const send = (code: number, type: string, body: string) => {
      res.writeHead(code, {
        'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
      })
      res.end(body)
    }
    const json = (code: number, value: unknown) => send(code, 'application/json', JSON.stringify(value))
    const { port } = server.address() as AddressInfo
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? '')) return send(403, 'text/plain', 'Host not allowed.')

    try {
      if (req.method === 'GET' && req.url === '/') return send(200, 'text/html', page)
      if (req.headers['x-token'] !== token) return json(403, { error: 'Please reload the page.' })
      if (req.method === 'GET' && req.url === '/api/state') {
        const state = readState(store)
        return json(200, { ...state, steps: Object.fromEntries(state.steps), decisions: Object.fromEntries(state.decisions), events: undefined })
      }
      const action = ACTIONS.find((name) => req.url === `/api/${name}`)
      if (req.method === 'POST' && action) {
        const input = JSON.parse((await readBody(req)) || '{}')
        person[action](store, by, input)
        return json(200, { ok: true })
      }
      return json(404, { error: 'Not found.' })
    } catch (error) {
      return json(400, { error: (error as Error).message })
    }
  })
  return new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      done({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })
    })
  })
}

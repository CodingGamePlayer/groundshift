import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { idOf, type Body, type Event } from './events.js'

export const FOLDER = 'groundshift'

/** 지울 수 없는 기록이라, 비밀 값은 들어오기 전에 막는다. 흔한 모양만 잡는다. */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
]

export type Loaded = { events: Event[]; problems: string[] }

export class Store {
  readonly dir: string
  constructor(readonly root: string) {
    this.dir = join(root, FOLDER, 'events')
  }

  get wikiPath() {
    return join(this.root, FOLDER, 'WIKI.md')
  }

  /** 가까운 위쪽 폴더에서 기록을 찾는다. */
  static find(from = process.env.GROUNDSHIFT_ROOT ?? process.cwd()): Store | undefined {
    let dir = resolve(from)
    for (;;) {
      if (existsSync(join(dir, FOLDER, 'events'))) return new Store(dir)
      const up = dirname(dir)
      if (up === dir) return undefined
      dir = up
    }
  }

  static init(root: string): Store {
    const store = new Store(resolve(root))
    mkdirSync(store.dir, { recursive: true })
    const keep = join(store.dir, '.gitkeep')
    if (!existsSync(keep)) writeFileSync(keep, '')
    return store
  }

  load(): Loaded {
    const events: Event[] = []
    const problems: string[] = []
    for (const file of readdirSync(this.dir)) {
      if (!file.endsWith('.json')) continue
      let event: Event
      try {
        event = JSON.parse(readFileSync(join(this.dir, file), 'utf8')) as Event
        if (!event.type || !event.at) throw new Error('bad shape')
      } catch {
        problems.push(`${file}: unreadable record`)
        continue
      }
      if (idOf(event) !== event.id || !file.endsWith(`${event.id}.json`)) {
        problems.push(`${file}: record was changed after it was written`)
      }
      events.push(event)
    }
    events.sort((x, y) => (x.at === y.at ? (x.id < y.id ? -1 : 1) : x.at < y.at ? -1 : 1))
    return { events, problems }
  }

  append(body: Body, by: string): Event {
    const text = JSON.stringify(body)
    if (SECRETS.some((pattern) => pattern.test(text))) {
      throw new Error('Not recorded: this looks like it contains a secret. Write where the secret is kept instead.')
    }
    // 같은 순간에 남긴 기록도 순서가 갈리게, 마지막 기록보다 항상 늦은 시각을 쓴다.
    const last = this.load().events.at(-1)?.at
    const now = Math.max(Date.now(), last ? Date.parse(last) + 1 : 0)
    const draft = { ...body, at: new Date(now).toISOString(), by }
    const event = { id: idOf(draft), ...draft } as Event
    const name = `${event.at.replace(/[-:.]/g, '')}-${event.id}.json`
    writeFileSync(join(this.dir, name), `${JSON.stringify(event, null, 2)}\n`, { flag: 'wx' })
    return event
  }
}

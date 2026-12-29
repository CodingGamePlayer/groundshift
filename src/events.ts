import { createHash } from 'node:crypto'

/** 어긋난 두 쪽 가운데 하나. source가 결정 번호면 그 결정을 가리킨다. */
export type Side = { source: string; says: string }
export type Rejected = { what: string; why: string }

type DecisionBody = {
  topic: string
  what: string
  why: string
  rejected: Rejected[]
  supersedes: string[]
}

export type Body =
  // 에이전트가 남기는 것
  | { type: 'ask'; text: string }
  | { type: 'step'; ask: string; role: string; title: string }
  | {
      type: 'progress'
      step: string
      status: 'doing' | 'done'
      note: string
      basis: string[]
      noBasis?: string
      commit?: string
    }
  | ({ type: 'proposal'; ask: string; step?: string } & DecisionBody)
  | { type: 'conflict'; ask: string; step?: string; topic: string; question: string; a: Side; b: Side }
  | { type: 'finish'; ask: string; result: string }
  // 사람이 남기는 것
  | { type: 'approval'; proposal: string; note: string }
  | { type: 'decline'; proposal: string; note: string }
  /** 있던 결정 하나가 맞다고 판정했다. */
  | { type: 'keep'; conflict: string; winner: string; supersedes: string[]; note: string; dropped: string }
  /** 어긋남을 판정한 결과가 새 결정이 됐다. */
  | ({ type: 'ruling'; conflict: string; ask?: string } & DecisionBody)
  | { type: 'review'; step: string; old: string; now: string; verdict: 'keep' | 'redo'; note: string }
  | { type: 'wiki-reset'; dropped: string }

export type Event = Body & { id: string; at: string; by: string }
export type EventOf<T extends Body['type']> = Extract<Event, { type: T }>

const PREFIX: Record<Body['type'], string> = {
  ask: 'a',
  step: 's',
  proposal: 'd',
  ruling: 'd',
  conflict: 'c',
  progress: 'e',
  finish: 'e',
  approval: 'e',
  decline: 'e',
  keep: 'e',
  review: 'e',
  'wiki-reset': 'e',
}

/** 키 순서와 상관없이 같은 내용이면 같은 글이 되게 한다. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** 번호가 곧 내용의 해시다. 파일을 고치면 번호와 어긋나 드러난다. */
export function idOf(event: Omit<Event, 'id'> & { id?: string }): string {
  const { id: _, ...rest } = event
  const hash = createHash('sha256').update(canonical(rest)).digest('hex').slice(0, 8)
  return `${PREFIX[event.type]}-${hash}`
}

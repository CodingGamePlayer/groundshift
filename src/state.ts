import type { Event, EventOf, Rejected, Side } from './events.js'

export type Decision = {
  id: string
  topic: string
  what: string
  why: string
  rejected: Rejected[]
  supersedes: string[]
  ask?: string
  at: string
  proposedBy?: string
  approvedBy: string
  note: string
  /** 이 결정을 대신한 결정. 없으면 지금 유효하다. */
  supersededBy?: string
}

export type Stale = { old: string; now: string }

export type Step = {
  id: string
  ask: string
  role: string
  title: string
  status: 'todo' | 'doing' | 'done'
  note: string
  basis: string[]
  noBasis?: string
  commit?: string
  /** 사람이 다시 하라고 하면서 남긴 말 */
  redo?: string
  redoAt?: string
  at: string
  /** 근거로 삼은 결정 가운데 바뀐 것 */
  stale: Stale[]
}

export type Item =
  | { kind: 'proposal'; id: string; ask: string; step?: string; proposal: EventOf<'proposal'> }
  | { kind: 'conflict'; id: string; ask?: string; step?: string; topic: string; question: string; a: Side; b: Side; by: string }
  | { kind: 'review'; id: string; ask: string; step: string; old: string; now: string }
  | { kind: 'wiki'; id: string; lines: string[] }

export type AskStatus = 'received' | 'doing' | 'person' | 'done'

export type Ask = {
  id: string
  text: string
  by: string
  at: string
  steps: string[]
  status: AskStatus
  result?: string
  /** 한 번 끝났다가 근거가 바뀌어 돌아온 지시 */
  cameBack: boolean
}

export type State = {
  asks: Ask[]
  steps: Map<string, Step>
  decisions: Map<string, Decision>
  declined: { proposal: EventOf<'proposal'>; note: string; by: string }[]
  inbox: Item[]
  events: Event[]
  problems: string[]
}

export const topicKey = (topic: string) => topic.trim().replace(/\s+/g, ' ').toLowerCase()

/** 결정이 여러 번 바뀌었으면 지금 유효한 것까지 따라간다. */
export function currentOf(decisions: Map<string, Decision>, id: string): Decision | undefined {
  const seen = new Set<string>()
  let decision = decisions.get(id)
  while (decision?.supersededBy && !seen.has(decision.id)) {
    seen.add(decision.id)
    decision = decisions.get(decision.supersededBy)
  }
  return decision
}

/** 저장된 상태는 없다. 화면과 에이전트가 보는 모든 것을 기록에서 계산한다. */
export function reduce(events: Event[], loadProblems: string[] = []): State {
  const problems = [...loadProblems]
  const of = <T extends Event['type']>(type: T) => events.filter((e): e is EventOf<T> => e.type === type)
  const missing = (event: Event, ref: string) =>
    problems.push(`${event.id}: refers to ${ref}, which is missing`)

  const proposals = new Map(of('proposal').map((p) => [p.id, p]))
  const decisions = new Map<string, Decision>()
  const declined: State['declined'] = []
  const answered = new Set<string>()

  // 1. 결정. 시계가 다른 컴퓨터의 기록이 섞여도 되도록 종류별로 훑는다.
  for (const event of events) {
    if (event.type === 'approval' || event.type === 'decline') {
      const proposal = proposals.get(event.proposal)
      if (!proposal) {
        missing(event, event.proposal)
        continue
      }
      if (answered.has(proposal.id)) continue
      answered.add(proposal.id)
      if (event.type === 'decline') {
        declined.push({ proposal, note: event.note, by: event.by })
        continue
      }
      const { topic, what, why, rejected, supersedes, ask } = proposal
      decisions.set(proposal.id, {
        id: proposal.id, topic, what, why, rejected, supersedes, ask,
        at: event.at, proposedBy: proposal.by, approvedBy: event.by, note: event.note,
      })
    }
    if (event.type === 'ruling') {
      const { id, topic, what, why, rejected, supersedes, ask, at, by } = event
      decisions.set(id, { id, topic, what, why, rejected, supersedes, ask, at, approvedBy: by, note: '' })
    }
  }
  const replace = (event: Event | Decision, old: string, by: string) => {
    const target = decisions.get(old)
    if (!target) problems.push(`${event.id}: refers to ${old}, which is missing`)
    else if (old !== by) target.supersededBy ??= by
  }
  for (const decision of decisions.values()) for (const old of decision.supersedes) replace(decision, old, decision.id)
  for (const event of of('keep')) for (const old of event.supersedes) replace(event, old, event.winner)

  // 2. 단계. 여기서는 순서가 뜻을 가진다.
  const steps = new Map<string, Step>()
  const askIds = new Set(of('ask').map((a) => a.id))
  for (const event of of('step')) {
    if (!askIds.has(event.ask)) missing(event, event.ask)
    const { id, ask, role, title, at } = event
    steps.set(id, { id, ask, role, title, status: 'todo', note: '', basis: [], at, stale: [] })
  }
  for (const event of events) {
    if (event.type !== 'progress' && event.type !== 'review') continue
    const step = steps.get(event.step)
    if (!step) {
      missing(event, event.step)
      continue
    }
    if (event.type === 'progress') {
      step.status = event.status
      step.note = event.note
      step.basis = event.basis
      step.noBasis = event.noBasis
      step.commit = event.commit
      step.at = event.at
      if (event.status === 'done') step.redo = undefined
    } else if (step.basis.includes(event.old)) {
      step.basis = [...new Set(step.basis.map((id) => (id === event.old ? event.now : id)))]
      if (event.verdict === 'redo') {
        step.status = 'todo'
        step.redo = event.note
        step.redoAt = event.at
      }
    }
  }

  // 3. 사람이 정할 것
  const inbox: Item[] = []
  for (const proposal of proposals.values()) {
    if (!answered.has(proposal.id)) {
      inbox.push({ kind: 'proposal', id: proposal.id, ask: proposal.ask, step: proposal.step, proposal })
    }
  }
  const ruled = new Set([...of('keep'), ...of('ruling')].map((e) => e.conflict))
  for (const conflict of of('conflict')) {
    if (ruled.has(conflict.id)) continue
    const { id, ask, step, topic, question, a, b, by } = conflict
    inbox.push({ kind: 'conflict', id, ask, step, topic, question, a, b, by })
  }

  // 같은 주제에 유효한 결정이 둘이면(가지 두 개를 합쳤을 때 생긴다) 고르지 않고 사람에게 올린다.
  const byTopic = new Map<string, Decision[]>()
  for (const decision of decisions.values()) {
    if (decision.supersededBy) continue
    const key = topicKey(decision.topic)
    byTopic.set(key, [...(byTopic.get(key) ?? []), decision])
  }
  const disputed = new Set<string>()
  for (const [first, second] of byTopic.values()) {
    if (!first || !second) continue
    disputed.add(topicKey(first.topic))
    inbox.push({
      kind: 'conflict', id: `t:${first.id}:${second.id}`, topic: first.topic, by: 'groundshift',
      question: 'Two decisions are in force on the same topic. Which one is right?',
      a: { source: first.id, says: first.what }, b: { source: second.id, says: second.what },
    })
  }

  for (const step of steps.values()) {
    for (const old of step.basis) {
      if (!decisions.has(old)) {
        problems.push(`${step.id}: based on decision ${old}, which is missing`)
        continue
      }
      const now = currentOf(decisions, old)
      if (!now || now.id === old) continue
      step.stale.push({ old, now: now.id })
      // 무엇이 맞는지부터 정해야 다시 볼지도 정할 수 있다.
      if (step.status === 'done' && !disputed.has(topicKey(now.topic))) {
        inbox.push({ kind: 'review', id: `r:${step.id}:${old}`, ask: step.ask, step: step.id, old, now: now.id })
      }
    }
  }

  // 4. 지시. 상태를 적어 두지 않고 위에서 나온 것으로 정한다.
  const finishes = of('finish')
  const asks = of('ask').map((event): Ask => {
    const own = [...steps.values()].filter((step) => step.ask === event.id)
    const finish = finishes.filter((f) => f.ask === event.id).at(-1)
    const stepEvents = of('step').filter((s) => s.ask === event.id)
    const finished =
      !!finish &&
      own.every((step) => step.status === 'done' && (step.redoAt ?? '') < finish.at) &&
      stepEvents.every((s) => s.at < finish.at)
    const waiting = inbox.some((item) => 'ask' in item && item.ask === event.id)
    return {
      id: event.id, text: event.text, by: event.by, at: event.at,
      steps: own.map((step) => step.id),
      status: waiting ? 'person' : finished ? 'done' : own.length ? 'doing' : 'received',
      result: finish?.result,
      cameBack: !!finish && (waiting || !finished),
    }
  })

  return { asks, steps, decisions, declined, inbox, events, problems }
}

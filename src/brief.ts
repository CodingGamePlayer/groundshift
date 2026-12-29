import type { AskStatus, Item, State } from './state.js'
import { topicKey } from './state.js'

export const STATUS: Record<AskStatus, string> = { received: 'received', doing: 'in progress', person: 'waiting on a person', done: 'done' }
const STEP = { todo: 'to do', doing: 'in progress', done: 'done' }

export function itemLine(item: Item, state: State): string {
  switch (item.kind) {
    case 'proposal':
      return `${item.id} proposal: ${item.proposal.topic} → ${item.proposal.what}`
    case 'conflict':
      return `${item.id} conflict: ${item.topic} (${item.a.source} / ${item.b.source})`
    case 'review':
      return `${item.step} review: "${state.steps.get(item.step)?.title}" was based on ${item.old}, now replaced by ${item.now}`
    case 'wiki':
      return `wiki edited outside the decisions (${item.lines.length} lines)`
  }
}

/** 새 대화를 시작한 에이전트가 읽는 글. 지금 유효한 결정과 끝나지 않은 지시만 담는다. */
export function brief(state: State): string {
  const out = ['# Decisions in force']
  const current = [...state.decisions.values()].filter((d) => !d.supersededBy)
  current.sort((a, b) => (topicKey(a.topic) < topicKey(b.topic) ? -1 : 1))
  if (!current.length) out.push('none')
  for (const d of current) out.push(`- ${d.id} [${d.topic}] ${d.what}`)

  const open = state.asks.filter((a) => a.status !== 'done')
  out.push('', '# Open asks')
  if (!open.length) out.push('none')
  for (const ask of open) {
    out.push(`## ${ask.id} (${STATUS[ask.status]})`, `Asked: ${ask.text}`)
    for (const id of ask.steps) {
      const step = state.steps.get(id)!
      out.push(`- ${step.id} [${step.role}] ${step.title}: ${STEP[step.status]}`)
      if (step.redo) out.push(`  - A person asked to redo this: ${step.redo} (now based on: ${step.basis.join(', ')})`)
      if (step.status !== 'done') {
        for (const s of step.stale) out.push(`  - Its basis ${s.old} was replaced by ${s.now} along the way. Continue under the new decision`)
      }
    }
    for (const d of state.declined.filter((d) => d.proposal.ask === ask.id)) {
      out.push(`- Sent back ${d.proposal.id} (${d.proposal.what}): ${d.note}`)
    }
    for (const c of state.events) {
      if (c.type !== 'conflict' || c.ask !== ask.id) continue
      for (const r of state.events) {
        if (r.type === 'keep' && r.conflict === c.id) out.push(`- Ruling on ${c.id}: ${r.winner} is right. ${r.note} (wrong: ${r.dropped})`)
        if (r.type === 'ruling' && r.conflict === c.id) out.push(`- Ruling on ${c.id}: new decision ${r.id} "${r.what}". ${r.why}`)
      }
    }
    for (const item of state.inbox) if ('ask' in item && item.ask === ask.id) out.push(`- Waiting on a person: ${itemLine(item, state)}`)
  }
  const rest = state.inbox.filter((i) => !('ask' in i) || !i.ask)
  if (rest.length) out.push('', '# Also waiting on a person', ...rest.map((i) => `- ${itemLine(i, state)}`))
  if (state.problems.length) out.push('', '# Problems in the records', ...state.problems.map((p) => `- ${p}`))
  return out.join('\n')
}

export function detail(state: State, id: string): string {
  const events = state.events.filter((e) => e.id === id || Object.values(e).some((v) => v === id || (Array.isArray(v) && v.includes(id))))
  if (!events.length) throw new Error(`There is no ${id}.`)
  const decision = state.decisions.get(id)
  const head = decision ? [decision.supersededBy ? `Replaced. Current decision: ${decision.supersededBy}` : 'This decision is in force.', ''] : []
  return [...head, ...events.map((e) => JSON.stringify(e, null, 2))].join('\n')
}

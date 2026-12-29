import type { AskStatus, Item, State } from './state.js'
import { topicKey } from './state.js'

export const STATUS: Record<AskStatus, string> = { received: '받음', doing: '진행', person: '사람 결정 대기', done: '끝' }
const STEP = { todo: '할 일', doing: '진행', done: '끝' }

export function itemLine(item: Item, state: State): string {
  switch (item.kind) {
    case 'proposal':
      return `${item.id} 제안: ${item.proposal.topic} → ${item.proposal.what}`
    case 'conflict':
      return `${item.id} 어긋남: ${item.topic} (${item.a.source} / ${item.b.source})`
    case 'review':
      return `${item.step} 다시 볼 일: "${state.steps.get(item.step)?.title}"의 근거 ${item.old}이(가) ${item.now}(으)로 바뀜`
    case 'wiki':
      return `위키의 결정 글 밖이 고쳐짐 (${item.lines.length}줄)`
  }
}

/** 새 대화를 시작한 에이전트가 읽는 글. 지금 유효한 결정과 끝나지 않은 지시만 담는다. */
export function brief(state: State): string {
  const out = ['# 지금 유효한 결정']
  const current = [...state.decisions.values()].filter((d) => !d.supersededBy)
  current.sort((a, b) => (topicKey(a.topic) < topicKey(b.topic) ? -1 : 1))
  if (!current.length) out.push('없음')
  for (const d of current) out.push(`- ${d.id} [${d.topic}] ${d.what}`)

  const open = state.asks.filter((a) => a.status !== 'done')
  out.push('', '# 끝나지 않은 지시')
  if (!open.length) out.push('없음')
  for (const ask of open) {
    out.push(`## ${ask.id} (${STATUS[ask.status]})`, `원문: ${ask.text}`)
    for (const id of ask.steps) {
      const step = state.steps.get(id)!
      out.push(`- ${step.id} [${step.role}] ${step.title}: ${STEP[step.status]}`)
      if (step.redo) out.push(`  - 사람이 다시 하라고 함: ${step.redo} (지금 근거: ${step.basis.join(', ')})`)
      if (step.status !== 'done') {
        for (const s of step.stale) out.push(`  - 하던 중에 근거 ${s.old}이(가) ${s.now}(으)로 바뀜. 새 결정에 맞춰 이어 갈 것`)
      }
    }
    for (const d of state.declined.filter((d) => d.proposal.ask === ask.id)) {
      out.push(`- 돌려보낸 제안 ${d.proposal.id} (${d.proposal.what}): ${d.note}`)
    }
    for (const c of state.events) {
      if (c.type !== 'conflict' || c.ask !== ask.id) continue
      for (const r of state.events) {
        if (r.type === 'keep' && r.conflict === c.id) out.push(`- 판정 ${c.id}: ${r.winner}이(가) 맞음. ${r.note} (틀린 쪽: ${r.dropped})`)
        if (r.type === 'ruling' && r.conflict === c.id) out.push(`- 판정 ${c.id}: 새 결정 ${r.id} "${r.what}". ${r.why}`)
      }
    }
    for (const item of state.inbox) if ('ask' in item && item.ask === ask.id) out.push(`- 사람 기다림: ${itemLine(item, state)}`)
  }
  const rest = state.inbox.filter((i) => !('ask' in i) || !i.ask)
  if (rest.length) out.push('', '# 지시와 상관없이 사람이 정할 것', ...rest.map((i) => `- ${itemLine(i, state)}`))
  if (state.problems.length) out.push('', '# 기록 문제', ...state.problems.map((p) => `- ${p}`))
  return out.join('\n')
}

export function detail(state: State, id: string): string {
  const events = state.events.filter((e) => e.id === id || Object.values(e).some((v) => v === id || (Array.isArray(v) && v.includes(id))))
  if (!events.length) throw new Error(`${id}이(가) 없습니다.`)
  const decision = state.decisions.get(id)
  const head = decision ? [decision.supersededBy ? `바뀐 결정입니다. 대신한 결정: ${decision.supersededBy}` : '지금 유효한 결정입니다.', ''] : []
  return [...head, ...events.map((e) => JSON.stringify(e, null, 2))].join('\n')
}

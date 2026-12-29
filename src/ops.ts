import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import type { Event, Rejected, Side } from './events.js'
import { currentOf, reduce, topicKey, type Item, type State, type Step } from './state.js'
import type { Store } from './store.js'
import { restoreBlock, syncWiki, wikiItems } from './wiki.js'

/** 지금 상태. 위키에서 손댄 곳도 사람이 정할 것에 넣는다. */
export function readState(store: Store): State {
  const { events, problems } = store.load()
  const state = reduce(events, problems)
  state.inbox.push(...wikiItems(store.wikiPath, state))
  return state
}

const need = (value: string | undefined, name: string) => {
  if (!value?.trim()) throw new Error(`${name}이(가) 비어 있습니다.`)
  return value.trim()
}

function findStep(state: State, id: string): Step {
  const step = state.steps.get(id)
  if (!step) throw new Error(`단계 ${id}이(가) 없습니다.`)
  return step
}

function findAsk(state: State, id: string) {
  const ask = state.asks.find((a) => a.id === id)
  if (!ask) throw new Error(`지시 ${id}이(가) 없습니다.`)
  return ask
}

function checkPlace(state: State, ask: string, step?: string) {
  findAsk(state, ask)
  if (step && findStep(state, step).ask !== ask) throw new Error(`단계 ${step}은(는) 지시 ${ask}의 단계가 아닙니다.`)
}

const inForce = (state: State, topic: string) =>
  [...state.decisions.values()].find((d) => !d.supersededBy && topicKey(d.topic) === topicKey(topic))

/** 바뀐 결정을 근거로 쓰려 하면 거절하고 지금 결정을 알려 준다. */
function checkBasis(state: State, basis: string[]) {
  for (const id of basis) {
    const decision = state.decisions.get(id)
    if (!decision) throw new Error(`${id}은(는) 확정된 결정이 아닙니다. 확정된 결정만 근거가 됩니다.`)
    const now = currentOf(state.decisions, id)!
    if (now.id !== id) {
      throw new Error(`${id}은(는) ${now.id}(으)로 바뀌었습니다. 지금 결정: "${now.what}". 이에 맞는지 확인하고 ${now.id}을(를) 근거로 적으세요.`)
    }
  }
}

function headCommit(root: string): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return undefined
  }
}

/** 에이전트가 하는 일. MCP 도구는 이것만 부른다. */
export const agent = {
  recordAsk(store: Store, by: string, text: string): Event {
    return store.append({ type: 'ask', text: need(text, '지시 원문') }, by)
  },

  addStep(store: Store, by: string, input: { ask: string; role: string; title: string }): Event {
    findAsk(readState(store), input.ask)
    return store.append({ type: 'step', ask: input.ask, role: need(input.role, '역할'), title: need(input.title, '할 일') }, by)
  },

  updateStep(
    store: Store,
    by: string,
    input: { step: string; status: 'doing' | 'done'; note: string; basis: string[]; noBasis?: string },
  ): Event {
    const state = readState(store)
    const step = findStep(state, input.step)
    const basis = [...new Set(input.basis)]
    checkBasis(state, basis)
    if (step.status === 'done' && input.status === 'doing') {
      throw new Error(`단계 ${step.id}은(는) 이미 끝났습니다. 할 일이 더 있으면 새 단계를 만드세요.`)
    }
    const noBasis = basis.length ? undefined : input.noBasis?.trim() || undefined
    if (input.status === 'done') {
      need(input.note, '결과')
      if (!basis.length && !noBasis) {
        throw new Error('끝내려면 근거로 삼은 결정(basis)을 적으세요. 따른 결정이 없으면 no_basis_reason에 이유를 적으세요.')
      }
      const open = state.inbox.find((i) => (i.kind === 'proposal' || i.kind === 'conflict') && i.step === step.id)
      if (open) throw new Error(`${open.id}을(를) 사람이 아직 정하지 않았습니다. 정해진 뒤에 끝내세요.`)
    }
    const commit = input.status === 'done' ? headCommit(store.root) : undefined
    return store.append({ type: 'progress', step: step.id, status: input.status, note: input.note.trim(), basis, noBasis, commit }, by)
  },

  proposeDecision(
    store: Store,
    by: string,
    input: { ask: string; step?: string; topic: string; what: string; why: string; rejected: Rejected[]; supersedes?: string },
  ): Event {
    const state = readState(store)
    checkPlace(state, input.ask, input.step)
    const topic = need(input.topic, '주제')
    const open = state.inbox.find((i) => i.kind === 'proposal' && topicKey(i.proposal.topic) === topicKey(topic))
    if (open) throw new Error(`같은 주제의 제안 ${open.id}이(가) 이미 사람을 기다리고 있습니다.`)
    if (input.supersedes) checkBasis(state, [input.supersedes])
    const now = inForce(state, topic)
    if (now && now.id !== input.supersedes) {
      throw new Error(`이 주제에는 유효한 결정 ${now.id}("${now.what}")이(가) 있습니다. 바꾸자는 제안이면 supersedes에 ${now.id}을(를) 적으세요.`)
    }
    return store.append(
      {
        type: 'proposal', ask: input.ask, step: input.step, topic,
        what: need(input.what, '무엇을'), why: need(input.why, '왜'),
        rejected: input.rejected, supersedes: input.supersedes ? [input.supersedes] : [],
      },
      by,
    )
  },

  raiseConflict(
    store: Store,
    by: string,
    input: { ask: string; step?: string; topic: string; question: string; a: Side; b: Side },
  ): Event {
    const state = readState(store)
    checkPlace(state, input.ask, input.step)
    for (const side of [input.a, input.b]) {
      need(side.source, '출처')
      need(side.says, '출처의 글')
      if (/^d-[0-9a-f]{8}$/.test(side.source)) checkBasis(state, [side.source])
    }
    return store.append({ type: 'conflict', ...input, topic: need(input.topic, '주제'), question: need(input.question, '물음') }, by)
  },

  finishAsk(store: Store, by: string, input: { ask: string; result: string }): Event {
    const state = readState(store)
    const ask = findAsk(state, input.ask)
    if (ask.status === 'person') throw new Error('사람이 정할 것이 남아 있어 끝낼 수 없습니다.')
    const left = ask.steps.map((id) => state.steps.get(id)!).filter((s) => s.status !== 'done')
    if (!ask.steps.length) throw new Error('단계가 하나도 없습니다. 한 일을 단계로 남긴 뒤 끝내세요.')
    if (left.length) throw new Error(`끝나지 않은 단계가 있습니다: ${left.map((s) => `${s.id} ${s.title}`).join(', ')}`)
    return store.append({ type: 'finish', ask: ask.id, result: need(input.result, '결과') }, by)
  },
}

function findItem<K extends Item['kind']>(state: State, kind: K, id: string): Extract<Item, { kind: K }> {
  const item = state.inbox.find((i) => i.kind === kind && i.id === id)
  if (!item) throw new Error('이미 정했거나 없는 항목입니다. 화면을 새로 고쳐 주세요.')
  return item as Extract<Item, { kind: K }>
}

/** 사람만 하는 일. 화면에서만 부르고 MCP에는 내놓지 않는다. */
export const person = {
  approve(store: Store, by: string, input: { id: string; note?: string }) {
    findItem(readState(store), 'proposal', input.id)
    store.append({ type: 'approval', proposal: input.id, note: input.note?.trim() ?? '' }, by)
    refreshWiki(store)
  },

  decline(store: Store, by: string, input: { id: string; note: string }) {
    findItem(readState(store), 'proposal', input.id)
    store.append({ type: 'decline', proposal: input.id, note: need(input.note, '돌려보내는 이유') }, by)
  },

  rule(store: Store, by: string, input: { id: string; pick: 'a' | 'b' | 'other'; text?: string; note: string }) {
    const state = readState(store)
    const item = findItem(state, 'conflict', input.id)
    const why = need(input.note, '이유')
    const now = inForce(state, item.topic)
    // 어긋난 채로 있던 사이에 다른 결정으로 바뀌었을 수 있다.
    const live = (side: Side) => {
      const decision = state.decisions.get(side.source)
      return decision && !decision.supersededBy ? decision.id : undefined
    }
    const involved = [...new Set([live(item.a), live(item.b), now?.id].filter((id) => id !== undefined))]
    const side = input.pick === 'other' ? undefined : item[input.pick]
    const winner = side && live(side)
    const loser = input.pick === 'a' ? item.b : item.a

    if (side && winner) {
      store.append(
        { type: 'keep', conflict: item.id, winner, supersedes: involved.filter((id) => id !== winner), note: why, dropped: `${loser.source}: ${loser.says}` },
        by,
      )
    } else {
      const what = need(side ? side.says : input.text, '정한 글')
      const passed = input.pick === 'other' ? [item.a, item.b] : [loser]
      store.append(
        {
          type: 'ruling', conflict: item.id, ask: item.ask, topic: item.topic, what, why,
          rejected: passed.map((p) => ({ what: p.says, why: `${p.source}의 글, 판정에서 고르지 않음` })),
          supersedes: involved,
        },
        by,
      )
    }
    if (item.id.startsWith('w:')) restoreBlock(store.wikiPath, state, item.id.slice(2))
    refreshWiki(store)
  },

  review(store: Store, by: string, input: { id: string; verdict: 'keep' | 'redo'; note?: string }) {
    const item = findItem(readState(store), 'review', input.id)
    const note = input.verdict === 'redo' ? need(input.note, '무엇을 다시 할지') : (input.note?.trim() ?? '')
    store.append({ type: 'review', step: item.step, old: item.old, now: item.now, verdict: input.verdict, note }, by)
  },

  resetWiki(store: Store, by: string) {
    const state = readState(store)
    findItem(state, 'wiki', 'wiki')
    if (state.inbox.some((i) => i.id.startsWith('w:'))) throw new Error('고친 결정 글부터 정해 주세요.')
    // 버리는 글도 기록에 남겨, 잘못 눌러도 되찾을 수 있게 한다.
    store.append({ type: 'wiki-reset', dropped: readFileSync(store.wikiPath, 'utf8') }, by)
    rmSync(store.wikiPath)
    refreshWiki(store)
  },
}

/** 손댄 곳이 있으면 그대로 두고 false를 돌려준다. */
export function refreshWiki(store: Store): boolean {
  const { events, problems } = store.load()
  return syncWiki(store.wikiPath, reduce(events, problems))
}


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
  if (!value?.trim()) throw new Error(`Please fill in: ${name}.`)
  return value.trim()
}

function findStep(state: State, id: string): Step {
  const step = state.steps.get(id)
  if (!step) throw new Error(`There is no step ${id}.`)
  return step
}

function findAsk(state: State, id: string) {
  const ask = state.asks.find((a) => a.id === id)
  if (!ask) throw new Error(`There is no ask ${id}.`)
  return ask
}

function checkPlace(state: State, ask: string, step?: string) {
  findAsk(state, ask)
  if (step && findStep(state, step).ask !== ask) throw new Error(`Step ${step} does not belong to ask ${ask}.`)
}

const inForce = (state: State, topic: string) =>
  [...state.decisions.values()].find((d) => !d.supersededBy && topicKey(d.topic) === topicKey(topic))

/** 바뀐 결정을 근거로 쓰려 하면 거절하고 지금 결정을 알려 준다. */
function checkBasis(state: State, basis: string[]) {
  for (const id of basis) {
    const decision = state.decisions.get(id)
    if (!decision) throw new Error(`${id} is not an approved decision. Work can only be based on approved decisions.`)
    const now = currentOf(state.decisions, id)!
    if (now.id !== id) {
      throw new Error(`${id} was replaced by ${now.id}: "${now.what}". Check the work against it and cite ${now.id} instead.`)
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
    return store.append({ type: 'ask', text: need(text, 'the ask, word for word') }, by)
  },

  addStep(store: Store, by: string, input: { ask: string; role: string; title: string }): Event {
    findAsk(readState(store), input.ask)
    return store.append({ type: 'step', ask: input.ask, role: need(input.role, 'role'), title: need(input.title, 'title') }, by)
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
      throw new Error(`Step ${step.id} is already done. Add a new step if there is more to do.`)
    }
    const noBasis = basis.length ? undefined : input.noBasis?.trim() || undefined
    if (input.status === 'done') {
      need(input.note, 'result')
      if (!basis.length && !noBasis) {
        throw new Error('To finish, list the decisions you followed in basis. If there were none, say why in no_basis_reason.')
      }
      const open = state.inbox.find((i) => (i.kind === 'proposal' || i.kind === 'conflict') && i.step === step.id)
      if (open) throw new Error(`A person has not decided ${open.id} yet. Finish after that.`)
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
    const topic = need(input.topic, 'topic')
    const open = state.inbox.find((i) => i.kind === 'proposal' && topicKey(i.proposal.topic) === topicKey(topic))
    if (open) throw new Error(`Proposal ${open.id} on the same topic is already waiting for a person.`)
    if (input.supersedes) checkBasis(state, [input.supersedes])
    const now = inForce(state, topic)
    if (now && now.id !== input.supersedes) {
      throw new Error(`Decision ${now.id} ("${now.what}") is in force on this topic. To propose changing it, set supersedes to ${now.id}.`)
    }
    return store.append(
      {
        type: 'proposal', ask: input.ask, step: input.step, topic,
        what: need(input.what, 'what'), why: need(input.why, 'why'),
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
      need(side.source, 'source')
      need(side.says, 'what the source says')
      if (/^d-[0-9a-f]{8}$/.test(side.source)) checkBasis(state, [side.source])
    }
    return store.append({ type: 'conflict', ...input, topic: need(input.topic, 'topic'), question: need(input.question, 'question') }, by)
  },

  finishAsk(store: Store, by: string, input: { ask: string; result: string }): Event {
    const state = readState(store)
    const ask = findAsk(state, input.ask)
    if (ask.status === 'person') throw new Error('Cannot finish: a person still has something to decide.')
    const left = ask.steps.map((id) => state.steps.get(id)!).filter((s) => s.status !== 'done')
    if (!ask.steps.length) throw new Error('There are no steps. Record the work as steps first.')
    if (left.length) throw new Error(`These steps are not done: ${left.map((s) => `${s.id} ${s.title}`).join(', ')}`)
    return store.append({ type: 'finish', ask: ask.id, result: need(input.result, 'result') }, by)
  },
}

function findItem<K extends Item['kind']>(state: State, kind: K, id: string): Extract<Item, { kind: K }> {
  const item = state.inbox.find((i) => i.kind === kind && i.id === id)
  if (!item) throw new Error('This was already decided or no longer exists. Please reload.')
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
    store.append({ type: 'decline', proposal: input.id, note: need(input.note, 'why you are sending it back') }, by)
  },

  rule(store: Store, by: string, input: { id: string; pick: 'a' | 'b' | 'other'; text?: string; note: string }) {
    const state = readState(store)
    const item = findItem(state, 'conflict', input.id)
    const why = need(input.note, 'reason')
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
      const what = need(side ? side.says : input.text, 'the new decision')
      const passed = input.pick === 'other' ? [item.a, item.b] : [loser]
      store.append(
        {
          type: 'ruling', conflict: item.id, ask: item.ask, topic: item.topic, what, why,
          rejected: passed.map((p) => ({ what: p.says, why: `from ${p.source}, not chosen` })),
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
    const note = input.verdict === 'redo' ? need(input.note, 'what to redo') : (input.note?.trim() ?? '')
    store.append({ type: 'review', step: item.step, old: item.old, now: item.now, verdict: input.verdict, note }, by)
  },

  resetWiki(store: Store, by: string) {
    const state = readState(store)
    findItem(state, 'wiki', 'wiki')
    if (state.inbox.some((i) => i.id.startsWith('w:'))) throw new Error('Decide on the edited decisions first.')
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


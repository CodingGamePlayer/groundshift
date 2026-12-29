import { describe, expect, it } from 'vitest'
import { brief } from '../src/brief.js'
import { agent, person, readState } from '../src/ops.js'
import { approve, changeMind, finishWork, firstHalf } from '../scripts/scenario.js'
import { tempStore } from './helpers.js'

const statusOf = (store: ReturnType<typeof tempStore>, ask: string) => readState(store).asks.find((a) => a.id === ask)?.status

function changed() {
  const store = tempStore()
  const s = firstHalf(store)
  approve(store, s.one)
  finishWork(store, s)
  const next = changeMind(store, s)
  return { store, s, next }
}

describe('지시 한 건의 상태', () => {
  it('받음, 진행, 사람 결정 대기, 끝을 기록에서 계산한다', () => {
    const store = tempStore()
    const ask = agent.recordAsk(store, '기획', '로그인 만들어 줘').id
    expect(statusOf(store, ask)).toBe('received')
    const step = agent.addStep(store, '기획', { ask, role: '개발', title: '로그인' }).id
    expect(statusOf(store, ask)).toBe('doing')
    const d = agent.proposeDecision(store, '개발', { ask, step, topic: '세션', what: '쿠키', why: '간단함', rejected: [] }).id
    expect(statusOf(store, ask)).toBe('person')
    person.approve(store, '나', { id: d })
    expect(statusOf(store, ask)).toBe('doing')
    agent.updateStep(store, '개발', { step, status: 'done', note: '완료', basis: [d] })
    expect(statusOf(store, ask)).toBe('doing') // 단계가 다 끝나도 에이전트가 알리기 전에는 끝이 아니다
    agent.finishAsk(store, '개발', { ask, result: '로그인 됨' })
    expect(statusOf(store, ask)).toBe('done')
    agent.addStep(store, '기획', { ask, role: '디자인', title: '빠진 화면' })
    expect(statusOf(store, ask)).toBe('doing')
  })
})

describe('결정이 바뀌었을 때', () => {
  it('제안만으로는 끝난 일이 돌아오지 않는다', () => {
    const { store, s } = changed()
    expect(statusOf(store, s.ask)).toBe('done')
  })

  it('승인하면 그 결정으로 끝낸 일이 모두 사람 앞으로 돌아온다', () => {
    const { store, s, next } = changed()
    const state = approve(store, next.two)
    const reviews = state.inbox.filter((i) => i.kind === 'review')
    expect(reviews.map((r) => r.step).sort()).toEqual([s.plan, s.design, s.api].sort())
    expect(state.asks.find((a) => a.id === s.ask)).toMatchObject({ status: 'person', cameBack: true })
  })

  it('그대로 두면 새 결정이 근거가 되고, 다시 하면 단계가 열린다', () => {
    const { store, s, next } = changed()
    approve(store, next.two)
    const id = (step: string) => `r:${step}:${s.one}`
    person.review(store, '나', { id: id(s.plan), verdict: 'keep' })
    person.review(store, '나', { id: id(s.design), verdict: 'keep' })
    expect(() => person.review(store, '나', { id: id(s.api), verdict: 'redo' })).toThrow('무엇을 다시 할지')
    person.review(store, '나', { id: id(s.api), verdict: 'redo', note: '두 장을 받게 고치기' })

    let state = readState(store)
    expect(state.inbox).toEqual([])
    expect(state.steps.get(s.design)).toMatchObject({ status: 'done', basis: [next.two] })
    expect(state.steps.get(s.api)).toMatchObject({ status: 'todo', redo: '두 장을 받게 고치기' })
    expect(statusOf(store, s.ask)).toBe('doing')
    expect(brief(state)).toContain('사람이 다시 하라고 함: 두 장을 받게 고치기')

    // 옛 근거로는 끝낼 수 없고, 거절하면서 지금 결정을 알려 준다
    expect(() => agent.updateStep(store, '개발', { step: s.api, status: 'done', note: 'x', basis: [s.one] })).toThrow(next.two)
    agent.updateStep(store, '개발', { step: s.api, status: 'done', note: '두 장 받음', basis: [next.two] })
    expect(statusOf(store, s.ask)).toBe('doing') // 예전의 끝은 더는 유효하지 않다
    agent.finishAsk(store, '개발', { ask: s.ask, result: '두 장까지 됨' })
    state = readState(store)
    expect(state.asks.find((a) => a.id === s.ask)).toMatchObject({ status: 'done', cameBack: false })
  })

  it('보기 전에 또 바뀌면 마지막 결정과 비교한다', () => {
    const { store, s, next } = changed()
    approve(store, next.two)
    const three = agent.proposeDecision(store, '기획', { ask: next.ask, topic: '쿠폰 장수', what: '세 장', why: '요청', rejected: [], supersedes: next.two }).id
    const state = approve(store, three)
    expect(state.inbox.filter((i) => i.kind === 'review').map((r) => r.now)).toEqual([three, three, three])
    expect(state.steps.get(s.api)?.stale).toEqual([{ old: s.one, now: three }])
  })

  it('하던 일은 사람을 부르지 않고 에이전트에게 알린다', () => {
    const store = tempStore()
    const s = firstHalf(store)
    approve(store, s.one)
    agent.updateStep(store, '개발', { step: s.api, status: 'doing', note: '', basis: [s.one] })
    const next = changeMind(store, s)
    const state = approve(store, next.two)
    expect(state.inbox).toEqual([])
    expect(brief(state)).toContain(`하던 중에 근거 ${s.one}이(가) ${next.two}(으)로 바뀜`)
  })
})

describe('에이전트가 할 수 없는 것', () => {
  it('근거 없이 끝낼 수 없고, 없으면 없다고 적어야 한다', () => {
    const store = tempStore()
    const s = firstHalf(store)
    const base = { step: s.api, status: 'done' as const, note: '완료', basis: [] }
    expect(() => agent.updateStep(store, '개발', base)).toThrow('basis')
    agent.updateStep(store, '개발', { ...base, noBasis: '오타만 고침' })
    expect(readState(store).steps.get(s.api)?.noBasis).toBe('오타만 고침')
  })

  it('승인되지 않은 제안은 근거가 되지 못하고, 기다리는 단계는 끝나지 않는다', () => {
    const store = tempStore()
    const s = firstHalf(store)
    expect(() => agent.updateStep(store, '개발', { step: s.api, status: 'done', note: 'x', basis: [s.one] })).toThrow('확정된 결정이 아닙니다')
    expect(() => agent.updateStep(store, '기획', { step: s.plan, status: 'done', note: 'x', basis: [], noBasis: '없음' })).toThrow('사람이 아직 정하지 않았습니다')
    expect(() => agent.finishAsk(store, '기획', { ask: s.ask, result: 'x' })).toThrow('사람이 정할 것')
  })

  it('있는 결정을 모른 척하고 같은 주제를 새로 제안할 수 없다', () => {
    const store = tempStore()
    const s = firstHalf(store)
    approve(store, s.one)
    const again = { ask: s.ask, topic: ' 쿠폰  장수', what: '무제한', why: 'x', rejected: [] }
    expect(() => agent.proposeDecision(store, '개발', again)).toThrow(s.one)
  })

  it('돌려보낸 이유를 다음 대화에서 읽는다', () => {
    const store = tempStore()
    const s = firstHalf(store)
    person.decline(store, '나', { id: s.one, note: '문의가 많으니 두 장으로 다시 제안해 줘' })
    expect(brief(readState(store))).toContain('두 장으로 다시 제안해 줘')
  })
})

describe('어긋남', () => {
  function conflicted() {
    const store = tempStore()
    const s = firstHalf(store)
    approve(store, s.one)
    finishWork(store, s)
    const ask = agent.recordAsk(store, '개발', '환불 화면 만들어 줘').id
    const step = agent.addStep(store, '개발', { ask, role: '개발', title: '환불 화면' }).id
    const c = agent.raiseConflict(store, '개발', {
      ask, step, topic: '쿠폰 장수', question: '쿠폰은 몇 장까지인가요?',
      a: { source: s.one, says: '한 장' }, b: { source: 'docs/refund.md 3절', says: '두 장까지 환불' },
    }).id
    return { store, s, ask, step, c }
  }

  it('있던 결정이 맞으면 끝난 일은 그대로다', () => {
    const { store, s, ask, c } = conflicted()
    expect(statusOf(store, ask)).toBe('person')
    person.rule(store, '나', { id: c, pick: 'a', note: '환불 문서가 낡음' })
    const state = readState(store)
    expect(state.inbox).toEqual([])
    expect(state.decisions.get(s.one)?.supersededBy).toBeUndefined()
    expect(brief(state)).toContain('환불 문서가 낡음')
  })

  it('다른 쪽이 맞으면 판정이 새 결정이 되고 끝난 일이 돌아온다', () => {
    const { store, s, c } = conflicted()
    person.rule(store, '나', { id: c, pick: 'b', note: '환불 쪽이 최근에 정한 것' })
    const state = readState(store)
    const now = state.decisions.get(state.decisions.get(s.one)!.supersededBy!)!
    expect(now).toMatchObject({ what: '두 장까지 환불', approvedBy: '나' })
    expect(state.inbox.filter((i) => i.kind === 'review')).toHaveLength(3)
  })

  it('둘 다 아니면 새 글로 정한다', () => {
    const { store, c } = conflicted()
    expect(() => person.rule(store, '나', { id: c, pick: 'other', note: '이유' })).toThrow('정한 글')
    person.rule(store, '나', { id: c, pick: 'other', text: '세 장까지', note: '이유' })
    expect([...readState(store).decisions.values()].filter((d) => !d.supersededBy).map((d) => d.what)).toEqual(['세 장까지'])
    expect(() => person.rule(store, '나', { id: c, pick: 'a', note: '두 번' })).toThrow('이미 정했거나')
  })
})

import { agent, person, readState } from '../src/ops.js'
import type { Store } from '../src/store.js'

/** 쿠폰 이야기. 데모, 화면 시험, README 그림이 모두 이것을 쓴다. */
export function firstHalf(store: Store) {
  const ask = agent.recordAsk(store, '기획', '결제 화면에 쿠폰 넣어 줘. 이번 주 안에.').id
  const plan = agent.addStep(store, '기획', { ask, role: '기획', title: '쿠폰 규칙 정리' }).id
  const design = agent.addStep(store, '기획', { ask, role: '디자인', title: '쿠폰 고르는 화면' }).id
  const api = agent.addStep(store, '기획', { ask, role: '개발', title: '쿠폰 적용 API' }).id
  const one = agent.proposeDecision(store, '기획', {
    ask, step: plan, topic: '쿠폰 장수', what: '주문 하나에 쿠폰은 한 장만 쓴다', why: '환불할 때 어느 쿠폰을 돌려줄지 분명하다',
    rejected: [{ what: '여러 장 겹쳐 쓰기', why: '할인이 결제 금액을 넘는 경우를 따로 막아야 한다' }],
  }).id
  return { ask, plan, design, api, one }
}

export function finishWork(store: Store, s: ReturnType<typeof firstHalf>) {
  agent.updateStep(store, '기획', { step: s.plan, status: 'done', note: '규칙을 docs/coupon.md에 정리', basis: [s.one] })
  agent.updateStep(store, '디자인', { step: s.design, status: 'done', note: '하나만 고르는 라디오 목록', basis: [s.one] })
  agent.updateStep(store, '개발', { step: s.api, status: 'done', note: 'couponId 하나를 받는 API, 시험 12개 통과', basis: [s.one] })
  agent.finishAsk(store, '개발', { ask: s.ask, result: '쿠폰 한 장을 적용할 수 있음' })
}

export function changeMind(store: Store, s: ReturnType<typeof firstHalf>) {
  const ask = agent.recordAsk(store, '기획', '생일 쿠폰은 다른 쿠폰이랑 같이 쓰게 해 줘.').id
  const plan = agent.addStep(store, '기획', { ask, role: '기획', title: '함께 쓰는 규칙 정리' }).id
  const two = agent.proposeDecision(store, '기획', {
    ask, step: plan, topic: '쿠폰 장수', what: '쿠폰은 두 장까지, 그중 한 장은 생일 쿠폰이어야 한다', why: '생일 쿠폰을 못 쓴다는 문의가 이어졌다',
    rejected: [{ what: '장수 제한 없애기', why: '할인이 결제 금액을 넘을 수 있다' }], supersedes: s.one,
  }).id
  return { ask, plan, two }
}

export function approve(store: Store, id: string) {
  person.approve(store, '나', { id })
  return readState(store)
}

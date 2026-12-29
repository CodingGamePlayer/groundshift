import { agent, person, readState } from '../src/ops.js'
import type { Store } from '../src/store.js'

/** 쿠폰 이야기. 데모, 화면 시험, README 그림이 모두 이것을 쓴다. */
export function firstHalf(store: Store) {
  const ask = agent.recordAsk(store, 'planning', 'Add coupons to the checkout page. This week, please.').id
  const plan = agent.addStep(store, 'planning', { ask, role: 'planning', title: 'Write the coupon rules' }).id
  const design = agent.addStep(store, 'planning', { ask, role: 'design', title: 'Coupon picker' }).id
  const api = agent.addStep(store, 'planning', { ask, role: 'dev', title: 'Apply-coupon API' }).id
  const one = agent.proposeDecision(store, 'planning', {
    ask, step: plan, topic: 'Coupons per order', what: 'One coupon per order', why: 'Refunds stay simple: we always know which coupon to give back',
    rejected: [{ what: 'Stack as many as you like', why: 'the discount could exceed the total' }],
  }).id
  return { ask, plan, design, api, one }
}

export function finishWork(store: Store, s: ReturnType<typeof firstHalf>) {
  agent.updateStep(store, 'planning', { step: s.plan, status: 'done', note: 'rules are in docs/coupon.md', basis: [s.one] })
  agent.updateStep(store, 'design', { step: s.design, status: 'done', note: 'radio list, pick one', basis: [s.one] })
  agent.updateStep(store, 'dev', { step: s.api, status: 'done', note: 'takes a single couponId, 12 tests pass', basis: [s.one] })
  agent.finishAsk(store, 'dev', { ask: s.ask, result: 'one coupon can be applied at checkout' })
}

export function changeMind(store: Store, s: ReturnType<typeof firstHalf>) {
  const ask = agent.recordAsk(store, 'planning', 'Let people use a birthday coupon together with another one.').id
  const plan = agent.addStep(store, 'planning', { ask, role: 'planning', title: 'Write the combining rules' }).id
  const two = agent.proposeDecision(store, 'planning', {
    ask, step: plan, topic: 'Coupons per order', what: 'Up to two coupons, if one is a birthday coupon', why: 'People keep asking why their birthday coupon is refused',
    rejected: [{ what: 'No limit', why: 'the discount could exceed the total' }], supersedes: s.one,
  }).id
  return { ask, plan, two }
}

export function approve(store: Store, id: string) {
  person.approve(store, 'me', { id })
  return readState(store)
}

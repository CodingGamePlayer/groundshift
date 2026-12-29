import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agent, person, readState, refreshWiki } from '../src/ops.js'
import { Store } from '../src/store.js'
import { approve, changeMind, finishWork, firstHalf } from '../scripts/scenario.js'
import { tempStore } from './helpers.js'

const files = (store: Store) => readdirSync(store.dir).filter((f) => f.endsWith('.json')).sort()

it('무엇을 해도 이미 남긴 파일은 한 글자도 바뀌지 않는다', () => {
  const store = tempStore()
  const s = firstHalf(store)
  const before = new Map(files(store).map((f) => [f, readFileSync(join(store.dir, f), 'utf8')]))
  approve(store, s.one)
  finishWork(store, s)
  approve(store, changeMind(store, s).two)
  expect(files(store).length).toBeGreaterThan(before.size)
  for (const [f, text] of before) expect(readFileSync(join(store.dir, f), 'utf8')).toBe(text)
})

it('남긴 뒤에 고친 파일과 빠진 파일을 찾는다', () => {
  const store = tempStore()
  const s = firstHalf(store)
  approve(store, s.one)
  expect(readState(store).problems).toEqual([])
  const file = join(store.dir, files(store).find((f) => f.includes(s.one))!)
  const original = readFileSync(file, 'utf8')

  writeFileSync(file, original.replace('One coupon', 'Ten coupons'))
  expect(readState(store).problems[0]).toContain('changed after it was written')
  writeFileSync(file, original.replace(/\n/g, '\r\n')) // git이 줄 끝을 바꾼 것은 고친 것이 아니다
  expect(readState(store).problems).toEqual([])
  rmSync(file)
  expect(readState(store).problems[0]).toContain('missing')
})

it('비밀 값으로 보이면 남기지 않는다', () => {
  const store = tempStore()
  expect(() => agent.recordAsk(store, '기획', `이 키 써 줘 ghp_${'a'.repeat(36)}`)).toThrow('secret')
  expect(files(store)).toEqual([])
})

it('git 가지 둘에서 다르게 바꾼 결정은 충돌 없이 합쳐지고, 사람이 판정한다', () => {
  const store = tempStore()
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: store.root, stdio: 'pipe', encoding: 'utf8' })
  const commit = () => (git('add', '-A'), git('commit', '-qm', 'x'))
  const s = firstHalf(store)
  approve(store, s.one)
  finishWork(store, s)
  git('init', '-q', '-b', 'main')
  commit()

  const change = (what: string) => {
    const id = agent.proposeDecision(store, '기획', { ask: s.ask, topic: 'Coupons per order', what, why: '이유', rejected: [], supersedes: s.one }).id
    approve(store, id)
    commit()
    return id
  }
  git('checkout', '-qb', 'left')
  const left = change('두 장')
  git('checkout', '-q', 'main')
  const right = change('세 장')
  try {
    git('merge', '-q', 'left')
  } catch {
    // 위키만 충돌한다. 기록 파일은 하나씩 따로라 부딪히지 않는다.
    expect(git('diff', '--name-only', '--diff-filter=U').trim()).toBe('groundshift/WIKI.md')
  }

  expect(refreshWiki(store)).toBe(true) // 사람이 손댄 것이 아니므로 다시 만든다
  let state = readState(store)
  expect(state.inbox).toHaveLength(1) // 무엇이 맞는지 정하기 전에는 다시 볼 일을 묻지 않는다
  const item = state.inbox[0]!
  if (item.kind !== 'conflict') throw new Error('어긋남이어야 한다')
  expect([item.a.source, item.b.source].sort()).toEqual([left, right].sort())

  person.rule(store, '나', { id: item.id, pick: item.a.source === left ? 'a' : 'b', note: '두 장이 맞음' })
  state = readState(store)
  expect(state.decisions.get(right)?.supersededBy).toBe(left)
  expect(state.inbox.map((i) => i.kind === 'review' && i.now)).toEqual([left, left, left])
})

it('폴더를 통째로 옮겨도 같은 상태가 나온다', () => {
  const store = tempStore()
  const s = firstHalf(store)
  approve(store, s.one)
  const copy = tempStore()
  cpSync(store.dir, copy.dir, { recursive: true })
  expect(readState(copy).asks).toEqual(readState(store).asks)
})

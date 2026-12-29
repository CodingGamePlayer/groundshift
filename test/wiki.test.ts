import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { person, readState, refreshWiki } from '../src/ops.js'
import type { Store } from '../src/store.js'
import { renderWiki } from '../src/wiki.js'
import { approve, changeMind, finishWork, firstHalf } from '../scripts/scenario.js'
import { tempStore } from './helpers.js'

const read = (store: Store) => readFileSync(store.wikiPath, 'utf8')
const edit = (store: Store, from: string, to: string) => {
  expect(read(store)).toContain(from)
  writeFileSync(store.wikiPath, read(store).replace(from, to))
}
function decided() {
  const store = tempStore()
  const s = firstHalf(store)
  approve(store, s.one)
  finishWork(store, s)
  return { store, s }
}

it('지금 유효한 결정만 본문에 있고, 옛 결정은 이력으로 남는다', () => {
  const { store, s } = decided()
  approve(store, changeMind(store, s).two)
  expect(read(store)).toContain('쿠폰은 두 장까지')
  expect(read(store)).toContain(`- 전에는: 주문 하나에 쿠폰은 한 장만 쓴다`)
  expect(read(store).match(/^## /gm)).toHaveLength(1)
  expect(read(store)).toBe(renderWiki(readState(store)))
})

it('손댄 결정 글은 덮어쓰지 않고 양쪽을 사람에게 올린다', () => {
  const { store, s } = decided()
  edit(store, '쿠폰은 한 장만 쓴다', '쿠폰은 다섯 장까지 쓴다')
  expect(refreshWiki(store)).toBe(false)
  expect(read(store)).toContain('다섯 장')
  expect(readState(store).inbox).toMatchObject([{ kind: 'conflict', id: `w:${s.one}`, b: { source: 'WIKI.md', says: '주문 하나에 쿠폰은 다섯 장까지 쓴다' } }])
})

it('원문이 맞으면 위키를 되돌리고, 고친 글이 맞으면 새 결정이 되어 끝난 일이 돌아온다', () => {
  const { store, s } = decided()
  const clean = read(store)
  edit(store, '한 장만 쓴다', '다섯 장까지 쓴다')
  person.rule(store, '나', { id: `w:${s.one}`, pick: 'a', note: '잘못 고침' })
  expect(read(store)).toBe(clean)

  edit(store, '한 장만 쓴다', '다섯 장까지 쓴다')
  person.rule(store, '나', { id: `w:${s.one}`, pick: 'b', note: '회의에서 바꿈' })
  const state = readState(store)
  expect(read(store)).toContain('다섯 장까지 쓴다')
  expect(state.inbox.map((i) => i.kind)).toEqual(['review', 'review', 'review'])
})

it('결정 글 밖을 고치면 알리고, 버린 글은 기록에 남긴다', () => {
  const { store } = decided()
  edit(store, '- 왜:', '- 메모: 나중에 확인\n- 왜:')
  expect(readState(store).inbox).toMatchObject([{ kind: 'wiki', lines: ['- 메모: 나중에 확인'] }])
  person.resetWiki(store, '나')
  expect(readState(store).inbox).toEqual([])
  expect(JSON.stringify(readState(store).events.at(-1))).toContain('나중에 확인')
})

it('줄 끝만 바뀐 위키는 손댄 것이 아니다', () => {
  const { store } = decided()
  writeFileSync(store.wikiPath, read(store).replace(/\n/g, '\r\n'))
  expect(readState(store).inbox).toEqual([])
})

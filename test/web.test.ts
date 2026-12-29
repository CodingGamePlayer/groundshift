import { request } from 'node:http'
import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { agent, readState } from '../src/ops.js'
import { startWeb } from '../src/web.js'
import { approve, changeMind, finishWork, firstHalf } from '../scripts/scenario.js'
import { tempStore } from './helpers.js'

let browser: Browser
beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
}, 60_000)
afterAll(() => browser?.close())

it('화면에서 승인하면 끝난 일이 돌아오고, 다시 하라고 하면 단계가 열린다', async () => {
  const store = tempStore()
  const s = firstHalf(store)
  approve(store, s.one)
  finishWork(store, s)
  changeMind(store, s)
  const { url, server } = await startWeb(store, '나', 0)
  const page = await browser.newPage({ locale: 'en-US' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  try {
    await page.getByText('Approving this brings back finished work (3)').waitFor()
    await page.getByRole('button', { name: 'Approve' }).click()
    await page.getByText('For you to decide 3').waitFor()
    await page.getByText('Came back after done').waitFor()

    const work = page.locator('.work').filter({ hasText: 'Apply-coupon API' })
    await work.getByRole('button', { name: 'Redo' }).click()
    await expect.poll(() => page.locator('#error').textContent()).toContain('what to redo')
    await work.getByRole('textbox').fill('두 장을 받게 고치기')
    // 쓰는 사이에 다른 기록이 들어와도 쓰던 글은 남는다
    agent.recordAsk(store, '기획', '<img src=x onerror=alert(1)> 다른 지시')
    await page.getByText('<img src=x onerror=alert(1)> 다른 지시').waitFor()
    expect(await work.getByRole('textbox').inputValue()).toBe('두 장을 받게 고치기')
    await work.getByRole('button', { name: 'Redo' }).click()
    await page.getByText('For you to decide 2').waitFor()
    await page.locator('.work').first().getByRole('button', { name: 'Still fine' }).click()
    await page.getByText('For you to decide 1').waitFor()

    expect(readState(store).steps.get(s.api)).toMatchObject({ status: 'todo', redo: '두 장을 받게 고치기' })
    expect(errors).toEqual([])
  } finally {
    await page.close()
    server.closeAllConnections()
    server.close()
  }
}, 60_000)

it('브라우저 언어가 한국어면 서버가 보낸 오류까지 한국어로 보인다', async () => {
  const store = tempStore()
  firstHalf(store)
  const { url, server } = await startWeb(store, 'me', 0)
  const page = await browser.newPage({ locale: 'ko-KR' })
  await page.goto(url)
  try {
    await page.getByText('내가 정할 것 1').waitFor()
    await page.getByRole('button', { name: '돌려보내기' }).click()
    await expect.poll(() => page.locator('#error').textContent()).toBe('돌려보내는 이유를 적어 주세요.')
  } finally {
    await page.close()
    server.closeAllConnections()
    server.close()
  }
}, 60_000)

it('다른 사이트나 토큰 없는 요청은 승인하지 못한다', async () => {
  const store = tempStore()
  const s = firstHalf(store)
  const { url, server } = await startWeb(store, '나', 0)
  const post = (headers: Record<string, string>) =>
    new Promise<number>((done) => {
      const req = request(`${url}/api/approve`, { method: 'POST', headers }, (res) => (res.resume(), done(res.statusCode!)))
      req.end(JSON.stringify({ id: s.one }))
    })
  try {
    expect(await post({})).toBe(403)
    expect(await post({ 'x-token': 'wrong' })).toBe(403)
    expect(await post({ host: 'evil.example' })).toBe(403)
    expect(readState(store).decisions.size).toBe(0)
  } finally {
    server.close()
  }
})

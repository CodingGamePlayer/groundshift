// README의 그림과 GIF를 실제 화면에서 다시 찍는다. 크롬이 필요하다.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import gifenc from 'gifenc'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'
import { refreshWiki } from '../src/ops.js'
import { Store } from '../src/store.js'
import { startWeb } from '../src/web.js'
import { approve, changeMind, finishWork, firstHalf } from './scenario.js'

const { GIFEncoder, applyPalette, quantize } = gifenc
const width = 1100
const height = 760
const store = Store.init(mkdtempSync(join(tmpdir(), 'groundshift-record-')))
refreshWiki(store)
mkdirSync('docs/images', { recursive: true })

const { url, server } = await startWeb(store, '나', 0)
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width, height }, colorScheme: 'light' })
const gif = GIFEncoder()

async function shot(caption: string, seconds: number) {
  await page.evaluate((text) => {
    const bar = document.getElementById('caption') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'caption' }))
    bar.textContent = text
    bar.style.cssText = 'position:fixed;inset:auto 0 0 0;background:#1d1f1c;color:#fff;padding:13px 28px;font-size:18px;font-weight:600;z-index:9'
    document.body.style.paddingBottom = '60px'
  }, caption)
  const { data } = PNG.sync.read(await page.screenshot())
  const palette = quantize(data, 128)
  gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: seconds * 1000 })
}
const inbox = (count: number) => page.getByText(`내가 정할 것 ${count}`, { exact: true }).waitFor()
const press = async (button: ReturnType<typeof page.getByRole>, caption: string) => {
  await button.scrollIntoViewIfNeeded()
  await button.evaluate((el) => ((el as HTMLElement).style.outline = '3px solid #d9822b'))
  await shot(caption, 1.6)
  await button.click()
}

const first = firstHalf(store)
await page.goto(url)
await inbox(1)
await shot('1. 에이전트가 지시를 나누고, 정할 것을 사람에게 올린다', 3)
approve(store, first.one)
finishWork(store, first)
await inbox(0)
await shot('2. 승인한 결정을 근거로 세 가지 일이 끝났다', 3)

changeMind(store, first)
await inbox(1)
await shot('3. 며칠 뒤, 결정을 바꾸자는 제안이 올라온다', 3.5)
await press(page.getByRole('button', { name: '승인' }), '승인하면 끝난 일 3개를 다시 보게 된다고 먼저 알려 준다')
await inbox(3)
await page.evaluate(() => scrollTo(0, 0))
await shot('4. 옛 결정으로 끝낸 일이 스스로 돌아왔다', 4)
await page.evaluate(() => {
  document.getElementById('caption')?.remove()
  document.body.style.paddingBottom = ''
})
await page.screenshot({ path: 'docs/images/screen.png', fullPage: true })

const work = (title: string) => page.locator('.work').filter({ hasText: title })
await press(work('쿠폰 규칙 정리').getByRole('button', { name: '그대로 둔다' }), '5. 하나씩 판정한다. 그대로 둘 것과')
await inbox(2)
for (const [title, text] of [['쿠폰 고르는 화면', '두 장까지 고를 수 있게'], ['쿠폰 적용 API', '생일 쿠폰을 함께 받게']] as const) {
  await work(title).getByRole('textbox').fill(text)
  await press(work(title).getByRole('button', { name: '다시 한다' }), '다시 할 것')
  await work(title).waitFor({ state: 'detached' })
}
await inbox(0)
await page.evaluate(() => scrollTo(0, 0))
await shot('6. 판정도 기록에 남고, 에이전트는 다음 대화에서 이어 간다', 4)

gif.finish()
writeFileSync('docs/images/demo.gif', gif.bytes())
await browser.close()
server.closeAllConnections()
server.close()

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

const { url, server } = await startWeb(store, 'me', 0)
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width, height }, colorScheme: 'light', locale: 'en-US' })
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
const inbox = (count: number) => page.getByText(`For you to decide ${count}`, { exact: true }).waitFor()
const press = async (button: ReturnType<typeof page.getByRole>, caption: string) => {
  await button.scrollIntoViewIfNeeded()
  await button.evaluate((el) => ((el as HTMLElement).style.outline = '3px solid #d9822b'))
  await shot(caption, 1.6)
  await button.click()
}

const first = firstHalf(store)
await page.goto(url)
await inbox(1)
await shot('1. Agents split the work and bring you what needs deciding', 3)
approve(store, first.one)
finishWork(store, first)
await inbox(0)
await shot('2. Three pieces of work get done, based on your decision', 3)

changeMind(store, first)
await inbox(1)
await shot('3. Days later, someone proposes changing that decision', 3.5)
await press(page.getByRole('button', { name: 'Approve' }), 'It tells you first: approving brings back 3 finished pieces of work')
await inbox(3)
await page.evaluate(() => scrollTo(0, 0))
await shot('4. Work finished under the old decision has come back', 4)
await page.evaluate(() => {
  document.getElementById('caption')?.remove()
  document.body.style.paddingBottom = ''
})
await page.screenshot({ path: 'docs/images/screen.png', fullPage: true })

const work = (title: string) => page.locator('.work').filter({ hasText: title })
await press(work('Write the coupon rules').getByRole('button', { name: 'Still fine' }), '5. Go through them one by one. This one is still fine')
await inbox(2)
for (const [title, text] of [['Coupon picker', 'let people pick two'], ['Apply-coupon API', 'accept a birthday coupon too']] as const) {
  await work(title).getByRole('textbox').fill(text)
  await press(work(title).getByRole('button', { name: 'Redo' }), 'This one needs redoing')
  await work(title).waitFor({ state: 'detached' })
}
await inbox(0)
await page.evaluate(() => scrollTo(0, 0))
await shot('6. Your calls are recorded, and agents pick it up in their next conversation', 4)

gif.finish()
writeFileSync('docs/images/demo.gif', gif.bytes())
await browser.close()
server.closeAllConnections()
server.close()

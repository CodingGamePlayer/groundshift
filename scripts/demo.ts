// 임시 폴더에 예시 기록을 만들고 화면을 연다.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshWiki } from '../src/ops.js'
import { Store } from '../src/store.js'
import { startWeb } from '../src/web.js'
import { approve, changeMind, finishWork, firstHalf } from './scenario.js'

const store = Store.init(mkdtempSync(join(tmpdir(), 'groundshift-demo-')))
refreshWiki(store)
const first = firstHalf(store)
approve(store, first.one)
finishWork(store, first)
changeMind(store, first)
const { url } = await startWeb(store, '나', Number(process.env.PORT ?? 0))
console.log(`예시 화면: ${url}\n기록 폴더: ${store.dir}\n끄려면 Ctrl+C`)

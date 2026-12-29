import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshWiki } from '../src/ops.js'
import { Store } from '../src/store.js'

export function tempStore() {
  const store = Store.init(mkdtempSync(join(tmpdir(), 'groundshift-')))
  refreshWiki(store)
  return store
}

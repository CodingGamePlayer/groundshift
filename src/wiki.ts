import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { topicKey, type Decision, type Item, type State } from './state.js'

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const FOOTER = /<!-- groundshift:hash ([0-9a-f]+) -->\n?$/
const BLOCK = /<!-- (d-[0-9a-f]{8}) -->\n([\s\S]*?)\n<!-- \/\1 -->/g

/** 결정 글에 주석 표시가 들어가면 구역이 깨지므로 풀어 쓴다. */
const safe = (text: string) => text.trim().replace(/\r\n/g, '\n').replace(/<!--/g, '&lt;!--')
const line = (text: string) => safe(text).replace(/\s*\n\s*/g, ' ')

/** 지금 유효한 결정만 모은 문서. 언제 만들어도 기록이 같으면 글자까지 같다. */
export function renderWiki(state: State): string {
  const current = [...state.decisions.values()].filter((d) => !d.supersededBy)
  current.sort((a, b) => (topicKey(a.topic) < topicKey(b.topic) ? -1 : 1))
  const out = [
    '# Decisions in force',
    '',
    'Rebuilt from the records. If you edit this file it is not overwritten: a person is asked whether the record or the edit is right.',
    '',
  ]
  if (!current.length) out.push('Nothing decided yet.', '')
  for (const d of current) {
    out.push(`## ${line(d.topic)}`, '', `<!-- ${d.id} -->`, safe(d.what), `<!-- /${d.id} -->`, '', `- Why: ${line(d.why)}`)
    for (const r of d.rejected) out.push(`- Rejected: ${line(r.what)} (${line(r.why)})`)
    out.push(`- Decided by: ${line(d.approvedBy)}, ${d.at.slice(0, 10)}, record \`${d.id}\``)
    for (const old of history(state, d)) out.push(`- Before: ${line(old.what)} (${old.at.slice(0, 10)}, \`${old.id}\`)`)
    out.push('')
  }
  const body = out.join('\n')
  return `${body}<!-- groundshift:hash ${hash(body)} -->\n`
}

function history(state: State, decision: Decision): Decision[] {
  const found: Decision[] = []
  const queue = [decision.id]
  while (queue.length) {
    const id = queue.shift()
    for (const d of state.decisions.values()) {
      if (d.supersededBy === id && !found.includes(d)) {
        found.push(d)
        queue.push(d.id)
      }
    }
  }
  return found.sort((a, b) => (a.at < b.at ? 1 : -1))
}

export type Drift = { edited: { id: string; says: string }[]; outside: string[] }

/** git이 남긴 충돌 표시를 걷어 내고 양쪽을 되살린다. */
function mergeSides(text: string): string[] {
  if (!/^<{7} /m.test(text)) return [text]
  const conflict = /^<{7} .*\n([\s\S]*?)(?:^\|{7}.*\n[\s\S]*?)?^={7}\n([\s\S]*?)^>{7} .*\n?/gm
  return [text.replace(conflict, '$1'), text.replace(conflict, '$2')]
}

/** 사람이 손댄 곳을 찾는다. 오래됐을 뿐 손대지 않은 문서는 어긋난 것이 아니다. */
export function findDrift(text: string, state: State): Drift {
  const drift: Drift = { edited: [], outside: [] }
  const sides = mergeSides(text.replace(/\r\n/g, '\n'))
  for (const side of sides) {
    const stamp = FOOTER.exec(side)?.[1]
    const body = side.replace(FOOTER, '')
    if (stamp && hash(body) === stamp) continue
    const edited: Drift['edited'] = []
    const restored = body.replace(BLOCK, (whole, id: string, says: string) => {
      const original = state.decisions.get(id)
      if (!original || safe(original.what) === says) return whole
      edited.push({ id, says: says.trim() })
      return `<!-- ${id} -->\n${safe(original.what)}\n<!-- /${id} -->`
    })
    for (const e of edited) if (!drift.edited.some((d) => d.id === e.id)) drift.edited.push(e)
    if (!stamp || hash(restored) !== stamp) {
      const known = new Set(renderWiki(state).split('\n'))
      const lines = restored.split('\n').filter((l) => l.trim() && !known.has(l))
      drift.outside.push(...(lines.length ? lines : ['Lines were removed or reordered.']))
    }
  }
  return drift
}

/** 위키에서 손댄 곳을 사람이 정할 것으로 바꾼다. */
export function wikiItems(path: string, state: State): Item[] {
  if (!existsSync(path)) return []
  const drift = findDrift(readFileSync(path, 'utf8'), state)
  const items: Item[] = drift.edited.map(({ id, says }) => {
    const decision = state.decisions.get(id)!
    return {
      kind: 'conflict', id: `w:${id}`, topic: decision.topic, by: 'groundshift',
      question: 'The wiki was edited and no longer matches the decision. Which one is right?',
      a: { source: id, says: decision.what }, b: { source: 'WIKI.md', says: says || '(removed)' },
    }
  })
  if (drift.outside.length) items.push({ kind: 'wiki', id: 'wiki', lines: drift.outside.slice(0, 20) })
  return items
}

/** 손댄 곳이 없을 때만 다시 만든다. */
export function syncWiki(path: string, state: State): boolean {
  if (existsSync(path)) {
    const drift = findDrift(readFileSync(path, 'utf8'), state)
    if (drift.edited.length || drift.outside.length) return false
  }
  writeFileSync(path, renderWiki(state))
  return true
}

/** 판정이 끝난 구역만 원문으로 되돌린다. 다른 구역에 손댄 글은 남는다. */
export function restoreBlock(path: string, state: State, id: string) {
  const original = state.decisions.get(id)
  if (!original || !existsSync(path)) return
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
  const next = text.replace(BLOCK, (whole, found: string) =>
    found === id ? `<!-- ${id} -->\n${safe(original.what)}\n<!-- /${id} -->` : whole,
  )
  writeFileSync(path, next)
}

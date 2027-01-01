import { expect, test } from 'claude-code/testing'

import type { Commit } from '../types'
import { clip, fit, layout, namesOf, parseStatus, rowSvg, rowText, stepFor } from '../hooks/git'

const c = (hash: string, ...parents: string[]): Commit => ({ hash, parents, refs: [], subject: hash, author: 'a', time: 0 })

test('every line that leaves a row enters the next one at the same place', () => {
  const rows = layout([c('a', 'b', 'c'), c('d', 'e'), c('b', 'f'), c('c', 'e'), c('e', 'f'), c('f', 'g'), c('g')])
  const ends = (i: number, y: number) => {
    const at = (rows[i]?.lines ?? []).flatMap(([x1, y1, x2, y2]) => [...(y1 === y ? [x1] : []), ...(y2 === y ? [x2] : [])])
    return [...new Set(at)].sort().join()
  }
  for (let i = 0; i + 1 < rows.length; i++) expect(ends(i, 2)).toBe(ends(i + 1, 0))
})

test('a clipped diff still counts its own lines right', () => {
  const lines = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? `+new ${i}` : i % 3 === 1 ? `-old ${i}` : ` same ${i}`))
  const { diff, left } = clip(`@@ -10,40 +20,40 @@ name\n${lines.join('\n')}\n`, 24)
  const [head = '', ...body] = diff.split('\n')
  const m = /^@@ -10,(\d+) \+20,(\d+) @@ name$/.exec(head)
  expect(Number(m?.[1])).toBe(body.filter(l => l[0] !== '+').length)
  expect(Number(m?.[2])).toBe(body.filter(l => l[0] !== '-').length)
  expect(body.length + left).toBe(60)
  // A cut that lands right after a hunk's heading leaves the heading out too.
  const two = clip(`@@ -1,1 +1,1 @@\n a\n@@ -9,30 +9,30 @@\n${Array(30).fill(' b').join('\n')}`, 3)
  expect(two.diff).toBe('@@ -1,1 +1,1 @@\n a')
  expect(clip('@@ -1,2 +1,2 @@\n a\n b\n', 1).left).toBe(0)
})

test('a branch and its copy on the remote are one name', () => {
  const names = namesOf(['HEAD -> main', 'origin/main', 'origin/HEAD', 'origin/ana/logs', 'tag: v1'], new Set(['origin/ana/logs']), new Set(['main']))
  expect(names.map(n => n.short).join()).toBe('main,ana/logs,v1')
  expect(names.map(n => n.at).join()).toBe('both,remote,local')
  const two = namesOf(['HEAD -> feature/login', 'login'], new Set(), new Set(['feature/login', 'login']))
  expect(two.map(n => n.short).join()).toBe('feature/login,login')
})

test('a branch apart from its copy on the remote is told from it', () => {
  const locals = new Set(['main', 'topic'])
  const ahead = namesOf(['HEAD -> main'], new Set(), locals)
  const behind = namesOf(['origin/main'], new Set(), locals)
  expect([...ahead, ...behind].map(n => `${n.short} ${n.at}`).join()).toBe('main local,main remote')
  expect(namesOf(['topic', 'tag: old/topic'], new Set(), locals).map(n => n.at).join()).toBe('local,local')
})

test('branches are named before tags', () => {
  const names = namesOf(['tag: v1', 'origin/main', 'main'], new Set(), new Set(['main']))
  expect(names.map(n => `${n.short} ${n.at}`).join()).toBe('main both,v1 local')
})

test('up to 15 lines each get a column, the busy ones first, and the rest share a gray one', () => {
  for (const count of [3, 15, 16, 126]) {
    // Every tip waits for a parent further back, and the last one has a commit on every later row.
    const tips = Array.from({ length: count }, (_, i) => c(`tip${i}`, i === count - 1 ? 'x0' : `base${i}`))
    const rows = fit([...layout([...tips, ...Array.from({ length: 50 }, (_, i) => c(`x${i}`, `x${i + 1}`))])].slice(count))
    const last = rows[49]
    if (!last) throw new Error('no rows')
    expect(last.width).toBe(Math.min(count, 16))
    expect(last.color).toBe(count - 1)
    expect(last.lane).toBe(Math.min(count - 1, 15))
    const svg = rowSvg(last, false, false, stepFor(rows, 360))
    expect(new Set([...svg.matchAll(/M([\d.]+) 0V28/g)].map(m => m[1])).size).toBe(Math.min(count, 16) - 1)
    expect(svg.includes('#8d929c80')).toBe(count > 15)
    expect(rowText(last, 50).length <= 25).toBe(true)
  }
})

test('a nested repository is kept apart, and a remote branch that is gone is told from one that is level', () => {
  const at = ['# branch.head main', '# branch.upstream origin/main']
  const gone = parseStatus([...at, '? sub/', '? new.txt', ''].join('\0'))
  expect(gone.nested).toEqual(['sub'])
  expect(gone.changes.map(f => f.path)).toEqual(['new.txt'])
  expect(gone.isGone).toBe(true)
  expect(parseStatus([...at, '# branch.ab +0 -0', ''].join('\0')).isGone).toBe(false)
})

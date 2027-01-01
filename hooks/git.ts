// Pure parsing and layout: no `$` here, so it can be tested against real git output.
import type { Branch, Commit, FileChange, Row, Stash, Status } from '../types'

export const LOG_FORMAT = '%H%x1f%P%x1f%an%x1f%at%x1f%D%x1f%s%x1e'

export function parseStatus(out: string): Status {
  const s: Status = {
    branch: '', isDetached: false, upstream: '', isGone: false, ahead: 0, behind: 0,
    staged: [], changes: [], conflicts: [], nested: [],
  }
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i] ?? ''
    if (line.startsWith('# branch.head ')) {
      s.branch = line.slice(14)
      s.isDetached = s.branch === '(detached)'
    } else if (line.startsWith('# branch.upstream ')) {
      s.upstream = line.slice(18)
      s.isGone = true // Until the counts below say the remote has it.
    }
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line)
      s.isGone = false
      s.ahead = Number(m?.[1] ?? 0)
      s.behind = Number(m?.[2] ?? 0)
    } else if (line.startsWith('? ') && line.endsWith('/')) s.nested.push(line.slice(2, -1)) // A folder with a repository of its own.
    else if (line.startsWith('? ')) s.changes.push({ path: line.slice(2), badge: 'U' })
    else if (line.startsWith('u ')) {
      s.conflicts.push({ path: line.split(' ').slice(10).join(' '), badge: '!' })
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const isRename = line.startsWith('2 ')
      const f = line.split(' ')
      const path = f.slice(isRename ? 9 : 8).join(' ')
      const from = isRename ? parts[++i] : undefined
      const [x = '.', y = '.'] = f[1] ?? '..'
      const file = (badge: string, isMoved: boolean): FileChange =>
        isMoved && from !== undefined ? { path, from, badge } : { path, badge }
      if (x !== '.') s.staged.push(file(x, x === 'R' || x === 'C'))
      if (y !== '.') s.changes.push(file(y, y === 'R' || y === 'C'))
    }
  }
  return s
}

export function parseLog(out: string): Commit[] {
  return out.split('\x1e').map(r => r.replace(/^\n/, '')).filter(Boolean).map(r => {
    const [hash = '', parents = '', author = '', time = '0', refs = '', subject = ''] = r.split('\x1f')
    return {
      hash, author, subject, time: Number(time),
      parents: parents.split(' ').filter(Boolean),
      refs: refs.split(', ').filter(x => x && !x.endsWith('/HEAD')),
    }
  })
}

export function parseNameStatus(out: string): FileChange[] {
  const p = out.split('\0').filter(x => x !== '')
  const files: FileChange[] = []
  for (let i = 0; i < p.length; ) {
    const badge = (p[i++] ?? '').trim().charAt(0)
    if (badge === 'R' || badge === 'C') {
      const from = p[i++]
      files.push({ path: p[i++] ?? '', from, badge })
    } else files.push({ path: p[i++] ?? '', badge })
  }
  return files
}

// `git diff --numstat -z`: lines added and removed by path. A binary file counts as neither.
export function parseNumstat(out: string): Map<string, [number, number]> {
  const counts = new Map<string, [number, number]>()
  const p = out.split('\0')
  for (let i = 0; i < p.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(p[i] ?? '')
    if (!m) continue
    let path = m[3] ?? ''
    if (!path) { // A rename: the old and the new path follow.
      path = p[i + 2] ?? ''
      i += 2
    }
    if (m[1] !== '-') counts.set(path, [Number(m[1]), Number(m[2])])
  }
  return counts
}

export const withCounts = (files: FileChange[], counts: Map<string, [number, number]>): FileChange[] =>
  files.map(f => {
    const c = counts.get(f.path)
    return c ? { ...f, added: c[0], removed: c[1] } : f
  })

export const REF_FORMAT = '%(refname)%1f%(committerdate:unix)%1f%(worktreepath)'

// Remote branches that have a local one of the same name are left out.
export function parseBranches(out: string, root: string): Branch[] {
  const all = out.split('\n').filter(Boolean).flatMap((l): Branch[] => {
    const [ref = '', time = '0', tree = ''] = l.split('\x1f')
    if (ref.endsWith('/HEAD')) return []
    const isRemote = ref.startsWith('refs/remotes/')
    return [{ name: ref.slice(isRemote ? 13 : 11), isRemote, time: Number(time), isElsewhere: tree !== '' && tree !== root }]
  })
  const locals = new Set(all.filter(b => !b.isRemote).map(b => b.name))
  return all.filter(b => !b.isRemote || !locals.has(b.name.slice(b.name.indexOf('/') + 1)))
}

export const STASH_FORMAT = '%gd%x1f%H%x1f%at%x1f%gs'
export const parseStashes = (out: string): Stash[] =>
  out.split('\n').filter(Boolean).map(l => {
    const [ref = '', hash = '', time = '0', subject = ''] = l.split('\x1f')
    return { ref, hash, time: Number(time), subject: subject.replace(/^(WIP on|On) [^:]+: /, '') }
  })

// The hunks of a patch, safe to draw, or the words to show in their place.
export function readable(patch: string): string {
  const at = patch.indexOf('@@ ')
  if (at < 0) return 'No text changes to show.'
  // A diff cut inside a hunk would not draw, so a very long one is not shown at all.
  if (patch.length - at > 60_000) return 'This diff is too long to show here.'
  // One line of packed code would fill screen after screen, so a line shows its start.
  return patch.slice(at).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/^(.{400}).+$/gm, '$1 …')
}

// One row of the tree: lines as [x1, y1, x2, y2, color] in lane columns, y 0 top, 1 middle, 2 bottom.
export function layout(commits: readonly Commit[]): Row[] {
  const lanes: (string | null)[] = []
  const free = () => {
    const i = lanes.indexOf(null)
    return i < 0 ? lanes.length : i
  }
  return commits.map(c => {
    const lines: Row['lines'] = []
    let lane = lanes.indexOf(c.hash)
    if (lane < 0) lane = free()
    const before = lanes.length
    for (let i = 0; i < before; i++) {
      const wants = lanes[i]
      if (wants == null) continue
      if (wants === c.hash) {
        lines.push([i, 0, lane, 1, i])
        lanes[i] = null
      } else lines.push([i, 0, i, 2, i])
    }
    lanes[lane] = null
    c.parents.forEach((p, n) => {
      // The first parent carries on in this lane, and lanes meet at the commit they share.
      let to = n === 0 ? lane : lanes.indexOf(p)
      if (to < 0) to = free()
      lanes[to] = p
      lines.push([lane, 1, to, 2, to])
    })
    const width = Math.max(before, lanes.length, lane + 1)
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop()
    return { lane, width, lines }
  })
}

// Every row of the pane is this tall, so the tree's lines meet from one row to the next.
export const ROW = 28
// The first column: a chevron, a file's letter and the tree's first line all center in it.
export const LEAD = 20
// Lines sit this far apart, and a little closer when a page has many.
const STEP = 12
const CLOSEST = 7
const COLORS = ['#4c8dff', '#e0a030', '#3fb96b', '#e06ba8', '#a180f5', '#f0864a', '#35b8c4', '#f0635f']
const SHARED = -1
export const colorOf = (i: number) => (i === SHARED ? '#8d929c80' : COLORS[i % COLORS.length] ?? '#4c8dff')

/** A row as drawn: its lines moved to this page's columns, and the color its commit keeps. */
export type Drawn = Row & { color: number }
export const MOST = 15

// At most 15 lines get a column. The ones with a commit or a merge on this page come first, and
// all the rest share one gray line at the left edge, where it never pushes the words over.
export function fit(rows: readonly Row[]): Drawn[] {
  const most = Math.max(0, ...rows.map(r => r.width))
  if (most <= MOST) return rows.map(r => ({ ...r, color: r.lane }))
  const uses = new Map<number, number>()
  const use = (lane: number, n: number) => uses.set(lane, (uses.get(lane) ?? 0) + n)
  for (const r of rows) {
    use(r.lane, 1000)
    for (const [a, , b] of r.lines) {
      use(a, a === b ? 1 : 100)
      if (a !== b) use(b, 100)
    }
  }
  const kept = [...uses].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, MOST).map(([lane]) => lane).sort((a, b) => a - b)
  const column = new Map(kept.map((lane, i) => [lane, i + 1]))
  const at = (lane: number) => column.get(lane) ?? 0
  return rows.map(r => {
    const seen = new Set<string>()
    const lines = r.lines.map(([a, t, b, u, c]): Row['lines'][number] => {
      const isShared = !column.has(a) && !column.has(b)
      return [at(a), t, at(b), u, isShared ? SHARED : c]
    }).filter(l => !seen.has(l.join()) && seen.add(l.join()))
    const width = 1 + Math.max(at(r.lane), ...lines.flatMap(l => [l[0], l[2]]))
    return { lane: at(r.lane), width, lines, color: r.lane }
  })
}

/** How far apart a page's lines sit, so the words keep half the pane. */
export function stepFor(rows: readonly Row[], paneWidth: number): number {
  const most = Math.max(1, ...rows.map(r => r.width))
  if (most === 1) return STEP
  return Math.max(CLOSEST, Math.min(STEP, Math.floor(((paneWidth / 2 - LEAD) / (most - 1)) * 2) / 2))
}
const across = (lane: number, step: number) => LEAD / 2 + lane * step
export const treeWidth = (row: Row, step: number) => Math.ceil(LEAD + (row.width - 1) * step)

const picture = (width: number, height: number, step: number, inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" stroke-width="${Math.max(1, Math.min(2, step / 3))}">${inside}</svg>`

// One path for each color keeps a row of a hundred lines small.
const strokes = (pieces: (readonly [color: string, d: string])[]) => {
  const by = new Map<string, string>()
  for (const [color, d] of pieces) by.set(color, (by.get(color) ?? '') + d)
  return [...by].map(([color, d]) => `<path d="${d}" stroke="${color}"/>`).join('')
}

export function rowSvg(row: Drawn, isHead: boolean, isMerge: boolean, step: number): string {
  const mid = ROW / 2
  const straight: [string, string][] = []
  const bent: [string, string][] = []
  for (const [a, t, b, u, c] of row.lines) {
    const [x1, y1, x2, y2] = [across(a, step), t * mid, across(b, step), u * mid]
    const bend = (y1 + y2) / 2
    if (a === b) straight.push([colorOf(c), `M${x1} ${y1}V${y2}`])
    else bent.push([colorOf(c), `M${x1} ${y1}C${x1} ${bend} ${x2} ${bend} ${x2} ${y2}`])
  }
  const x = across(row.lane, step)
  const c = colorOf(row.color)
  // Where you are is a ringed white dot. A merge is a smaller one.
  const dot = isHead
    ? `<circle cx="${x}" cy="${mid}" r="5" fill="#fff" stroke="${c}" stroke-width="3"/>`
    : `<circle cx="${x}" cy="${mid}" r="${isMerge ? 3 : 4}" fill="${c}"/>`
  return picture(treeWidth(row, step), ROW, step, strokes(straight) + strokes(bent) + dot)
}

// The lines that run on below a row, for the space an opened commit takes. 4,096 is the tallest picture allowed.
export const TALL = 4096
export function runOnSvg(row: Row, step: number): string {
  const on = new Map(row.lines.filter(l => l[3] === 2).map(l => [l[2], colorOf(l[4])]))
  return picture(treeWidth(row, step), TALL, step, strokes([...on].map(([lane, c]) => [c, `M${across(lane, step)} 0V${TALL}`])))
}

// In text a line takes a column, with a space between them while half the pane has room for it.
export function rowText(row: Row, columns: number): string {
  const room = Math.max(6, Math.floor(columns / 2))
  const cells = Array.from({ length: row.width }, () => ' ')
  for (const [a, t, , u] of row.lines) if (t === 0 && u === 2) cells[a] = '│'
  cells[row.lane] = '●'
  if (cells.length <= room) return cells.join(cells.length * 2 - 1 <= room ? ' ' : '')
  return `${cells.slice(0, room - 1).join('')}${row.lane >= room - 1 ? '●' : '…'}`
}

export function ago(seconds: number, now: number): string {
  const d = Math.max(0, now / 1000 - seconds)
  if (d < 60) return 'now'
  if (d < 3600) return `${Math.floor(d / 60)}m`
  if (d < 86400) return `${Math.floor(d / 3600)}h`
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}d`
  if (d < 86400 * 365) return `${Math.floor(d / (86400 * 30))}mo`
  return `${Math.floor(d / (86400 * 365))}y`
}

// About how many rows of the pane a line of code takes once it wraps.
const WRAP = 42
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/

// The start of a long diff, cut so it still reads as whole hunks, and how many lines were left out.
export function clip(diff: string, room: number): { diff: string; left: number } {
  const all = diff.trimEnd().split('\n')
  let used = 0
  let end = 0
  while (end < all.length && used < room) used += Math.max(1, Math.ceil((all[end++] ?? '').length / WRAP))
  // Leaving out a few lines saves nothing.
  if (all.length - end < 8) return { diff: all.join('\n'), left: 0 }
  if (HUNK.test(all[end - 1] ?? '')) end--
  const kept = all.slice(0, end)
  const at = kept.findLastIndex(l => HUNK.test(l))
  const m = HUNK.exec(kept[at] ?? '')
  if (!m) return { diff: all.join('\n'), left: 0 }
  const body = kept.slice(at + 1)
  const count = (skip: string) => body.filter(l => !l.startsWith(skip) && !l.startsWith('\\')).length
  const [was, is] = [count('+'), count('-')]
  kept[at] = `@@ -${was ? m[1] : 0},${was} +${is ? m[2] : 0},${is} @@${m[3]}`
  return { diff: kept.join('\n'), left: all.length - end }
}

// Branch names on a commit, yours first and tags last. A remote's copy of a branch already named only marks that name, and its HEAD says nothing.
// `at` is where the branch is at this commit: here, on the remote, or both.
export type Name = { text: string; short: string; isHead: boolean; isTag: boolean; at: 'local' | 'remote' | 'both' }
export function namesOf(refs: readonly string[], remotes: ReadonlySet<string>, locals: ReadonlySet<string>): Name[] {
  const plain = refs.filter(r => r !== 'HEAD' && !r.endsWith('/HEAD')).map(r => r.replace('HEAD -> ', ''))
  return plain.flatMap((r): Name[] => {
    const isTag = r.startsWith('tag: ')
    const text = r.replace('tag: ', '')
    const after = text.slice(text.indexOf('/') + 1)
    if (!isTag && !locals.has(text) && after !== text && plain.includes(after)) return []
    // Which remote it's on matters less than the name, and there is room for one of them.
    const isRemote = !isTag && !locals.has(text) && (remotes.has(text) || (after !== text && locals.has(after)))
    const hasCopy = !isTag && locals.has(text) && plain.some(x => !x.startsWith('tag: ') && !locals.has(x) && x.includes('/') && x.slice(x.indexOf('/') + 1) === text)
    return [{ text, short: isRemote ? after : text, isHead: !isTag && refs.includes(`HEAD -> ${text}`), isTag, at: isRemote ? 'remote' : hasCopy ? 'both' : 'local' }]
  }).sort((a, b) => Number(a.isTag) - Number(b.isTag))
}

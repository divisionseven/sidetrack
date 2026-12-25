import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Commit, FileChange, Kind, Snap, View } from '../types'
import {
  LOG_FORMAT, REF_FORMAT, STASH_FORMAT, parseBranches, parseLog, parseNameStatus, parseNumstat, parseStashes,
  ago, layout, parseStatus, readable, withCounts,
} from './git'

export const PAGE = 50
export const FIRST: View = {
  busy: '', error: '', errorAt: '', root: '', closed: [], folders: [], isPicking: false, find: '', menu: '',
  isSearching: false, isSigning: true, scope: 'all', search: '', page: 0, draft: '', draftId: 0,
  pending: null, details: [], opens: [], whole: [], branchFrom: null, wanted: { field: '', times: 0 },
}
const snap = atom({ plugin: 'sidetrack', key: 'snap' } as const, null, { shape: 'snap-5' })
const view = atom({ plugin: 'sidetrack', key: 'view' } as const, FIRST, { shape: 'view-6' })

// What the person has typed. Kept out of state so typing never redraws the field.
let typed = ''
export const type = (text: string) => { typed = text }
export const whatIsTyped = () => typed
let refreshing: Promise<void> | null = null
let isStale = false
let misses = 0
let isActing = false
export const isBusy = () => isActing

const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' }

async function git($: EngineInterface, cwd: string | undefined, args: string[], stdin?: string) {
  const isNetwork = ['push', 'pull', 'fetch'].includes(args[0] ?? '')
  // A file named `[x]*.txt` must mean itself. Only where paths are given: with this flag,
  // `git stash --include-untracked` leaves the new files behind.
  const literal = args.includes('--') ? ['--literal-pathspecs'] : []
  return $.process.run(['git', '--no-optional-locks', ...literal, ...args], {
    ...(cwd ? { cwd } : {}),
    ...(stdin === undefined ? {} : { stdin }),
    env: ENV,
    timeoutMs: isNetwork ? 180_000 : 60_000,
  })
}

export function set($: EngineInterface, change: Partial<View>) {
  return update($, view, v => ({ ...v, ...change }))
}
const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)
// Section state and the sign-off choice outlive the session.
export async function remember($: EngineInterface, change: Pick<View, 'closed'> | Pick<View, 'isSigning'>) {
  await set($, change)
  const v = await read($, view)
  await $.store.set('prefs', { closed: v.closed, isSigning: v.isSigning })
}

/** Goes to another repository, or with '' back to the list. Nothing of the last one comes along but the message. */
export async function goTo($: EngineInterface, root: string) {
  await set($, {
    root, page: 0, search: '', isSearching: false, find: '', isPicking: false, menu: '', error: '', pending: null,
    details: [], opens: [], whole: [], folders: [], branchFrom: null,
  })
  await clearMessage($, typed) // The field is drawn anew, so hand it what was typed.
  await update($, snap, () => null)
  await refresh($)
}

/** Stages everything under a folder, but never a repository that sits inside it. */
export const addAll = (nested: string[], under = '') =>
  ['add', '-A', under ? `:(literal)${under}` : '.', ...nested.map(p => `:(exclude,literal)${p}`)]

const say = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function hookNames($: EngineInterface, root: string): Promise<string[]> {
  let dir = ''
  for (const where of ['--local', '--global']) {
    dir ||= (await git($, root, ['config', where, '--type=path', '--get', 'core.hooksPath'])).stdout.trim()
  }
  if (!dir) dir = `${(await git($, root, ['rev-parse', '--git-common-dir'])).stdout.trim()}/hooks`
  if (!dir.startsWith('/')) dir = `${root}/${dir}`
  const known = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'pre-push']
  try {
    return (await $.fs.list(dir)).map(f => f.name).filter(n => known.includes(n))
  } catch {
    return []
  }
}

async function operationOf($: EngineInterface, root: string): Promise<string> {
  const names = [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['rebase-merge', 'rebase'], ['rebase-apply/applying', 'am'], ['rebase-apply', 'rebase']] as const
  const args = names.flatMap(([file]) => ['--git-path', file])
  const paths = lines((await git($, root, ['rev-parse', ...args])).stdout)
  for (const [i, [, name]] of names.entries()) {
    const p = paths[i]
    if (p && (await $.fs.exists(p.startsWith('/') ? p : `${root}/${p}`))) return name
  }
  return ''
}

// Repositories one or two folders down, for a session opened above them.
async function reposBelow($: EngineInterface): Promise<string[]> {
  const [here, found] = await Promise.all([
    $.process.run(['pwd']),
    $.process.run(['find', '.', '-maxdepth', '3', '-name', 'node_modules', '-prune', '-o', '-name', '.git', '-prune', '-print']),
  ])
  const base = here.stdout.trim()
  return lines(found.stdout).map(p => p.replace(/^\.\//, '').replace(/\/?\.git$/, '')).filter(Boolean)
    .sort((a, b) => a.localeCompare(b)).slice(0, 60).map(p => `${base}/${p}`)
}

// Git's own words for a repository that has no commit yet.
const NO_HEAD = /bad revision|unknown revision|ambiguous argument|does not have any commits/

// One page at a time: the desktop app stops drawing a pane partway through a very long list,
// and a list that never grows can't move what the person is reading.
async function history($: EngineInterface, root: string, v: View): Promise<Pick<Snap, 'commits' | 'rows' | 'page' | 'hasMore'>> {
  const args = ['log', '--topo-order', `--max-count=${(v.page + 1) * PAGE + 1}`, `--format=${LOG_FORMAT}`]
  if (v.search) args.push('--regexp-ignore-case', '--fixed-strings', `--grep=${v.search}`)
  // Only branches, remotes and tags: --all would also draw stash internals.
  if (v.scope === 'all') args.push('--branches', '--remotes', '--tags')
  args.push('HEAD', '--')
  const log = await git($, root, args)
  if (log.exitCode !== 0 && !NO_HEAD.test(log.stderr)) throw new Error(log.stderr.trim() || 'Git could not read the history.')
  const all = log.exitCode === 0 ? parseLog(log.stdout) : []
  if (log.isStdoutTruncated) all.pop() // The last one was cut short.
  const page = Math.min(v.page, Math.max(0, Math.ceil(all.length / PAGE) - 1))
  const from = page * PAGE
  return {
    page,
    commits: all.slice(from, from + PAGE),
    // The lines depend on every commit above, so lay them all out and keep this page's.
    rows: v.search ? [] : layout(all).slice(from, from + PAGE),
    hasMore: all.length > from + PAGE,
  }
}

async function load($: EngineInterface, v: View): Promise<Snap> {
  const empty: Snap = {
    root: '', error: '', repos: [], status: parseStatus(''), commits: [], rows: [], page: 0, hasMore: false, now: 0, hasRemote: false, branches: [],
    stashes: [], operation: '', isHeadPushed: false, headParents: -1, hooks: [],
  }
  const top = await git($, v.root || undefined, ['rev-parse', '--show-toplevel'])
  if (top.exitCode !== 0) return { ...empty, error: 'none', repos: await reposBelow($) }
  const root = top.stdout.replace(/\n$/, '')
  const [status, past, refs, stash, pushed, inIndex, inTree, remotes, parents, operation, hooks] = await Promise.all([
    git($, root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
    history($, root, v),
    git($, root, ['for-each-ref', '--sort=-committerdate', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes']),
    git($, root, ['stash', 'list', `--format=${STASH_FORMAT}`]),
    git($, root, ['branch', '-r', '--contains', 'HEAD']),
    git($, root, ['diff', '--cached', '--numstat', '-z']),
    git($, root, ['diff', '--numstat', '-z']),
    git($, root, ['remote']),
    git($, root, ['rev-list', '--parents', '--max-count=1', 'HEAD', '--']),
    operationOf($, root),
    hookNames($, root),
  ])
  if (status.exitCode !== 0) return { ...empty, root, error: status.stderr.trim() || 'Git could not read this repository.' }
  const st = parseStatus(status.stdout)
  return {
    ...empty, root, ...past,
    status: { ...st, staged: withCounts(st.staged, parseNumstat(inIndex.stdout)), changes: withCounts(st.changes, parseNumstat(inTree.stdout)) },
    branches: parseBranches(refs.stdout, root), stashes: parseStashes(stash.stdout),
    operation, now: await $.clock.now(), hasRemote: remotes.stdout.trim() !== '', isHeadPushed: pushed.stdout.trim() !== '',
    headParents: parents.exitCode === 0 ? parents.stdout.trim().split(' ').length - 1 : -1, hooks,
  }
}

// A diff left open keeps up with its file, and closes once the file has nothing left to show.
async function redoOpens($: EngineInterface, s: Snap) {
  const { opens } = await read($, view)
  if (!opens.length || !s.root) return
  const next = (await Promise.all(opens.map(async o => {
    const f = s.status[o.kind].find(x => x.path === o.path)
    return f ? { ...o, diff: await changeDiff($, s.root, o.kind, f) } : null
  }))).filter(o => o !== null)
  if (JSON.stringify(next) === JSON.stringify(opens)) return
  // Something may have been opened or closed while Git was working.
  await update($, view, v => ({
    ...v, opens: v.opens.flatMap(o => (opens.some(was => was.id === o.id) ? next.filter(n => n.id === o.id) : [o])),
  }))
}

// Ages are drawn as of `now`, which moves only when one of them would read differently.
const ages = (s: Snap, now: number) => [...s.commits, ...s.stashes, ...s.branches].map(x => ago(x.time, now)).join()

const isSamePlace = (a: View, b: View) => a.root === b.root && a.page === b.page && a.scope === b.scope && a.search === b.search

async function refreshOnce($: EngineInterface) {
  const v = await read($, view)
  const next = await load($, v)
  // The person moved on while Git was working: what came back is for the wrong place.
  if (!isSamePlace(v, await read($, view))) { isStale = true; return }
  const old = await read($, snap)
  if (old && ages(next, old.now) === ages(next, next.now)) next.now = old.now
  // Git can fail for a moment while something else is writing. Clearing the pane for that would
  // throw the person back to its top, so it takes three in a row.
  if (next.error && old?.root && !old.error && (!v.root || v.root === old.root) && ++misses < 3) return
  misses = 0
  // Write only a real change, so an idle pane is never redrawn.
  if (JSON.stringify(old) !== JSON.stringify(next)) await update($, snap, () => next)
  await redoOpens($, next)
}

/** Reads the repository again. Asked for during a read, it reads once more after that one. */
export function refresh($: EngineInterface): Promise<void> {
  if (refreshing) {
    isStale = true
    return refreshing
  }
  refreshing = (async () => {
    try {
      do {
        isStale = false
        await refreshOnce($)
      } while (isStale)
    } catch (e) {
      await set($, { error: say(e) })
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}
export const isReading = () => refreshing !== null

/** Shows another page of history. Reads only the history, so it is quick. */
export async function turnTo($: EngineInterface, page: number) {
  await set($, { page })
  try {
    const v = await read($, view)
    const s = await read($, snap)
    if (!s?.root) return
    const past = { ...(await history($, s.root, v)), now: await $.clock.now() }
    if (isSamePlace(v, await read($, view))) await update($, snap, now => (now?.root === s.root ? { ...now, ...past } : now))
  } catch (e) {
    await set($, { error: say(e) })
  }
}

const NO_CHANGE = /is now empty|nothing to commit|no changes added to commit|nothing added to commit/
// Git's hints name commands to type in a terminal, which is no help beside buttons.
const withoutHints = (text: string) => text.split('\n').filter(l => !l.startsWith('hint:')).map(l => l.replace(/^(fatal|error): /, '')).join('\n').trim()

// Runs git commands one after another, stops at the first failure, and shows Git's own words.
export async function act($: EngineInterface, busy: string, steps: string[][], at = '', stdin?: string): Promise<boolean> {
  if (isActing) return false
  isActing = true
  let isOk = false
  await set($, { busy, error: '', errorAt: at, pending: null, menu: '' })
  try {
    const root = (await read($, snap))?.root
    isOk = true
    for (const step of steps) {
      let args = step
      // A stash's number changes when another session stashes, so find it by its ID right now.
      if (step[0] === 'stash' && (step[1] === 'pop' || step[1] === 'drop')) {
        const held = parseStashes((await git($, root, ['stash', 'list', `--format=${STASH_FORMAT}`])).stdout).find(x => x.hash === step[2])
        if (!held) throw new Error('That stash is already gone.')
        args = ['stash', step[1], held.ref]
      }
      const r = await git($, root, args, stdin)
      if (r.exitCode !== 0) {
        isOk = false
        const name = args[0] ?? ''
        // A commit whose changes are all here already would leave Git waiting with nothing to finish.
        if ((name === 'cherry-pick' || name === 'revert') && NO_CHANGE.test(r.stdout + r.stderr)) {
          await git($, root, [name, '--skip'])
          await set($, { error: `Nothing to ${name}: this branch already reads that way.` })
          break
        }
        await set($, { error: (withoutHints(r.stderr) || withoutHints(r.stdout) || `git ${name} failed`).slice(0, 2000) })
        break
      }
    }
  } catch (e) {
    isOk = false
    await set($, { error: say(e) })
  }
  isActing = false
  await set($, { busy: '' })
  await refresh($)
  return isOk
}

export async function clearMessage($: EngineInterface, text = '') {
  typed = text
  await update($, view, v => ({ ...v, draft: text, draftId: v.draftId + 1 }))
}

export async function commit($: EngineInterface, mode: 'staged' | 'all' | 'amend') {
  const message = typed.trim()
  const repo = await read($, snap)
  const s = repo?.status
  // A merge already has a message, and can end with nothing left to stage.
  const isMerge = repo?.operation === 'merge'
  if (!message && mode !== 'amend' && !isMerge) {
    const { wanted } = await read($, view)
    return set($, { error: 'Type a commit message first.', errorAt: 'commit', wanted: { field: 'message', times: wanted.times + 1 } })
  }
  if (mode === 'staged' && !isMerge && !s?.staged.length) {
    return set($, { error: 'Nothing is staged yet.', errorAt: 'commit' })
  }
  if (s?.conflicts.length) return set($, { error: 'Resolve and stage the conflicts first.', errorAt: 'commit' })
  if (mode === 'amend' && !message && !s?.staged.length) {
    return set($, { error: 'Type the new message above first, or stage the changes you want to add.', errorAt: 'commit', menu: '' })
  }
  const { isSigning } = await read($, view)
  const args = ['commit', ...(isSigning ? ['--signoff'] : []), ...(mode === 'amend' ? ['--amend'] : []), ...(message ? ['-F', '-'] : isMerge ? ['--no-edit', '--cleanup=strip'] : ['--no-edit'])]
  const steps = mode === 'all' ? [addAll(s?.nested ?? []), args] : [args]
  if (await act($, 'Committing', steps, 'commit', message ? `${message}\n` : undefined)) {
    await clearMessage($)
    $.ui.toast(mode === 'amend' ? 'Last commit amended' : 'Committed')
  }
}

/** Takes back the last commit, and puts its message back in the field if that is empty. */
export async function undo($: EngineInterface) {
  const root = (await read($, snap))?.root
  const [body, name, email] = await Promise.all([
    git($, root, ['log', '-1', '--format=%B']), git($, root, ['config', 'user.name']), git($, root, ['config', 'user.email']),
  ])
  // Committing again adds the person's sign-off again, so theirs stays out of the field.
  const own = `Signed-off-by: ${name.stdout.trim()} <${email.stdout.trim()}>`
  const { isSigning } = await read($, view)
  const message = body.stdout.split('\n').filter(l => !isSigning || l !== own).join('\n').trim()
  if ((await act($, 'Undoing', [['reset', '--soft', 'HEAD~1']], 'commit')) && !typed.trim()) await clearMessage($, message)
}

/** Stashes everything under the words typed so far, or else under how much it holds. */
export async function stash($: EngineInterface, about: string) {
  const name = typed.trim().split('\n')[0] || about
  if (await act($, 'Stashing', [['stash', 'push', '--include-untracked', '-m', name]], 'commit')) $.ui.toast('Stashed')
}

/** Marks a conflict resolved, and asks first if the file still has Git's markers in it. */
export async function resolve($: EngineInterface, id: string, path: string) {
  const step = ['add', '-A', '--', path]
  const check = await git($, (await read($, snap))?.root, ['diff', '--check', '--', path])
  if (!check.stdout.includes('conflict marker')) return void (await act($, 'Staging', [step], id))
  await set($, { error: '', menu: '', pending: { at: id, text: `${path} still has conflict markers in it. Mark it resolved anyway?`, yes: 'Mark resolved', argv: [step], done: '' } })
}

export async function pull($: EngineInterface, s: Snap) {
  const { ahead, behind, branch, upstream } = s.status
  // A pull can make a merge commit, which is signed off like any other.
  const sign = (await read($, view)).isSigning ? ['--signoff'] : []
  if (ahead && behind) {
    // Git refuses to choose between a merge and a rebase unless it has been told.
    const told = await git($, s.root, ['config', '--get-regexp', '^(pull\\.(rebase|ff)|branch\\..*\\.rebase)$'])
    if (!told.stdout.trim()) {
      return set($, { error: '', menu: '', pending: { at: '', text: `${branch} and ${upstream} both have new commits. Merge theirs into yours?`, yes: 'Pull and merge', argv: [['pull', '--no-rebase', ...sign]], done: '' } })
    }
  }
  await act($, 'Pulling', [['pull', ...sign]])
}

export async function suggest($: EngineInterface) {
  if (isActing) return
  isActing = true
  const own = typed
  await set($, { busy: 'Writing', error: '', errorAt: 'commit' })
  try {
    const s = await read($, snap)
    const isStaged = !!s?.status.staged.length
    const diff = await git($, s?.root, ['diff', ...(isStaged ? ['--cached'] : ['HEAD']), '--stat', '--patch'])
    const added = isStaged ? [] : (s?.status.changes ?? []).filter(f => f.badge === 'U').map(f => f.path)
    if (!diff.stdout.trim() && !added.length) throw new Error('There are no changes to describe.')
    // This branch's own latest, whatever the history is showing.
    const past = (await git($, s?.root, ['log', '--max-count=8', '--no-merges', '--format=%s'])).stdout.trim()
    const r = await $.model.complete({
      model: 'haiku',
      system: 'Write one git commit message for the diff. Match the style of the recent subjects. Subject under 72 characters, and a short body only if it adds something. If the person wrote notes, say what they say. Reply with the message alone, no quotes or code fences.',
      prompt: `${own.trim() ? `The person's notes:\n${own.trim().slice(0, 4000)}\n\n` : ''}Recent subjects:\n${past}\n\nDiff:\n${diff.stdout.slice(0, 60_000)}\n\nNew files (names only):\n${added.slice(0, 200).join('\n')}`,
      maxTokens: 400,
      timeoutMs: 30_000,
    })
    if (!r.isAnswered) throw new Error('Claude did not answer. Try again.')
    // Whatever was typed while Claude was writing wins.
    if (typed === own) await clearMessage($, r.text.trim())
  } catch (e) {
    await set($, { error: say(e) })
  }
  isActing = false
  await set($, { busy: '' })
}

export async function push($: EngineInterface, s: Snap) {
  if (s.status.upstream && !s.status.isGone) return act($, 'Pushing', [['push']])
  const remotes = lines((await git($, s.root, ['remote'])).stdout)
  const to = remotes.includes('origin') ? 'origin' : remotes[0]
  if (!to) return set($, { error: 'This repository has no remote to push to.', errorAt: '' })
  return act($, 'Publishing', [['push', '-u', to, s.status.branch]])
}

const COMMIT = ['log', '-1', '--first-parent', '--diff-merges=first-parent', '--root', '--format=']

// Any number stay open: closing one for another would move the list under the pointer.
export async function toggleCommit($: EngineInterface, c: Commit, root: string) {
  if ((await read($, view)).details.some(d => d.hash === c.hash)) {
    return update($, view, v => ({ ...v, menu: v.menu === c.hash ? '' : v.menu, details: v.details.filter(d => d.hash !== c.hash) }))
  }
  const [body, files, sizes] = await Promise.all([
    git($, root, ['show', '-s', '--format=%b', c.hash]),
    // --first-parent shows what a merge brought in; --root covers the first commit.
    git($, root, [...COMMIT, '--name-status', '-z', c.hash]),
    git($, root, [...COMMIT, '--numstat', '-z', c.hash]),
  ])
  const detail = { hash: c.hash, body: body.stdout.trim(), files: withCounts(parseNameStatus(files.stdout), parseNumstat(sizes.stdout)), diffs: [] }
  return update($, view, v => ({ ...v, details: [...v.details.filter(d => d.hash !== c.hash), detail] }))
}

// What a stash holds. New files sit in a third parent of their own, where there are any.
export async function toggleStash($: EngineInterface, hash: string, root: string) {
  if ((await read($, view)).details.some(d => d.hash === hash)) return update($, view, v => ({ ...v, details: v.details.filter(d => d.hash !== hash) }))
  const [files, sizes, added, addedSizes] = await Promise.all([
    git($, root, [...COMMIT, '--name-status', '-z', hash]),
    git($, root, [...COMMIT, '--numstat', '-z', hash]),
    git($, root, [...COMMIT, '--name-status', '-z', `${hash}^3`]),
    git($, root, [...COMMIT, '--numstat', '-z', `${hash}^3`]),
  ])
  const own = withCounts(parseNameStatus(files.stdout), parseNumstat(sizes.stdout))
  const fresh = added.exitCode === 0 ? withCounts(parseNameStatus(added.stdout), parseNumstat(addedSizes.stdout)).map(f => ({ ...f, badge: 'U' })) : []
  return update($, view, v => ({ ...v, details: [...v.details.filter(d => d.hash !== hash), { hash, body: '', files: [...own, ...fresh], diffs: [] }] }))
}

export async function toggleCommitFile($: EngineInterface, root: string, hash: string, f: FileChange) {
  const isOpen = (await read($, view)).details.find(d => d.hash === hash)?.diffs.some(x => x.path === f.path)
  const diff = isOpen ? '' : readable((await git($, root, [...COMMIT, '--patch', f.badge === 'U' ? `${hash}^3` : hash, '--', ...(f.from ? [f.from] : []), f.path])).stdout)
  return update($, view, v => ({
    ...v,
    details: v.details.map(d => {
      if (d.hash !== hash) return d
      const others = d.diffs.filter(x => x.path !== f.path)
      return { ...d, diffs: isOpen ? others : [...others, { path: f.path, diff }] }
    }),
  }))
}

async function changeDiff($: EngineInterface, root: string, kind: Kind, f: FileChange): Promise<string> {
  const r = f.badge === 'U'
    ? await git($, root, ['diff', '--no-index', '--', '/dev/null', f.path])
    : await git($, root, ['diff', ...(kind === 'staged' ? ['--cached'] : kind === 'conflicts' ? ['--ours'] : []), '--', ...(f.from ? [f.from] : []), f.path])
  return readable(r.stdout)
}

export async function toggleChange($: EngineInterface, id: string, kind: Kind, f: FileChange) {
  if ((await read($, view)).opens.some(o => o.id === id)) {
    return update($, view, v => ({ ...v, opens: v.opens.filter(o => o.id !== id) }))
  }
  const diff = await changeDiff($, (await read($, snap))?.root ?? '', kind, f)
  return update($, view, v => ({ ...v, opens: [...v.opens.filter(o => o.id !== id), { id, kind, path: f.path, diff }] }))
}

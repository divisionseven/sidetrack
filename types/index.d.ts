export type FileChange = { path: string; from?: string; badge: string; added?: number; removed?: number }
export type Status = {
  branch: string
  isDetached: boolean
  upstream: string
  /** The branch follows a remote one that is not there (any more). */
  isGone: boolean
  ahead: number
  behind: number
  staged: FileChange[]
  changes: FileChange[]
  conflicts: FileChange[]
  /** Untracked folders that are repositories of their own. */
  nested: string[]
}
export type Commit = {
  hash: string
  parents: string[]
  author: string
  time: number
  refs: string[]
  subject: string
}
/** A commit's place in the drawing: its lane, how many lanes there are, and the line pieces. */
export type Row = { lane: number; width: number; lines: [number, number, number, number, number][] }
export type Branch = { name: string; isRemote: boolean; time: number; isElsewhere: boolean }
export type Stash = { ref: string; hash: string; time: number; subject: string }
export type Snap = {
  root: string
  error: string
  repos: string[]
  status: Status
  /** One page of history. */
  commits: Commit[]
  /** Where each of those commits sits in the tree; empty while searching. */
  rows: Row[]
  page: number
  hasMore: boolean
  /** The time that ages are drawn as of. */
  now: number
  hasRemote: boolean
  branches: Branch[]
  stashes: Stash[]
  operation: string
  isHeadPushed: boolean
  /** How many parents the current commit has; -1 before the first commit. */
  headParents: number
  hooks: string[]
}
/** A question, asked where the person pressed: `at` is the row it belongs to. */
export type Pending = { at: string; text: string; yes: string; argv: string[][]; done: string; no?: string }
export type Kind = 'staged' | 'changes' | 'conflicts'
export type Detail = { hash: string; body: string; files: FileChange[]; diffs: { path: string; diff: string }[] }
export type Open = { id: string; kind: Kind; path: string; diff: string }
export type View = {
  busy: string
  error: string
  errorAt: string
  root: string
  closed: string[]
  folders: string[]
  isPicking: boolean
  find: string
  /** Which menu is open: `commit`, a commit's hash, or none. */
  menu: string
  isSearching: boolean
  isSigning: boolean
  scope: 'all' | 'current'
  search: string
  page: number
  draft: string
  draftId: number
  pending: Pending | null
  details: Detail[]
  opens: Open[]
  /** Long diffs the person asked to see in full. */
  whole: string[]
  branchFrom: string | null
  /** The field last asked for, and how many times a button has asked for one. */
  wanted: { field: string; times: number }
}

declare module 'claude-code' {
  interface PluginState {
    'sidetrack': { snap: Shaped<Snap | null>; view: Shaped<View> }
  }
}

import { atom, read } from 'claude-code'
import type { Register, RenderChildren, UiPressArgument } from 'claude-code'

import type { Commit, Detail, FileChange, Kind, Pending } from '../types'
import {
  FIRST, PAGE, act, addAll, clearMessage, commit, goTo, isBusy, isReading, pull, push, refresh, remember, resolve, set, stash, suggest, toggleChange, toggleCommit,
  toggleCommitFile, toggleStash, turnTo, type, undo, whatIsTyped,
} from './actions'
import { LEAD, ROW, TALL, ago, clip, colorOf, fit, namesOf, rowSvg, rowText, runOnSvg, stepFor, treeWidth } from './git'
import type { Drawn, Name } from './git'
import { AMBER, GLYPHS, MID, RED, iconSvg, inkOf, letterOf, spinnerSvg } from './icons'
import type { IconName } from './icons'
import { drawnAs, freeScroll, ready } from './scroll'

// The same values as in actions.ts: the engine wants them declared in each file that reads them.
const snap = atom({ plugin: 'sidetrack', key: 'snap' } as const, null, { shape: 'snap-5' })
const view = atom({ plugin: 'sidetrack', key: 'view' } as const, FIRST, { shape: 'view-6' })

const PANE = 'sidetrack'
// The pixels in one column of the desktop's font.
const COLUMN = 8.7
// How far a row's highlight reaches past its words, in columns: 4 pixels, which is where the pane cuts it off.
const REACH = 4 / COLUMN
const MOST_FILES = 100
const MOST_BRANCHES = 12
// A long list folds away each folder that holds at least this many of its files.
const LONG_LIST = 12
const FULL_FOLDER = 4
// How many rows of a diff show before "Show all", and the most characters of code one drawing takes.
const DIFF_ROWS = 24
const MOST_CODE = 95_000

// See-through grays, so they sit right on every theme.
const LINE = '#8d929c33'
const PANEL = '#8d929c14'
// A button is lighter than the page in either mode, so it stands up from it.
const RAISED = '#ffffff1a'
const EDGE = '#8d929c66'
const EDGE_LIT = '#8d929cb3'

const WORD: Record<string, string> = { A: 'Added', U: 'New', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed', '!': 'Conflict' }
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text)

export const register: Register = on => {
  freeScroll(on, PANE)

  on('session.start', async ($, e, next) => {
    const prefs = (await $.store.get('prefs')) as { closed?: unknown; isSigning?: unknown } | undefined
    await set($, {
      ...(Array.isArray(prefs?.closed) ? { closed: prefs.closed.map(String) } : {}),
      ...(typeof prefs?.isSigning === 'boolean' ? { isSigning: prefs.isSigning } : {}),
    })
    type((await read($, view)).draft) // After a reload, what the field shows is what gets committed.
    $.clock.every(4000, async () => {
      if (!isBusy() && !isReading() && (await $.ui.panes()).some(p => p.id === PANE)) await refresh($)
    })
    try {
      await $.command.register({ name: 'git', description: 'Open the source control pane', immediate: true })
    } catch {
      await $.command.register({ name: 'sidetrack', description: 'Open the source control pane', immediate: true })
    }
    return next(e)
  })

  on('command.run', { command: ['git', 'sidetrack'] }, async $ => {
    await set($, { busy: '', error: '', pending: null, isPicking: false, find: '', menu: '', branchFrom: null })
    if ((await read($, view)).draft !== whatIsTyped()) await clearMessage($, whatIsTyped())
    await $.ui.open({ id: PANE, title: 'Source control' })
    await refresh($)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Code, Input, Text } = $.ui.resolve(e)
    const Svg = e.surface === 'terminal' ? null : $.ui.resolve(e).Svg
    // Only a pointer can reveal a control, so every other surface shows them all.
    const canHover = e.surface === 'desktop'
    // The desktop app reads a gap of 0 as unset, and then spaces out any list that holds a button.
    const NONE = e.surface === 'desktop' ? 0.0001 : 0
    const s = await read($, snap)
    const v = await read($, view)

    // ---- Parts. A picture as tall as a row sets that row's height; nothing else adds to it.
    const icon = (name: IconName, width = LEAD, color?: string) =>
      Svg ? <Box flexShrink={0}><Svg source={iconSvg(name, width, ROW, color)} alt="" width={width} height={ROW} /></Box> : <Text {...(color ? { color } : { dimColor: true as const })}>{GLYPHS[name]}</Text>
    const iconButton = (key: string, name: IconName, label: string, onPress: () => unknown) => (
      <Box flexShrink={0}><Button key={key} plain label={label} onPress={async () => { await onPress() }}><Box>{icon(name, ROW)}</Box></Button></Box>
    )
    // A press that loses work waits until its row is pointed at, where there is a pointer to do it.
    const onHover = (inside: RenderChildren) => (
      <Box flexShrink={0} {...(canHover ? { display: 'none' as const, hover: { display: 'flex' as const } } : {})}>{inside}</Box>
    )
    // The app fits a row's highlight to what the row holds. So a row reaches a little past its words on
    // each side and pads itself back, which gives the highlight room without moving the words.
    const reach = canHover ? { marginX: -REACH } : {}
    const reachLeft = canHover ? { marginLeft: -REACH } : {}
    const inset = canHover ? { paddingX: REACH } : {}
    const insetLeft = canHover ? { paddingLeft: REACH, paddingRight: 'xs' as const } : {}
    // On the desktop a button has an edge and an icon. Elsewhere it is the surface's own.
    // While its own work runs, a button says so in place. The others go quiet, since a press would do nothing.
    type Press = { icon?: IconName; look?: 'danger'; shown?: string; doing?: string }
    const press = (key: string, label: string, onPress: (e: UiPressArgument) => unknown, { icon: name, look, shown, doing }: Press = {}) => {
      const run = async (e: UiPressArgument) => { await onPress(e) }
      const isDoing = doing !== undefined && v.busy === doing
      const text = shown ?? (isDoing ? `${doing}…` : label)
      if (!canHover || !Svg) return <Button key={key} label={isDoing ? text : label} onPress={run} />
      const isDanger = look === 'danger'
      const picture = isDoing ? spinnerSvg(18, ROW - 2) : iconSvg(name ?? 'blank', name ? 18 : 1, ROW - 2, isDanger ? RED : MID)
      return (
        <Box flexShrink={0}>
          <Button key={key} plain label={label} onPress={run}>
            <Box key={`edge:${key}`} flexDirection="row" alignItems="center" gap={name || isDoing ? 0.5 : NONE} paddingLeft={name || isDoing ? 'xs' : 'md'} paddingRight="md" paddingY={0}
              borderStyle="single" borderColor={isDanger ? `${RED}66` : EDGE} backgroundColor={isDanger ? `${RED}1f` : RAISED} hover={{ borderColor: isDanger ? `${RED}a6` : EDGE_LIT }}>
              <Box flexShrink={0}><Svg source={picture} alt="" width={name || isDoing ? 18 : 1} height={ROW - 2} /></Box>
              <Text wrap="truncate-end" {...(isDanger ? { color: 'error' as const } : {})} dimColor={v.busy !== '' && !isDoing}>{text}</Text>
            </Box>
          </Button>
        </Box>
      )
    }
    // Takes the room its row has left, and lets the button in it fill that room.
    const fill = (inside: RenderChildren) => <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>{inside}</Box>
    const fillRow = (inside: RenderChildren) => <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} {...reachLeft}>{inside}</Box>
    // A heading's highlight spans the pane, under the actions placed over its right end.
    const headRow = (inside: RenderChildren) => <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} {...reach}>{inside}</Box>
    const words = (inside: RenderChildren) => <Box flexGrow={1} flexShrink={1} minWidth={0}>{inside}</Box>
    const small = (text: string) => <Text dimColor size="footnote" tabular>{text}</Text>
    // Something to answer or fix: a mark in the icon column, and the words and buttons on the line every row's words start on.
    const flagged = (key: string, color: string, inside: RenderChildren, end: RenderChildren = null) => (
      <Box key={key} flexDirection="row" alignItems="flex-start" gap="xs">
        {icon('alert', LEAD, color)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="sm" paddingY={0.25}>{inside}</Box>
        {end}
      </Box>
    )
    const quiet = (key: string, label: string, onPress: () => unknown, about = label) => (
      <Button key={key} plain dimColor label={about} onPress={async () => { await onPress() }}><Text size="footnote">{label}</Text></Button>
    )

    if (!s) return <Text dimColor>Loading…</Text>

    if (s.error === 'none') {
      return (
        <Box flexDirection="column" gap="md">
          <Box flexDirection="column" gap={NONE}>
            <Text weight="semibold">{s.repos.length ? 'Choose a repository' : 'No repository here'}</Text>
            <Text dimColor>{s.repos.length ? 'This session is open in a folder that holds several.' : 'Open a session inside a Git repository to see its changes.'}</Text>
          </Box>
          <Box flexDirection="column" gap={NONE} {...reach}>
            {s.repos.map(r => (
              <Button key={`pick:${r}`} plain label={nameOf(r)} onPress={async () => { await goTo($, r) }}>
                <Box flexDirection="row" alignItems="center" gap="xs" {...inset}>{icon('folder')}{words(<Text wrap="truncate-end">{nameOf(r)}<Text dimColor size="footnote">{`  ${nameOf(r.slice(0, r.lastIndexOf('/')))}`}</Text></Text>)}</Box>
              </Button>
            ))}
          </Box>
          {!s.repos.length && <Box>{press('retry', 'Check again', () => refresh($), { icon: 'sync' })}</Box>}
        </Box>
      )
    }
    if (s.error) {
      return (
        <Box flexDirection="column" gap="md">
          <Text color="error">{s.error}</Text>
          <Box>{press('retry', 'Check again', () => refresh($), { icon: 'sync' })}</Box>
        </Box>
      )
    }

    const st = s.status
    const now = s.now
    const paneWidth = e.props.bodyColumns * 8
    const isNarrow = paneWidth < 280
    const total = st.staged.length + st.changes.length
    const isMerge = s.operation === 'merge'
    const canRewrite = s.headParents >= 0 && !s.isHeadPushed && !s.operation

    // Questions and errors show where the press was. One whose row is gone shows at the top.
    const drawn = new Set<string>()
    const ask = (at: string, text: string, yes: string, argv: string[][], done = '', no?: string) =>
      set($, { error: '', menu: '', pending: { at, text, yes, argv, done, ...(no ? { no } : {}) } satisfies Pending })
    const notice = (at: string) => {
      drawn.add(at)
      const p = v.pending?.at === at ? v.pending : null
      const go = async (q: Pending) => {
        if ((await act($, 'Working', q.argv, at)) && q.done) $.ui.toast(q.done)
      }
      const error = v.error && v.errorAt === at ? v.error : ''
      if (error) {
        return (
          flagged(`notice:${at}`, RED, <Text color="error">{error}</Text>, iconButton(`ok:${at}`, 'close', 'Dismiss', () => set($, { error: '' })))
        )
      }
      if (!p) return null
      return (
        <Box key={`notice:${at}`} flexDirection="column" paddingY="xs">
          {flagged(`question:${at}`, AMBER, [
            <Text>{p.text}</Text>,
            <Box flexDirection="row" gap="xs">
              {/^(Discard|Delete|Abort)/.test(p.yes)
                ? press(`yes:${at}`, p.yes, () => go(p), { look: 'danger' })
                : <Button key={`yes:${at}`} variant="primary" onPress={() => go(p)}>{p.yes}</Button>}
              {press(`no:${at}`, p.no ?? 'Cancel', () => set($, { pending: null }))}
            </Box>,
          ])}
        </Box>
      )
    }

    const section = (id: string, title: string, count: number | null, actions: RenderChildren, body: () => RenderChildren) => {
      const isOpen = !v.closed.includes(id)
      return (
        <Box key={`section:${id}`} flexDirection="column" gap="xs">
          <Box flexDirection="row" alignItems="center" gap="xs" position="relative">
            {(canHover ? headRow : fillRow)(
              <Button key={`toggle:${id}`} plain label={`${isOpen ? 'Hide' : 'Show'} ${title.toLowerCase()}`} onPress={async () => {
                // The message field goes away with its section, so keep what was typed.
                if (id === 'commit') await clearMessage($, whatIsTyped())
                await remember($, { closed: isOpen ? [...v.closed, id] : v.closed.filter(c => c !== id) })
              }}>
                <Box flexDirection="row" alignItems="center" gap="xs" {...insetLeft}>
                  {icon(isOpen ? 'down' : 'right')}
                  <Text weight="semibold">{title}</Text>
                  {count !== null && small(String(count))}
                </Box>
              </Button>,
            )}
            {isOpen && actions !== null && (canHover ? <Box position="absolute" top={0} right={0} flexDirection="row" alignItems="center" gap="xs">{icon('blank', 1)}{actions}</Box> : actions)}
          </Box>
          {isOpen && body()}
        </Box>
      )
    }

    const menuRow = (key: string, name: IconName, label: string, about: string, onPress: () => unknown) => (
      <Button key={key} plain label={label} onPress={async () => { await onPress() }}>
        <Box flexDirection="row" alignItems="center" gap="xs" {...(canHover ? insetLeft : { paddingRight: 'xs' as const })}>
          {icon(name)}{words(<Text wrap="truncate-end">{label}</Text>)}
          {about !== '' && <Box flexShrink={0}>{small(about)}</Box>}
        </Box>
      </Button>
    )
    const menu = (rows: RenderChildren) => (
      <Box flexDirection="column" gap={NONE} paddingX="xs" paddingY="xs" borderStyle="round" borderColor={LINE} backgroundColor={PANEL}>{rows}</Box>
    )
    // `autoFocus` yields to the button just pressed. On the desktop that button takes a new key each time it asks
    // for a field, so there is nothing to yield to. Elsewhere, ask for the field by name once it is drawn.
    const opener = (key: string, field: string) => (canHover && v.wanted.field === field ? `${key}#${v.wanted.times}` : key)
    const takes = (field: string) => (!canHover || v.wanted.field === field ? { autoFocus: true as const } : {})
    const want = (field: string) => ({ wanted: { field, times: v.wanted.times + 1 } })
    const typeIn = async (key: string) => {
      if (canHover) return
      await $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
      // The drawing that brings the field hands focus back to the pressed button as it lands, about
      // a tenth of a second later. Asking again once the field has it changes nothing.
      for (const ms of [150, 200]) {
        await $.clock.sleep(ms)
        await $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
      }
    }
    const toggleMenu = (id: string) => set($, { menu: v.menu === id ? '' : id })

    // ---- Files
    let code = 0
    const diffOf = (id: string, diff: string, path: string) => {
      if (!diff.startsWith('@@ ')) return <Text dimColor size="footnote">{diff}</Text>
      const isWhole = v.whole.includes(id)
      let shown = isWhole ? { diff: diff.trimEnd(), left: 0 } : clip(diff, DIFF_ROWS)
      if (code + shown.diff.length > MOST_CODE) shown = clip(diff, DIFF_ROWS)
      if (code + shown.diff.length > MOST_CODE) return <Text dimColor size="footnote">Close another diff to see this one.</Text>
      code += shown.diff.length
      return (
        <Box flexDirection="column" gap="xs">
          <Code source={shown.diff} format="diff" path={path} />
          {shown.left > 0 && <Box>{quiet(`whole:${id}`, `Show ${shown.left} more lines`, () => set($, { whole: [...v.whole, id] }))}</Box>}
          {isWhole && <Box>{quiet(`part:${id}`, 'Show less', () => set($, { whole: v.whole.filter(x => x !== id) }))}</Box>}
        </Box>
      )
    }
    const fileFace = (f: FileChange, room = 0, isOpen = false, spare = 0) => {
      const folder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
      return (
        <Box flexDirection="row" alignItems="center" gap="xs" {...(canHover ? inset : {})}>
          {canHover
            ? <Box flexDirection="row" alignItems="center" justifyContent="center" flexShrink={0} width={LEAD / COLUMN}>{icon('blank', 1)}<Text mono size="footnote" weight="semibold" color={inkOf(f.badge)}>{letterOf(f.badge)}</Text></Box>
            : <Text mono color={inkOf(f.badge)}>{letterOf(f.badge)}</Text>}
          {words(<Text wrap="truncate-end" weight={isOpen ? 'medium' : 'regular'}>{nameOf(f.path)}{folder !== '' && <Text dimColor size="footnote">{`  ${folder}`}</Text>}</Text>)}
          {spare > 0 && icon('blank', spare)}
          {canHover && counts(f)}
          {room > 0 && icon('blank', room)}
        </Box>
      )
    }
    const counts = (f: FileChange) => f.added !== undefined && (
      <Box flexDirection="row" gap={0.5} flexShrink={0}>
        {f.added > 0 && <Text color="success" size="footnote" tabular>{`+${f.added}`}</Text>}
        {!!f.removed && <Text color="error" size="footnote" tabular>{`−${f.removed}`}</Text>}
      </Box>
    )

    // About how many pixels the counts take, so the discard button can sit just before them.
    const countsWidth = (f: FileChange) => [f.added, f.removed].reduce<number>((sum, n) => sum + (n ? `${n}`.length * 7.5 + 12 : 0), 0)

    const fileRow = (f: FileChange, kind: Kind) => {
      const paths = f.from ? [f.from, f.path] : [f.path]
      const id = `${kind}:${f.path}`
      const isNew = f.badge === 'U'
      const open = v.opens.find(o => o.id === id)
      const stage = () => (kind === 'conflicts' ? resolve($, id, f.path) : act($, 'Staging', [['add', '-A', '--', ...paths]], id))
      const unstage = () => act($, 'Unstaging', [['reset', '-q', '--', ...paths]], id)
      const discard = () => ask(id,
        isNew ? `Delete ${f.path}? It was never committed, so this can't be undone.` : `Discard your changes to ${f.path}? This can't be undone.`,
        isNew ? 'Delete file' : 'Discard changes',
        [isNew ? ['clean', '-f', '-q', '--', f.path] : ['restore', '--worktree', '--', ...paths]])
      const openButton = (room = 0) => <Button key={`open:${id}`} plain label={`${WORD[f.badge] ?? 'Changed'}: ${f.path}`} onPress={() => toggleChange($, id, kind, f)}>{fileFace(f, room, open !== undefined, room > 0 && kind === 'changes' ? 20 : 0)}</Button>
      const discardButton = iconButton(`discard:${id}`, isNew ? 'trash' : 'undo', isNew ? 'Delete file' : 'Discard changes', discard)
      const moveButton = kind === 'staged' ? iconButton(`unstage:${id}`, 'minus', 'Unstage', unstage) : iconButton(`stage:${id}`, kind === 'conflicts' ? 'check' : 'plus', kind === 'conflicts' ? 'Mark resolved' : 'Stage', stage)
      const help = kind === 'conflicts' ? `Help me resolve the conflicts in ${f.path}` : `Look at my changes to ${f.path}`
      return (
        <Box key={`file:${id}`} flexDirection="column" gap={NONE}>
          {canHover ? (
            <Box key={id} flexDirection="column" position="relative">
              <Box flexDirection="column" {...reach}>{openButton(ROW - 4)}</Box>
              {kind === 'changes' && <Box position="absolute" top={0} right={Math.ceil((ROW + countsWidth(f)) / COLUMN)}>{onHover(discardButton)}</Box>}
              <Box position="absolute" top={0} right={0}>{moveButton}</Box>
            </Box>
          ) : (
            <Box key={id} flexDirection="row" alignItems="center" gap={0.5}>
              {fill(openButton())}
              {kind === 'changes' && discardButton}
              {counts(f)}
              {moveButton}
            </Box>
          )}
          {notice(id)}
          {open && (
            <Box flexDirection="column" gap="sm" paddingTop="xs" paddingBottom="md">
              {diffOf(id, open.diff, f.path)}
              <Box flexDirection="row" flexWrap="wrap" gap="xs">
                {kind === 'staged' ? press(`unstage-open:${id}`, 'Unstage', unstage, { icon: 'minus' }) : press(`stage-open:${id}`, kind === 'conflicts' ? 'Mark resolved' : 'Stage', stage, { icon: kind === 'conflicts' ? 'check' : 'plus' })}
                {kind === 'changes' && press(`discard-open:${id}`, isNew ? 'Delete' : 'Discard', discard, { icon: isNew ? 'trash' : 'undo' })}
                {press(`ask:${id}`, 'Ask Claude', () => $.prompt.fill({ text: help, mode: 'insert' }), { icon: 'spark' })}
              </Box>
            </Box>
          )}
        </Box>
      )
    }
    const some = (list: FileChange[], kind: Kind) => [
      ...list.slice(0, MOST_FILES).map(f => fileRow(f, kind)),
      list.length > MOST_FILES && small(`and ${list.length - MOST_FILES} more`),
    ]
    const fileList = (list: FileChange[], kind: Kind) => {
      const groups = new Map<string, FileChange[]>()
      for (const f of list) {
        const top = list.length > LONG_LIST && f.path.includes('/') ? f.path.slice(0, f.path.indexOf('/')) : ''
        groups.set(top, [...(groups.get(top) ?? []), f])
      }
      const isFolded = (name: string, held: FileChange[]) => name !== '' && held.length >= FULL_FOLDER
      const folder = (name: string, held: FileChange[]) => {
        const id = `${kind}/${name}`
        const isOpen = v.folders.includes(id)
        return (
          <Box key={`folder:${id}`} flexDirection="column" gap={NONE}>
            <Box flexDirection="row" alignItems="center" gap={0.5}>
              {fillRow(
                <Button key={`fold:${id}`} plain label={`${name}, ${files(held.length)}`} onPress={() => set($, { folders: isOpen ? v.folders.filter(x => x !== id) : [...v.folders, id] })}>
                  <Box flexDirection="row" alignItems="center" gap="xs" {...insetLeft}>
                    {icon(isOpen ? 'down' : 'right')}
                    {words(<Text wrap="truncate-end">{name}<Text dimColor size="footnote">{`  ${files(held.length)}`}</Text></Text>)}
                  </Box>
                </Button>,
              )}
              {kind === 'staged' && iconButton(`unstage:${id}`, 'minus', `Unstage ${name}`, () => act($, 'Unstaging', [['reset', '-q', '--', `${name}/`]]))}
              {kind === 'changes' && iconButton(`stage:${id}`, 'plus', `Stage ${name}`, () => act($, 'Staging', [addAll(st.nested.filter(p => p.startsWith(`${name}/`)), name)]))}
            </Box>
            {isOpen && <Box flexDirection="column" gap={NONE} paddingLeft="lg">{some(held, kind)}</Box>}
          </Box>
        )
      }
      return (
        <Box flexDirection="column" gap={NONE}>
          {[...groups].filter(([n, held]) => isFolded(n, held)).map(([n, held]) => folder(n, held))}
          {some([...groups].filter(([n, held]) => !isFolded(n, held)).flatMap(([, held]) => held), kind)}
        </Box>
      )
    }

    // The files in a commit or a stash.
    const filesOf = (d: Detail) => (
      <Box flexDirection="column" gap={NONE}>
        {d.files.slice(0, MOST_FILES).map(f => {
          const open = d.diffs.find(x => x.path === f.path)
          return (
            <Box key={`f:${d.hash}:${f.path}`} flexDirection="column" gap={NONE}>
              <Box flexDirection="column" {...reach}>
                <Button key={`file:${d.hash}:${f.path}`} plain label={`${WORD[f.badge] ?? 'Changed'}: ${f.path}`} onPress={() => toggleCommitFile($, s.root, d.hash, f)}>{fileFace(f, 1, open !== undefined)}</Button>
              </Box>
              {open && <Box flexDirection="column" paddingTop="xs" paddingBottom="sm">{diffOf(`${d.hash}:${f.path}`, open.diff, f.path)}</Box>}
            </Box>
          )
        })}
        {d.files.length > MOST_FILES && small(`and ${d.files.length - MOST_FILES} more files`)}
      </Box>
    )

    // ---- Commit
    const commitHooks = s.hooks.filter(h => h !== 'pre-push')
    const save = async () => {
      await commit($, st.staged.length || isMerge ? 'staged' : 'all')
      // Nothing typed yet: say so, and put the cursor where the message goes.
      if (!whatIsTyped().trim() && !isMerge && (await read($, view)).errorAt === 'commit') await typeIn(`message-${v.draftId}`)
    }
    // With nothing to commit and nothing to reword, there is no message to write.
    const hasMessage = total > 0 || isMerge || canRewrite || whatIsTyped() !== ''
    const commitPart = section('commit', 'Commit', null, null, () => (
      <Box flexDirection="column" gap="sm">
        {hasMessage && <Input key={`message-${v.draftId}`} rows={3} {...(canHover ? takes('message') : {})} placeholder={st.staged.length ? 'Describe your changes. Return commits them.' : 'Describe your changes'} value={v.draft}
          onInput={async t => {
            type(t)
            if (v.error && v.errorAt === 'commit') await set($, { error: '' }) // They are fixing it.
          }}
          onSubmit={async t => {
            type(t)
            // Return is easy to press by habit, so it never commits files nobody staged.
            if (st.staged.length || isMerge) await save()
            else if (total) await set($, { error: `Nothing is staged, so Return doesn't commit. Press “Commit ${files(total)}” to commit everything.`, errorAt: 'commit' })
          }} />}
        <Box flexDirection="row" alignItems="center" gap="xs">
          {isMerge && st.conflicts.length > 0
            ? <Text dimColor>{`Resolve ${st.conflicts.length} ${st.conflicts.length === 1 ? 'conflict' : 'conflicts'} to finish`}</Text>
            : total > 0 || isMerge
            ? <Button key={opener('commit', 'message')} variant="primary" onPress={save}>{v.busy === 'Committing' ? 'Committing…' : isMerge ? 'Finish merge' : isNarrow ? `Commit ${st.staged.length || total}` : st.staged.length ? `Commit ${st.staged.length} staged` : `Commit ${files(total)}`}</Button>
            : <Box flexDirection="row" alignItems="center" gap="xs">{icon('check')}<Text dimColor>Nothing to commit</Text></Box>}
          {total > 0 && !(isMerge && st.conflicts.length > 0) && press('suggest', 'Write message', () => suggest($), { icon: 'spark', doing: 'Writing', ...(isNarrow ? { shown: 'Write' } : {}) })}
          <Box flexGrow={1} />
          {iconButton('more', 'more', 'More commit actions', () => toggleMenu('commit'))}
        </Box>
        {notice('commit')}
        {v.menu === 'commit' && menu([
          canRewrite && menuRow('amend', 'commit', st.staged.length ? 'Add to last commit' : 'Reword last commit', st.staged.length ? `${st.staged.length} staged` : '', () => commit($, 'amend')),
          canRewrite && s.headParents === 1 && menuRow('undo', 'undo', 'Undo last commit', 'keeps changes', () => undo($)),
          total > 0 && menuRow('stash', 'stash', 'Stash all changes', '', () => stash($, files(total))),
          menuRow('sign', v.isSigning ? 'check' : 'blank', 'Sign off commits', v.isSigning ? 'on' : 'off', () => remember($, { isSigning: !v.isSigning })),
        ])}
        {commitHooks.length > 0 && total > 0 && (
          <Box flexDirection="column" gap="xs">
            {small(`Commits made here skip this repository's Git hooks (${commitHooks.join(', ')}).`)}
            {st.staged.length > 0 && <Box>{press('ask-commit', 'Have Claude commit with hooks', async () => {
              const m = whatIsTyped().trim()
              await $.prompt.submit({ text: `Commit the staged changes only, with the repo's Git hooks running.${m ? ` Use this exact message:\n\n${m}` : ' Write the message.'}`, asUser: true })
            }, { icon: 'spark' })}</Box>}
          </Box>
        )}
      </Box>
    ))

    // ---- Changes and stashes
    const conflictPart = st.conflicts.length > 0 && section('conflicts', 'Conflicts', st.conflicts.length, null, () => fileList(st.conflicts, 'conflicts'))
    const stagedPart = st.staged.length > 0 && section('staged', 'Staged', st.staged.length,
      quiet('unstage-all', 'Unstage all', () => act($, 'Unstaging', [['reset', '-q']])), () => fileList(st.staged, 'staged'))
    const changePart = st.changes.length > 0 && section('changes', 'Changes', st.changes.length,
      quiet('stage-all', 'Stage all', () => act($, 'Staging', [addAll(st.nested)])), () => (
        <Box flexDirection="column" gap="xs">
          {fileList(st.changes, 'changes')}
          {st.nested.length > 0 && small(st.nested.length === 1 ? `${nameOf(st.nested[0] ?? '')} is a repository of its own, so it is left out.` : `${st.nested.length} folders are repositories of their own, so they are left out.`)}
        </Box>
      ))
    const stashPart = s.stashes.length > 0 && section('stashes', 'Stashes', s.stashes.length, null, () => (
      <Box flexDirection="column" gap={NONE}>
        {s.stashes.slice(0, 30).map(x => {
          const id = `stash:${x.hash}`
          const subject = x.subject.replace(/^[0-9a-f]{7,40} /, '')
          const held = v.details.find(d => d.hash === x.hash)
          const openStash = (room: number) => (
            <Button key={`open:${id}`} plain label={`Stash: ${subject}`} onPress={() => toggleStash($, x.hash, s.root)}>
              <Box flexDirection="row" alignItems="center" gap="xs" {...inset}>
                {icon('stash')}
                {words(<Text wrap="truncate-end" weight={held ? 'medium' : 'regular'}>{subject}<Text dimColor size="footnote">{`  ${ago(x.time, now)}`}</Text></Text>)}
                {room > 0 && icon('blank', room + 24)}
              </Box>
            </Button>
          )
          const dropStash = iconButton(`drop:${x.hash}`, 'trash', 'Delete stash', () => ask(id, `Delete the stash “${x.subject}”? Its changes will be lost.`, 'Delete stash', [['stash', 'drop', x.hash]]))
          const restoreStash = quiet(`pop:${x.hash}`, 'Restore', () => act($, 'Restoring the stash', [['stash', 'pop', x.hash]], id))
          return (
            <Box key={id} flexDirection="column" gap={NONE}>
              {canHover ? (
                <Box key={`row:${id}`} flexDirection="column" position="relative">
                  <Box flexDirection="column" {...reach}>{openStash(64)}</Box>
                  <Box position="absolute" top={0} right={0} flexDirection="row" alignItems="center" gap={0.5}>{icon('blank', 1)}{onHover(dropStash)}{restoreStash}</Box>
                </Box>
              ) : (
                <Box key={`row:${id}`} flexDirection="row" alignItems="center" gap={0.5}>{fill(openStash(0))}{dropStash}{restoreStash}</Box>
              )}
              {held && <Box flexDirection="column" paddingLeft={canHover ? (LEAD + 8) / COLUMN : 'md'} paddingBottom="sm">{filesOf(held)}</Box>}
              {notice(id)}
            </Box>
          )
        })}
      </Box>
    ))

    // ---- History
    const remotes = new Set(s.branches.filter(b => b.isRemote).map(b => b.name))
    const locals = new Set(s.branches.filter(b => !b.isRemote).map(b => b.name))
    const isHead = (c: Commit) => c.refs.some(r => r === 'HEAD' || r.startsWith('HEAD -> '))
    const rows = fit(s.rows)
    const step = stepFor(rows, paneWidth)
    // What a name can take once the tree, the age and a few words have their room.
    const chipRoom = (row: Drawn | undefined) => Math.max(6, Math.min(20, Math.floor((paneWidth - (row ? treeWidth(row, step) : LEAD) - 150) / 7)))
    // About how wide a label draws: its letters, its edges and its cloud.
    const labelWidth = (n: Name, row: Drawn | undefined) => 18 + Math.min(n.short.length, chipRoom(row)) * 6 + (n.at === 'local' ? 0 : 18)
    // A second name shows only where it leaves the whole subject in view.
    const shownOn = (c: Commit, row: Drawn | undefined, names: readonly Name[]) => {
      const [first, second] = names
      if (!first) return []
      const room = paneWidth - (row ? treeWidth(row, step) : LEAD) - 54
      const isRoom = Svg && second && c.subject.length * 7 + labelWidth(first, row) + labelWidth(second, row) + 12 <= room
      return isRoom ? [first, second] : [first]
    }
    // A branch's name wears the color of its line.
    const chip = (c: Commit, row: Drawn | undefined) => {
      const names = namesOf(c.refs, remotes, locals)
      const shown = shownOn(c, row, names)
      if (!shown.length) return null
      const color = colorOf(row?.color ?? 0)
      // A cloud after the name: the remote is here too. Before it: this is the remote's branch.
      const cloud = (alt: string) => Svg
        ? <Box flexShrink={0}><Svg source={iconSvg('cloud', 14, 12)} alt={alt} width={14} height={12} /></Box>
        : <Text size="caption" dimColor>{GLYPHS.cloud}</Text>
      return (
        <Box flexDirection="row" alignItems="center" gap={0.5} flexShrink={0}>
          {shown.map(n => (
            <Box key={`${n.isTag ? 'tag' : 'branch'}:${n.text}`} flexDirection="row" alignItems="center" gap={0.5} paddingX="xs" paddingY={0} borderStyle="round" borderColor={n.isHead ? `${color}b3` : '#8d929c00'} backgroundColor={`${color}2e`}>
              {n.at === 'remote' && cloud('Remote branch')}
              <Text size="caption" weight={n.isHead ? 'semibold' : 'regular'}>{cut(n.short, chipRoom(row))}</Text>
              {n.at === 'both' && cloud('Also on the remote')}
            </Box>
          ))}
          {names.length > shown.length && small(`+${names.length - shown.length}`)}
        </Box>
      )
    }
    const branchForm = (hash: string) => (
      <Box flexDirection="row" alignItems="center" gap="xs">
        {fill(<Input key="branch-name" {...takes('branch-name')} placeholder="Branch name" submitLabel="Create" onSubmit={async t => {
          const name = t.trim()
          if (name && (await act($, 'Creating the branch', [['switch', '-c', name, hash]], `commit:${hash}`))) await set($, { branchFrom: null })
        }} />)}
        {iconButton('close-form', 'close', 'Cancel', () => set($, { branchFrom: null }))}
      </Box>
    )
    const detailOf = (c: Commit, row: Drawn | undefined) => {
      const d = v.details.find(x => x.hash === c.hash)
      if (!d) return null
      const short = c.hash.slice(0, 8)
      const at = `commit:${c.hash}`
      const sign = v.isSigning ? ['--signoff'] : []
      // The author is named below, so their own sign-off line says nothing new.
      const body = d.body.split('\n').filter(l => !l.startsWith(`Signed-off-by: ${c.author} `)).join('\n').trim()
      const names = namesOf(c.refs, remotes, locals)
      const width = row ? treeWidth(row, step) : LEAD
      // Beside a wide tree there is no room left to read in, so the commit takes the whole pane.
      const isWide = width > paneWidth / 4 || paneWidth - width < 230
      // Say the subject again only if the row had to cut it: a column is about 8 pixels, a letter about 7.
      const chipWidth = shownOn(c, row, names).reduce((sum, n) => sum + labelWidth(n, row), names[0] ? 12 : 0)
      const isCut = !Svg || c.subject.length * 7 > paneWidth - width - chipWidth - 54
      return (
        <Box key={`detail:${c.hash}`} flexDirection="row" alignItems="stretch" gap="xs">
          {Svg && !isWide && (
            <Box position="relative" overflow="hidden" flexShrink={0}>
              <Svg source={iconSvg('commit', width, 1, 'none')} alt="" width={width} height={1} />
              {row && (
                <Box position="absolute" top={0} left={0} flexDirection="column" gap={NONE}>
                  {Array.from({ length: v.whole.some(id => id.startsWith(c.hash)) ? 16 : 4 }, () => <Svg source={runOnSvg(row, step)} alt="" width={width} height={TALL} />)}
                </Box>
              )}
            </Box>
          )}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="sm" paddingTop={0.25} paddingBottom="lg">
            {[
              <Box flexDirection="column" gap="xs">
                {isCut && <Text weight="semibold">{c.subject}</Text>}
                {body !== '' && <Text>{body.slice(0, 4000)}</Text>}
                {small(`${c.author} · ${new Date(c.time * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`)}
                {names.some(n => names.length > 1 || cut(n.short, chipRoom(row)) !== n.text) && small(names.map(n => n.text).join(', '))}
              </Box>,
              <Box flexDirection="row" alignItems="center" gap="xs">
                {press(`explain:${c.hash}`, 'Ask Claude', () => $.prompt.fill({ text: `Explain commit ${c.hash}`, mode: 'insert' }), { icon: 'spark' })}
                {press(`copy:${c.hash}`, 'Copy ID', async p => {
                  const r = await $.ui.copy({ text: c.hash, surface: p.surface })
                  $.ui.toast(r.isCopied ? `Copied ${short}` : c.hash)
                }, { icon: 'copy' })}
                <Box flexGrow={1} />
                {iconButton(`more:${c.hash}`, 'more', 'More actions for this commit', () => toggleMenu(c.hash))}
              </Box>,
              v.menu === c.hash && <Box flexDirection="column" gap={NONE}>{[
                menuRow('branch-here', 'branch', 'Start a branch here', '', async () => { await set($, { isPicking: false, menu: '', branchFrom: c.hash, ...want('branch-name') }); await typeIn('branch-name') }),
                !isHead(c) && c.parents.length < 2 && menuRow('pick', 'plus', st.isDetached ? 'Copy onto this commit' : `Copy onto ${cut(st.branch, 20)}`, 'cherry-pick', () => ask(at, `Apply ${short} on top of ${st.isDetached ? 'the current commit' : st.branch}? This makes a new commit.`, 'Cherry-pick', [['cherry-pick', ...sign, c.hash]], 'Cherry-picked')),
                c.parents.length < 2 && menuRow('revert', 'undo', 'Undo with a new commit', 'revert', () => ask(at, `Undo ${short} with a new commit${st.isDetached ? '' : ` on ${st.branch}`}?`, 'Revert', [['revert', '--no-edit', ...sign, c.hash]], 'Reverted')),
              ]}</Box>,
              v.branchFrom === c.hash && branchForm(c.hash),
              notice(at),
              filesOf(d),
            ]}
          </Box>
        </Box>
      )
    }
    // The new page takes the old one's place, with its first commit at the top of the pane.
    const turn = async (page: number) => {
      await turnTo($, page)
      // The page has turned either way: where it lands is a nicety.
      await $.ui.scroll({ to: { key: drawnAs('toggle:commits') }, in: PANE, block: 'start' }).catch(() => undefined)
    }
    const pager = (where: string) => (s.page > 0 || s.hasMore) && (
      <Box flexDirection="row" alignItems="center" gap="xs">
        {words(small(`Commits ${s.page * PAGE + 1} to ${s.page * PAGE + s.commits.length}`))}
        {s.page > 0 && press(`newer:${where}`, 'Newer', () => turn(s.page - 1))}
        {s.hasMore && press(`older:${where}`, 'Older', () => turn(s.page + 1))}
      </Box>
    )
    const historyPart = section('commits', 'History', null, [
      quiet('scope', v.scope === 'all' ? 'All branches' : 'This branch', async () => {
        await set($, { scope: v.scope === 'all' ? 'current' : 'all', page: 0 })
        await refresh($)
      }, v.scope === 'all' ? 'Showing all branches. Show only this one' : 'Showing this branch. Show all of them'),
      iconButton(opener('find-commit', 'search'), v.isSearching ? 'close' : 'search', v.isSearching ? 'Close search' : 'Search commits', async () => {
        await set($, { isSearching: !v.isSearching, ...(v.isSearching ? {} : want('search')), ...(v.search ? { search: '', page: 0 } : {}) })
        if (v.search) await refresh($)
        if (!v.isSearching) await typeIn('search')
      }),
    ], () => (
      <Box flexDirection="column" gap="xs">
        {v.isSearching && <Input key="search" submitLabel="Search" placeholder="Words in a message" value={v.search} {...takes('search')}
          onSubmit={async t => { await set($, { search: t.trim(), page: 0 }); await refresh($) }} />}
        {s.commits.length === 0 && <Text dimColor>{v.search ? 'No commits match.' : 'No commits yet.'}</Text>}
        {s.page > 0 && pager('start')}
        <Box flexDirection="column" gap={NONE}>
          {s.commits.map((c, i) => {
            const row = rows[i]
            return (
              <Box key={`row:${c.hash}`} flexDirection="column" gap={NONE}>
                <Box flexDirection="column" {...reach}><Button key={`commit:${c.hash}`} plain label={`${c.subject}, ${c.author}`} onPress={() => toggleCommit($, c, s.root)}>
                  <Box flexDirection="row" alignItems="center" gap="xs" {...inset}>
                    {!row ? icon('commit') : Svg
                      ? <Box flexShrink={0}><Svg source={rowSvg(row, isHead(c), c.parents.length > 1, step)} alt="" width={treeWidth(row, step)} height={ROW} /></Box>
                      : <Text mono>{rowText(row, e.props.bodyColumns)}</Text>}
                    {words(<Text wrap="truncate-end" weight={isHead(c) ? 'semibold' : v.details.some(d => d.hash === c.hash) ? 'medium' : 'regular'}>{c.subject}</Text>)}
                    {chip(c, row)}
                    <Box flexShrink={0} minWidth={canHover ? 30 / COLUMN : 3} flexDirection="row" justifyContent="flex-end" paddingRight="xs">{small(ago(c.time, now))}</Box>
                  </Box>
                </Button></Box>
                {detailOf(c, row)}
              </Box>
            )
          })}
        </Box>
        {pager('end')}
      </Box>
    ))

    // ---- Branch and sync
    const switchTo = async (name: string, isRemote: boolean) => {
      if (await act($, `Switching to ${name}`, [isRemote ? ['switch', '--track', name] : ['switch', name]])) await set($, { isPicking: false, find: '' })
    }
    const create = async (name: string) => {
      if (await act($, 'Creating the branch', [['switch', '-c', name]])) await set($, { isPicking: false, find: '' })
    }
    const picker = () => {
      const q = v.find.trim()
      const match = s.branches.filter(b => (b.isRemote || b.name !== st.branch) && b.name.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => Number(a.isElsewhere) - Number(b.isElsewhere) || Number(a.isRemote) - Number(b.isRemote))
      const isTaken = s.branches.some(b => !b.isRemote && b.name === q)
      // Return takes the branch it names, or the only one left. Otherwise it creates one, and the list says which.
      const open = match.filter(b => !b.isElsewhere)
      const first = q === '' ? undefined : open.find(b => b.name === q) ?? (open.length === 1 ? open[0] : undefined)
      const total = s.branches.length
      const face = (name: string, isRemote: boolean, about: string, isOff: boolean) => (
        <Box flexDirection="row" alignItems="center" gap="xs" {...(canHover ? insetLeft : { paddingRight: 'xs' as const })}>
          {icon(isRemote ? 'cloud' : 'branch')}{words(<Text wrap="truncate-end" dimColor={isOff}>{name}</Text>)}
          <Box flexShrink={0}>{small(about)}</Box>
        </Box>
      )
      return menu([
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="xs" paddingBottom="xs">
          {fill(<Input key="branch-find" {...takes('branch-find')} placeholder="Find or create a branch"
            onInput={t => set($, { find: t })}
            onSubmit={async t => {
              const name = t.trim()
              if (!name) return
              if (name === st.branch) await set($, { isPicking: false, find: '' })
              else if (first) await switchTo(first.name, first.isRemote)
              else if (!isTaken) await create(name)
            }} />)}
          {canHover && !isNarrow ? <Box flexShrink={0} paddingRight="xs">{small(`${total} ${total === 1 ? 'branch' : 'branches'}`)}</Box> : iconButton('close-picker', 'close', 'Close', () => set($, { isPicking: false, find: '' }))}
        </Box>,
        !st.isDetached && st.branch.toLowerCase().includes(q.toLowerCase()) && menuRow('stay', 'check', st.branch, 'current', () => set($, { isPicking: false, find: '' })),
        ...match.slice(0, MOST_BRANCHES).map(b => (b.isElsewhere
          ? face(b.name, b.isRemote, 'in another worktree', true)
          : <Button key={`branch:${b.name}`} plain label={b.name} onPress={() => switchTo(b.name, b.isRemote)}>{face(b.name, b.isRemote, b === first ? 'return' : ago(b.time, now), false)}</Button>)),
        match.length > MOST_BRANCHES && <Box paddingX="xs" paddingY="xs">{small(`${match.length - MOST_BRANCHES} more. Type to narrow the list.`)}</Box>,
        q !== '' && !isTaken && menuRow('create-branch', 'plus', `Create “${q}”`, first ? '' : 'return', () => create(q)),
      ])
    }
    const sync = st.isDetached ? 'Not on a branch' : !st.upstream ? 'Only on this computer' : st.isGone ? `${st.upstream} is not on the remote`
      : st.ahead || st.behind ? (st.behind ? `${st.ahead ? `${st.ahead} ahead, ` : ''}${st.behind} behind ${st.upstream}` : `${st.ahead} ahead of ${st.upstream}`) : `Up to date with ${st.upstream}`
    const stopping = s.operation === 'am' ? 'Abort patches' : `Abort ${s.operation}`
    // The question about aborting takes the place of the notice that led to it.
    const operation = s.operation !== '' && [v.pending?.at !== 'operation' && <Box key="stopped" flexDirection="column" paddingY="xs">{flagged('stopped-text', AMBER, [
      <Text>{s.operation === 'am' ? 'Git stopped partway through applying a set of patches.' : st.conflicts.length ? `A ${s.operation} is waiting for you to resolve ${st.conflicts.length} ${st.conflicts.length === 1 ? 'conflict' : 'conflicts'}.` : `A ${s.operation} is ready to finish.`}</Text>,
      <Box flexDirection="row" gap="xs">
        {st.conflicts.length === 0 && !isMerge && <Button key="continue" variant="primary" onPress={() => act($, 'Continuing', [[s.operation, '--continue']])}>Continue</Button>}
        {press('abort', stopping, () => ask('operation', `${stopping}? Conflict fixes you made will be lost.`, stopping, [[s.operation, '--abort']], '', 'Keep going'))}
      </Box>,
    ])}</Box>, notice('operation')]
    const lost = [v.pending?.at, v.error ? v.errorAt : undefined].filter((at): at is string => at !== undefined && !drawn.has(at))
    const canPush = !st.isDetached && s.hasRemote && ((st.ahead > 0 && !st.behind) || !st.upstream || st.isGone)
    const head = (
      <Box flexDirection="column" gap="xs">
        {v.root !== '' && <Box>{quiet('repo', nameOf(s.root), () => goTo($, ''), 'Change repository')}</Box>}
        <Box flexDirection="row" alignItems="center" gap="xs">
          <Box flexDirection="column" flexShrink={1} minWidth={0} {...reachLeft}>
            <Button key={opener('branch', 'branch-find')} plain label={`Branch: ${st.isDetached ? 'none' : st.branch}`} onPress={async () => {
              await set($, { isPicking: !v.isPicking, find: '', ...(v.isPicking ? {} : want('branch-find')) })
              if (!v.isPicking) await typeIn('branch-find')
            }}>
              <Box flexDirection="row" alignItems="center" gap="xs" {...insetLeft}>
                {icon('branch')}
                <Box flexShrink={1} minWidth={0}><Text weight="semibold" size="heading" wrap="truncate-end">{st.isDetached ? 'Detached HEAD' : st.branch}</Text></Box>
                {icon('down', 16)}
              </Box>
            </Button>
          </Box>
          <Box flexGrow={1} />
          {st.behind > 0 && press('pull', `Pull ${st.behind}`, () => pull($, s), { icon: 'pull', doing: 'Pulling', ...(isNarrow ? { shown: String(st.behind) } : {}) })}
          {canPush && press('push', st.upstream && !st.isGone ? `Push ${st.ahead}` : 'Publish', () => push($, s), { icon: 'push', doing: st.upstream && !st.isGone ? 'Pushing' : 'Publishing', ...(isNarrow && st.upstream && !st.isGone ? { shown: String(st.ahead) } : {}) })}
          {s.hasRemote && iconButton('fetch', 'sync', 'Check the remote for new commits', () => act($, 'Checking the remote', [['fetch', '--all', '--prune']]))}
        </Box>
        <Box flexDirection="row" alignItems="center" gap="xs">
          {Svg && <Box flexShrink={0}><Svg source={v.busy ? spinnerSvg(LEAD, 16) : iconSvg('commit', LEAD, 16, 'none')} alt="" width={LEAD} height={16} /></Box>}
          {words(<Text dimColor size="footnote" wrap="truncate-end">{v.busy ? `${v.busy}…` : sync}</Text>)}
        </Box>
        {canPush && s.hooks.includes('pre-push') && <Box flexDirection="row" gap="xs">{icon('blank')}{words(small("Pushes made here skip this repository's pre-push hook."))}</Box>}
        {v.isPicking && picker()}
        {lost.map(at => notice(at))}
        {operation}
      </Box>
    )

    // Closed sections in a row sit close together, like a list.
    const runs: { id: string; part: RenderChildren }[][] = []
    for (const p of [{ id: 'commit', part: commitPart }, { id: 'conflicts', part: conflictPart }, { id: 'staged', part: stagedPart }, { id: 'changes', part: changePart }, { id: 'stashes', part: stashPart }, { id: 'commits', part: historyPart }]) {
      if (!p.part) continue
      const last = runs[runs.length - 1]
      if (last && v.closed.includes(p.id) && last.every(r => v.closed.includes(r.id))) last.push(p)
      else runs.push([p])
    }

    return ready(
      <Box flexDirection="column" gap="lg">
        {head}
        {runs.map(run => (run.length === 1 ? run[0]?.part : <Box key={`run:${run[0]?.id}`} flexDirection="column" gap="xs">{run.map(r => r.part)}</Box>))}
      </Box>,
      e.surface, Box, REACH,
    )
  })
}

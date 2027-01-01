import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const US = '\x1f'
const RS = '\x1e'
const C = ['c'.repeat(40), 'b'.repeat(40), 'a'.repeat(40)]
const LOG = [
  [C[0], C[2] + ' ' + C[1], 'Ana Diaz', '1700000300', 'HEAD -> main, tag: v1', 'Merge topic'],
  [C[1], C[2], 'Ana Diaz', '1700000200', 'origin/topic', 'Topic work'],
  [C[2], '', 'Ana Diaz', '1700000100', '', 'Initial commit'],
].map(r => r.join(US) + RS).join('\n')
const STATUS = [
  '# branch.oid ' + C[0], '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1',
  '1 M. N... 100644 100644 100644 x y src/app.ts', '1 .M N... 100644 100644 100644 x y README.md', '? new file.txt', '',
].join('\0')

const PANE = {
  plugin: 'sidetrack', component: 'Pane', requestId: 'sidetrack',
  props: { title: 'Source control', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const


const ref = (name: string, time = 1700000000) => [name, String(time), ''].join(US)

function repo(on: Parameters<TestBody>[1], refs: string[], status = STATUS) {
  const ran: string[] = []
  const saved: Record<string, unknown> = {}
  const state: { fails: string; log: (max: number) => string; exists: string; hooks: string[]; stashes: string } = { fails: '', log: () => LOG, exists: '', hooks: [], stashes: '' }
  on('process.run', (_, e) => {
    const a = e.argv.slice(1).filter((x: string) => !x.startsWith('--no-optional') && !x.startsWith('--literal'))
    const line = a.join(' ')
    ran.push(line)
    if (state.fails && line.includes(state.fails)) return { value: { exitCode: 128, stdout: '', stderr: 'fatal: busy', isStdoutTruncated: false, isStderrTruncated: false } }
    let stdout = ''
    if (line.includes('--show-toplevel')) stdout = '/repo\n'
    else if (line.includes('--git-path')) stdout = a.filter((x: string) => x !== 'rev-parse' && x !== '--git-path').map((x: string) => `.git/${x}`).join('\n')
    else if (line === 'remote') stdout = 'origin\n'
    else if (a[0] === 'status') stdout = status
    else if (line.includes('--name-status')) stdout = '\nM\0src/app.ts\0'
    else if (line.includes('--patch') || (a[0] === 'diff' && !line.includes('--numstat'))) stdout = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n'
    else if (a[0] === 'log') stdout = state.log(Number(/--max-count=(\d+)/.exec(line)?.[1] ?? 1))
    else if (a[0] === 'stash' && a[1] === 'list') stdout = state.stashes
    else if (a[0] === 'for-each-ref') stdout = `${refs.join('\n')}\n`
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('clock.now', () => ({ value: 1700000400000 }))
  on('clock.sleep', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: state.exists !== '' && e.path.endsWith(state.exists) }))
  on('fs.list', () => ({ value: state.hooks.map(name => ({ name })) as never }))
  on('store.get', (_, e) => ({ value: saved[e.key] }))
  on('store.set', (_, e) => { saved[e.key] = e.value; return { value: undefined } })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  return { ran, saved, state }
}
const open = { command: 'git', args: '', origin: { kind: 'user' }, presentation: 'inline' } as never

test('stages, shows a diff in place, asks before deleting, and opens a commit', async ($, on) => {
  const { ran } = repo(on, [ref('refs/heads/main'), ref('refs/remotes/origin/topic')])
  await $.command.run(open)
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Topic work/ })).toBeDefined()
    await ui.press({ key: 'stage:changes:README.md' })
    expect(ran.includes('add -A -- README.md')).toBe(true)
    await ui.press({ key: 'open:changes:README.md' })
    expect(await ui.find({ type: 'Code' })).toBeDefined()
    await ui.press({ key: 'open:changes:README.md' })
    await ui.press({ key: 'discard:changes:new file.txt' })
    expect(ran.some(r => r.startsWith('clean'))).toBe(false)
    await ui.press({ key: 'no:changes:new file.txt' })
    await ui.press({ key: 'commit:' + C[1] })
    // A second commit opens without closing the first.
    await ui.press({ key: 'commit:' + C[2] })
    await ui.press({ key: `file:${C[1]}:src/app.ts` })
    expect(await ui.find({ type: 'Code' })).toBeDefined()
    expect(await ui.find({ key: `file:${C[2]}:src/app.ts` })).toBeDefined()
    await ui.press({ key: 'commit:' + C[2] })
    await ui.press({ key: 'commit:' + C[1] })
    await ui.unmount()
  }
  expect(ran.some(r => r.startsWith('clean'))).toBe(false)
})

test('every section closes, stays closed, and keeps a half-written message', async ($, on) => {
  const { saved } = repo(on, [ref('refs/heads/main')])
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'message-0', kind: 'change', text: 'Half a thought' })
  for (const id of ['commit', 'staged', 'changes', 'commits']) await ui.press({ key: `toggle:${id}` })
  expect(await ui.find({ type: 'Input' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /Topic work/ })).toBe(undefined)
  expect((saved.prefs as { closed: string[] }).closed.join()).toBe('commit,staged,changes,commits')
  await ui.press({ key: 'toggle:commit' })
  expect(((await ui.find({ type: 'Input' }))?.props as { value: string }).value).toBe('Half a thought')
})

test('finds any branch among a thousand, and offers to create a new one', async ($, on) => {
  const many = Array.from({ length: 500 }, (_, i) => [ref(`refs/heads/work-${i}`), ref(`refs/remotes/origin/far-${i}`)]).flat()
  const { ran } = repo(on, [ref('refs/heads/main'), ...many])
  await $.command.run(open)
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'branch' })
    await ui.input({ key: 'branch-find', kind: 'change', text: 'FAR-499' })
    await ui.press({ key: 'branch:origin/far-499' })
    expect(ran.includes('switch --track origin/far-499')).toBe(true)
    await ui.press({ key: surface === 'desktop' ? 'branch#1' : 'branch' })
    await ui.input({ key: 'branch-find', kind: 'change', text: 'brand-new' })
    await ui.press({ key: 'create-branch' })
    expect(ran.includes('switch -c brand-new')).toBe(true)
    await ui.unmount()
  }
})

test('a long list folds full folders, and one press stages a folder', async ($, on) => {
  const files = Array.from({ length: 30 }, (_, i) => `? assets/pic-${i}.png`)
  const { ran } = repo(on, [ref('refs/heads/main')], [`# branch.oid ${C[0]}`, '# branch.head main', ...files, '? top.txt', ''].join('\0'))
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'open:changes:assets/pic-3.png' })).toBe(undefined)
  expect(await ui.find({ key: 'open:changes:top.txt' })).toBeDefined()
  await ui.press({ key: 'fold:changes/assets' })
  expect(await ui.find({ key: 'open:changes:assets/pic-3.png' })).toBeDefined()
  await ui.press({ key: 'stage:changes/assets' })
  expect(ran.includes('add -A :(literal)assets')).toBe(true)
})

// A test for each surface, so every one has its own time limit.
for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
  test(`history turns pages in place on ${surface}, reaches the last commit, and never grows`, async ($, on) => {
    const id = (i: number) => String(i).padStart(40, '0')
    const all = Array.from({ length: 1203 }, (_, i) => [id(i), i < 1202 ? id(i + 1) : '', 'Ana Diaz', '1700000000', '', `Commit ${i}`].join(US) + RS)
    const { state } = repo(on, [ref('refs/heads/main')])
    state.log = max => all.slice(0, max).join('\n')
    await $.command.run(open)
    const ui = await $.ui.mount({ ...PANE, surface })
    const shows = async (i: number) => (await ui.find({ key: `commit:${id(i)}` })) !== undefined
    expect(await ui.find({ key: 'newer:end' })).toBe(undefined)
    await ui.press({ key: 'older:end' })
    expect([await shows(49), await shows(50), await shows(99), await shows(100)].join()).toBe('false,true,true,false')
    for (let i = 2; i <= 24; i++) await ui.press({ key: 'older:start' })
    expect([await shows(1199), await shows(1200), await shows(1202)].join()).toBe('false,true,true')
    expect(await ui.find({ key: 'older:end' })).toBe(undefined)
    for (let i = 23; i >= 0; i--) await ui.press({ key: 'newer:end' })
    expect([await shows(0), await shows(50)].join()).toBe('true,false')
    await ui.unmount()
  })
}

test('a Git call that fails for a moment does not clear the pane', async ($, on) => {
  const { state } = repo(on, [ref('refs/heads/main')])
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const isDrawn = async () => (await ui.find({ type: 'Text', text: /Topic work/ })) !== undefined
  state.fails = '--show-toplevel'
  await $.command.run(open)
  expect(await isDrawn()).toBe(true)
  state.fails = 'log'
  await $.command.run(open)
  expect(await isDrawn()).toBe(true)
  state.fails = '--show-toplevel'
  for (let i = 0; i < 3; i++) await $.command.run(open)
  expect(await isDrawn()).toBe(false)
})

test('patches that stopped partway go on and stop with git am, not git rebase', async ($, on) => {
  const { ran, state } = repo(on, [ref('refs/heads/main')])
  state.exists = '/rebase-apply/applying'
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'continue' })
  await ui.press({ key: 'abort' })
  await ui.press({ key: 'yes:operation' })
  expect(ran.filter(r => /--(continue|abort)/.test(r)).join()).toBe('am --continue,am --abort')
})

test("a finished merge leaves Git's comments out of its message", async ($, on) => {
  const { ran, state } = repo(on, [ref('refs/heads/main')])
  state.exists = '/MERGE_HEAD'
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'commit' })
  expect(ran.includes('commit --signoff --no-edit --cleanup=strip')).toBe(true)
})

test('says which hooks a commit skips, and which a push does', async ($, on) => {
  const { state } = repo(on, [ref('refs/heads/main')], STATUS.replace('+2 -1', '+2 -0'))
  state.hooks = ['pre-commit', 'pre-push', 'pre-commit.sample']
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Commits made here.*\(pre-commit\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Pushes made here/ })).toBeDefined()
})

test('the branch menu marks the branch you are on, and says how far it is from its remote', async ($, on) => {
  const { ran } = repo(on, [ref('refs/heads/main'), ref('refs/heads/other')], [`# branch.oid ${C[0]}`, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1', ''].join('\0'))
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /2 ahead, 1 behind origin\/main/ })).toBeDefined()
  await ui.press({ key: 'branch' })
  const before = ran.length
  await ui.press({ key: 'stay' })
  expect(ran.slice(before).some(a => a.startsWith('switch'))).toBe(false)
  expect(await ui.find({ key: 'branch-find' })).toBe(undefined)
})

test('Return in the branch field takes the only match, and creates a branch when several match', async ($, on) => {
  const { ran } = repo(on, [ref('refs/heads/main'), ref('refs/heads/alarms'), ref('refs/heads/alerts')])
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'branch' })
  await ui.input({ key: 'branch-find', kind: 'change', text: 'al' })
  await ui.input({ key: 'branch-find', kind: 'submit', text: 'al' })
  await ui.press({ key: 'branch#1' })
  await ui.input({ key: 'branch-find', kind: 'change', text: 'aler' })
  await ui.input({ key: 'branch-find', kind: 'submit', text: 'aler' })
  expect(ran.filter(r => r.startsWith('switch')).join()).toBe('switch -c al,switch alerts')
})

test('only the field last asked for takes the cursor, and its button steps aside for it', async ($, on) => {
  repo(on, [ref('refs/heads/main')])
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const takesCursor = async (key: string) => (await ui.find({ key }))?.props.autoFocus === true
  await ui.press({ key: 'find-commit' })
  expect(await ui.find({ key: 'find-commit' })).toBe(undefined)
  expect(await takesCursor('search')).toBe(true)
  await ui.press({ key: 'branch' })
  expect(await takesCursor('branch-find')).toBe(true)
  expect(await takesCursor('search')).toBe(false)
  await ui.press({ key: 'branch#2' })
  expect(await ui.find({ key: 'branch-find' })).toBe(undefined)
  expect(await takesCursor('search')).toBe(false)
})

test('a merge with conflicts left offers no way to finish it', async ($, on) => {
  const { state } = repo(on, [ref('refs/heads/main')], [`# branch.oid ${C[0]}`, '# branch.head main', 'u UU N... 100644 100644 100644 100644 a b c src/app.ts', ''].join('\0'))
  state.exists = '/MERGE_HEAD'
  await $.command.run(open)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'commit' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /Resolve 1 conflict to finish/ })).toBeDefined()
})

test('a stash opens to show the files in it', async ($, on) => {
  const { state } = repo(on, [ref('refs/heads/main')])
  const hash = 'd'.repeat(40)
  state.stashes = ['stash@{0}', hash, '1700000000', 'On main: Try it'].join(US) + '\n'
  await $.command.run(open)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: `open:stash:${hash}` })
    expect(await ui.find({ key: `file:${hash}:src/app.ts` })).toBeDefined()
    await ui.press({ key: `open:stash:${hash}` })
    expect(await ui.find({ key: `file:${hash}:src/app.ts` })).toBe(undefined)
    await ui.unmount()
  }
})

test('a row names both its branch and its tag where they fit', async ($, on) => {
  repo(on, [ref('refs/heads/main')])
  await $.command.run(open)
  const wide = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await wide.find({ type: 'Text', text: /^v1$/ })).toBeDefined()
})

test('a row with no room for both names its branch and counts the tag', async ($, on) => {
  repo(on, [ref('refs/heads/main')])
  await $.command.run(open)
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 }, surface: 'desktop' })
  expect(await narrow.find({ type: 'Text', text: /^v1$/ })).toBeUndefined()
  expect(await narrow.find({ type: 'Text', text: /^\+1$/ })).toBeDefined()
})

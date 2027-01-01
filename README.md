<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" width="380" alt="Four colored branch lines that run side by side in the shape of an S">
  </picture>

# Sidetrack

### VS Code style source control, beside your Claude chat

[![Claude Code: 2.1.287+](https://img.shields.io/badge/Claude_Code-2.1.287%2B-D97757?logo=claude&logoColor=white)](#install) [![Best in: the desktop app](https://img.shields.io/badge/Best_in-the_desktop_app-blue)](#install) [![Tested on: macOS](https://img.shields.io/badge/Tested_on-macOS-brightgreen?logo=apple&logoColor=white)](#install) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

[Install](#install) &nbsp;•&nbsp; [Commit](#stage-and-commit) &nbsp;•&nbsp; [Branches](#follow-the-branches) &nbsp;•&nbsp; [Privacy](#privacy)

<br>

  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/demo-dark.webp">
    <img src="assets/demo-light.webp" width="420" alt="Four clicks in the pane: Stage all, Write message, Commit, and Push. The new commit appears at the top of the history and the branch is up to date.">
  </picture>

</div>

## Get started

Claude writes the code and you decide what goes into Git. Stage files, read diffs, commit, push, switch branches and look back through the commit tree, all in a pane next to the conversation.

```sh
claude plugin install sidetrack --marketplace divisionseven/sidetrack
```

Then type `/git` in a session. There are [other ways to install](#install) too.

## Stage and commit

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/stage-dark.png">
    <img src="assets/stage-light.png" width="100%" alt="Left: a commit message, two staged files, three changed files and a stash. Right: a changed file opened in place to show its diff, with Stage, Discard and Ask Claude buttons.">
  </picture>
</p>

Click a file to read its diff in place. Stage it with the plus, or point at the row to discard it. If you would rather not write the message, **Write message** asks Claude Haiku for one, and anything you have already typed is used as a note.

Return commits only what you staged. With nothing staged it does nothing, so a stray keypress can't commit files you haven't looked at. The menu beside the buttons can add to the last commit, reword it, undo it, stash everything, or turn sign-off on and off. Open a stash to see the files in it before you restore it.

Git hooks don't run from the pane. [What to do about it](#git-hooks-dont-run)

## Follow the branches

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/history-dark.png">
    <img src="assets/history-light.png" width="100%" alt="Left: a commit tree with four colored branch lines and branch names in matching colors. Right: further down the same tree, one commit opened to show its message, author, date and a diff.">
  </picture>
</p>

Each branch keeps one color from its first commit to its merge, and its name wears the same color. A cloud after a name means the remote is at that commit too. A cloud before it marks the remote's branch where yours is somewhere else, or where you have none. Open a commit to read its message and files without losing your place in the tree. From there you can start a branch, cherry-pick, revert, copy the ID, or ask Claude about it.

History loads 50 commits at a time. Search looks through commit messages, and you can switch between all branches and the current one.

## Switch, and get out of trouble

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branches-dark.png">
    <img src="assets/branches-light.png" width="100%" alt="Left: the branch menu, with a field to find or create a branch and a list of local and remote branches. Right: a stopped merge, with the conflicted file and a warning that it still has conflict markers.">
  </picture>
</p>

Click the branch name to find, create or switch branches. Type part of a name and press Return to switch to the only match, or to create a branch when there isn't one. Remote branches are in the same list, and a branch that is checked out in another worktree says so.

When a merge, rebase, cherry-pick, revert or `git am` stops partway, the pane says what is waiting and offers to continue or abort. It warns you before marking a file resolved that still has conflict markers in it.

## Install

You need Git and Claude Code 2.1.287 or later. The pane is built for the Claude desktop app. It also draws in the terminal and VS Code, in a plainer form. Developed and tested on macOS.

**From a shell.** This also makes it available in the desktop app.

```sh
claude plugin install sidetrack --marketplace divisionseven/sidetrack
```

**In a terminal session**

```
/plugin install sidetrack --marketplace divisionseven/sidetrack
```

**In the desktop app.** Click **+** next to the prompt box, choose **Plugins**, then **Add marketplace**. Enter `divisionseven/sidetrack` and choose **Add plugin**.

If another plugin already uses `/git`, open the pane with `/sidetrack`.

## What it does on your computer

A mod is code that runs with your permissions, so here is all of it.

- It runs `git` in your session's repository. While the pane is open it reads the state every four seconds. It changes something only when you press a button.
- If the session is opened in a folder above several repositories, it runs `find` three levels down to list them.
- It asks first before it discards changes, deletes a file or stash, cherry-picks, reverts, or aborts. It never force-pushes.
- Amend, reword and undo are offered only while the last commit hasn't been pushed.
- It remembers two things between sessions: which sections you closed, and whether commits are signed off.

### Git hooks don't run

Claude Code runs Git for mods with the repository's hooks turned off, so `pre-commit`, `commit-msg` and `pre-push` are skipped. The pane tells you when a repository has hooks that will be skipped, and **Have Claude commit with hooks** hands the commit to Claude, which runs them.

This matters if you use Git LFS, which uploads its files from `pre-push`. Push those repositories from a terminal.

## Privacy

The mod has no server and no analytics. Two things leave your computer:

- Git talks to your own remotes when you fetch, pull, push or publish.
- **Write message** sends the diff (up to 60,000 characters), the names of new files, your last eight commit subjects and your notes to Claude Haiku, through the account you use for Claude Code. It runs only when you press it.

**Ask Claude** puts a question in the prompt box. Nothing is sent until you send it.

## Work on it

```sh
git clone https://github.com/divisionseven/sidetrack
claude --plugin-dir ./sidetrack
```

```sh
claude plugin validate ./sidetrack
claude plugin test ./sidetrack
```

`hooks/git.ts` parses Git's output and lays out the tree, `hooks/actions.ts` runs Git, and `hooks/register.tsx` draws the pane.

## Support Sidetrack

[![GitHub Sponsors: Donate](https://img.shields.io/badge/GitHub%20Sponsors-Donate-green?logo=githubsponsors)](https://github.com/sponsors/divisionseven) [![Buy Me a Coffee: Donate](https://img.shields.io/badge/BuyMeACoffee-Donate-green?logo=buymeacoffee)](https://buymeacoffee.com/divisionseven)

> [!NOTE]
> Sidetrack is free and open-source software, built and maintained independently.
> If the tool provides value to your workflow or organization, consider supporting its
> continued development, and starring the project so that others can find it.
>
> Your support helps fund ongoing maintenance, feature development, and infrastructure
> costs — keeping the project available to everyone at no cost. Thank you.

## License

[MIT](LICENSE)

From the same maker: [Swatchbook](https://github.com/divisionseven/swatchbook), a theme picker for the Claude desktop app.

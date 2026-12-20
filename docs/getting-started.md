---
title: Getting started
nav_order: 2
---

# Getting started
{: .no_toc }

1. TOC
{:toc}

## Requirements

What you need depends on the skill:

| Skill | What it needs besides a [harness](harnesses) |
| --- | --- |
| [`/grill-board`](grill-board) | [Node](https://nodejs.org/) 22 or later, and [mattpocock/skills](https://github.com/mattpocock/skills) for its `grilling` and `prototype`. Neither Orca nor `gh`. |
| [`/route-tickets`](route-tickets) | Read access to your tracker, which is `gh` for GitHub issues. |
| `/setup-ship-tickets` and `/ship-tickets` | Everything in the next table. |

To ship tickets:

| What | Why |
| --- | --- |
| A [harness](harnesses) | Runs the skills, such as Claude Code or OpenCode. Your session is the coordinator. |
| [Orca](https://github.com/stablyai/orca) 1.4.282 or later | Gives each ticket its own worktree and runs the workers. Start the coordinator session from an Orca terminal. |
| [GitHub CLI](https://cli.github.com/) | Reads issues, opens and merges PRs, watches CI. Run `gh auth login` first. |
| [mattpocock/skills](https://github.com/mattpocock/skills) | Workers build with its `tdd` skill and review with `code-review`. |

`/setup-ship-tickets` checks each of these for you.

## Install the skills

In Claude Code, install the plugin. Send each command as its own message: pasted together, Claude Code reads the second as part of the first.

```
/plugin marketplace add samfaina/agent-skills
```

```
/plugin install agent-skills@samfaina
```

In any other harness, install with [skills.sh](https://skills.sh/):

```
npx skills add samfaina/agent-skills#v0.14.0
```

Use one or the other in a given harness, not both, or every skill shows up twice. Install Matt Pocock's skills the same way in each harness your workers run in, and in each one you run `/grill-board` in. [Harnesses](harnesses#install) has the commands for each harness.

`/grill-board` and `/route-tickets` need nothing else: [grill-board](grill-board#running-it) and [route-tickets](route-tickets#running-it) say how to run them. The rest of this page is about shipping tickets.

## Set up a repo

Open a session in an Orca terminal, inside the repo, and run:

```
/setup-ship-tickets
```

It works in three steps.

1. **Preflight.** It checks that `gh` is logged in, that `orca` is on your `PATH` and serves its orchestration guide, that the session runs in an Orca terminal, that the repo has the label of the `ready-for-agent` triage role (`ready-for-agent`, unless `docs/agents/triage-labels.md` maps it to another), and that your copy of the skills is the latest release. It offers to create the label. Anything else that fails is reported with the fix, and setup carries on.
2. **Gather.** It fills in every field of [`shipping.md`](shipping-md) from what the repo already says: allowed merge methods, the auto-delete-branch setting, CI workflows and recent check runs, past branch names, the PR template or recent PR bodies. It asks you about the fields it can't settle, with its best guess as the first option. Two of them no repo setting covers: **Merge approval** (it proposes `ask`) and **Workers**, the harness each worker runs in (it proposes `claude`). If GitHub doesn't delete merged branches, and either **After merge** isn't set yet, as on a first setup, or it deletes the branch and **Merge approval** is `auto`, it asks whether to turn on "Automatically delete head branches", proposing **Yes**: the loop then has no branch to delete after each merge, a step Claude Code's auto mode may refuse. It changes the setting only if you pick **Yes**, and writes the deletion step into **After merge** if you pick **No** or the change fails. Once it knows which harness runs the implement worker, it checks that the worker will load the `tdd` and `code-review` from mattpocock/skills and not another skill with the same name. [Harnesses](harnesses#workers) explains the check. If you pick `auto` for Merge approval, it offers the [merge hook](shipping-md#the-merge-hook-for-claude-codes-auto-mode), which lets a coordinator in Claude Code's auto mode merge the repo's own PRs without asking, and asks you about a PR from a fork.
3. **Open the PR.** It writes `docs/agents/shipping.md`, plus the merge hook's files in `.claude/` and `.gitattributes`, in a separate worktree, so your checkout isn't touched, and shows them to you. It asks for your go-ahead: pick **Go ahead** and it opens a PR, or **Stop** and it removes the worktree and opens none.

**Merge that PR.** The loop always reads `shipping.md` from the remote default branch, so it runs the same from any worktree, and it won't start until the file is there. If the PR adds the merge hook, also pull it into your checkout: Claude Code reads `.claude/` from there.

Running `/setup-ship-tickets` again later updates the file: it keeps the values you have and fills in fields it lacks, such as ones added in newer versions of the skills. If nothing needs to change, it opens no PR and tells you `shipping.md` is up to date.

## Write tickets the loop can ship

Each ticket is one GitHub issue that a worker can finish without asking around:

- **Acceptance criteria.** The implement worker treats them as its definition of done, and the full test suite has to pass.
- **Links to specs or parent issues** when the ticket depends on them. The worker reads what the issue links.
- **Dependencies** as GitHub blocking links, or `Blocked by: #12, #15` lines in the body. A ticket ships only once all its blockers are closed.

Label the ones that are ready `ready-for-agent`, or the label `docs/agents/triage-labels.md` maps that role to, or pass issue numbers to the skill. After each run, the loop asks you about each follow-up its workers found, and recommends whether to open it as an issue, and with which label, fold it into an open one, or skip it. You pick. See [Follow-ups](how-it-works#follow-ups).

## Ship

```
/ship-tickets
```

With **Merge approval** set to `ask`, the default, the loop stops once the checks of each PR are green. It shows you the PR link, title and size, and asks you to **Merge**, **Request changes** (a fix worker takes your notes, then CI runs again) or **Stop**. Once you trust the loop on a repo, set `Merge approval: auto` in `shipping.md` and it merges as soon as the PR's checks are green.

A first word of `ask` or `auto` overrides the field for one run, and issue numbers pick the tickets:

```
/ship-tickets auto 41 42 47
```

The tickets ship in the order you list them, except that a ticket waits until its blockers close. A ticket already in flight, with a linked Orca worktree, an open PR that closes it or an assignee, is skipped when you give no issue numbers, and the coordinator asks first when you name it. At the end it reports each ticket as **merged** (with the PR link), **stopped** (where, why and what you need to do) or **not started** (the blockers holding it, in flight with what it found, or the failed provenance check).

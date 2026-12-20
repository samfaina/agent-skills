# agent-skills

Agent skills for deciding what to build and for shipping it as GitHub tickets, from Claude Code, OpenCode or another harness that loads `SKILL.md` skills.

- **Decide:** `/grill-board` questions you about an idea on a local page until it is decided.
- **Order:** `/route-tickets` lays out the order to take a project's open tickets in.
- **Ship:** `/ship-tickets` works through the issues in your repo one at a time: an agent builds each one test-first, another opens the PR, then the loop waits for CI and merges. The next ticket starts from the branch the last one merged into.

Each of the three works without the others.

**Documentation:** https://samfaina.github.io/agent-skills/

## Skills

| Skill | What it does |
| --- | --- |
| `/setup-ship-tickets` | Checks the repo is ready for the loop and opens a PR adding `docs/agents/shipping.md`, filled from the repo's settings and PR history. Run it once per repo. |
| `/ship-tickets [ask\|auto] [#n…]` | Ships the tickets one at a time: implement, open the PR, wait for CI, merge. With **Merge approval** `ask` it waits for your approval before each merge; with `auto` it merges as soon as the PR's checks are green. Either way it stops if a merge turns the base branch red. |
| `/route-tickets [--full] [direction]` | Lays out the route through the repo's open tickets, triaged or not: the order to take them in given the project's state right now, and what each step asks for. A ticket moves off the order it was opened in only for a reason it names, such as a bug in code the next ticket builds on, or a release that waits for the work it ships. It cuts the route into waves of tickets that can be launched in parallel. By default it shows only what to do next: the triages in order and the first wave; `--full` shows the whole route, the tickets left out and suggestions for the tracker. Read-only, and independent of the other skills. |
| `/grill-board [idea\|name]` | Grills you about an idea on the **board**, a local page: you answer each round of questions, discuss any of them in its thread, put it off, ask for a prototype or take it to a grilling of its own. Only you decide a question. Grillings are saved on your computer, outside the repo, so you can pause one and resume it by its name; with no arguments it lists the unfinished ones. At the end the session is ready for Matt Pocock's `/to-spec`. Independent of the other skills. [More](https://samfaina.github.io/agent-skills/grill-board). |

With no issue numbers, `/ship-tickets` takes every open issue labelled `ready-for-agent`, or with the label `docs/agents/triage-labels.md` maps that role to. After the final report, it asks about each follow-up its workers found, one question each, and recommends opening it only when it shows a failure someone can hit, you asked for it, or it is a flaky job. You pick: open it with a triage label, fold it into an open issue, or skip it. Without `ask` or `auto`, it uses the **Merge approval** field in `shipping.md`, which defaults to `ask`.

## Requirements

What you need depends on the skill. All of them need a harness that loads `SKILL.md` skills.

**`/grill-board`** needs neither Orca nor `gh`, only:

- [Node](https://nodejs.org/) 22 or later, for the page's server. It installs no packages.
- [mattpocock/skills](https://github.com/mattpocock/skills), for its `grilling` and `prototype` skills.

It is tested in Claude Code, and best effort in any other harness; see [Harnesses](https://samfaina.github.io/agent-skills/harnesses#waiting-for-a-send).

**`/route-tickets`** needs only read access to the tracker that `docs/agents/issue-tracker.md` names, or `gh` for a GitHub repo without that file.

**`/setup-ship-tickets`** and **`/ship-tickets`** need:

- A harness that loads `SKILL.md` skills, running inside an [Orca](https://github.com/stablyai/orca) terminal, Orca 1.4.282 or later. Claude Code is tested for every release, and OpenCode is best effort; see [Harnesses](https://samfaina.github.io/agent-skills/harnesses) for the rest. Your session is the **coordinator**, and every ticket gets its own Orca worktree and worker agents, each in the harness `shipping.md` names for its role.
- The [GitHub CLI](https://cli.github.com/) (`gh`), authenticated against the repo.
- [mattpocock/skills](https://github.com/mattpocock/skills), in each harness your workers run in. Workers build with its `tdd` skill and review with `code-review`.
- Tickets as GitHub issues. Dependencies are GitHub blocking links or `Blocked by: #n` lines in the issue body, as `/to-tickets` writes them.

## Install

In Claude Code, as a plugin. Send each command as its own message: pasted together, Claude Code reads the second as part of the first.

```
/plugin marketplace add samfaina/agent-skills
```

```
/plugin install agent-skills@samfaina
```

In OpenCode and other harnesses, with [skills.sh](https://skills.sh/):

```
npx skills add samfaina/agent-skills#v0.14.0
```

Use one or the other in a given harness: installing both gives every skill twice. [Harnesses](https://samfaina.github.io/agent-skills/harnesses#install) has the commands for each harness, Matt Pocock's skills included.

## Quick start

To decide on an idea, run `/grill-board <idea>` and answer on the page it opens. It needs no setup.

To ship tickets:

1. In the repo you want to ship from, run `/setup-ship-tickets`. It reports anything missing and opens a PR with `docs/agents/shipping.md`.
2. Merge that PR. The loop reads the file from the default branch.
3. Label the issues you want shipped `ready-for-agent` (or your repo's label for that role, from `docs/agents/triage-labels.md`), or pass their numbers.
4. Run `/ship-tickets`. With **Merge approval** `ask` you approve each merge yourself. Once you trust the loop, set it to `auto` in `shipping.md`, or run `/ship-tickets auto`.

When a ticket can't be finished, the loop stops and leaves its worktree and PR as they are, so you can see what happened. The [troubleshooting page](https://samfaina.github.io/agent-skills/troubleshooting) covers each stop.

## Upgrading to 0.3.0

- `/ship-tickets-reviewed` is gone. `/ship-tickets` is the only shipping skill, and the **Merge approval** field in `shipping.md` decides whether it asks before each merge.
- **Merge approval** defaults to `ask`. A `shipping.md` written before 0.3.0 doesn't have the field, so `/ship-tickets` now asks before each merge where it used to merge on green CI. Set `Merge approval: auto` to keep the old behavior, or run `/setup-ship-tickets` to fill in the new fields.
- The new **Workers** field picks the harness each worker runs in. Without it, every worker runs in Claude Code as before.

## Repository layout

| Path | Contents |
| --- | --- |
| `skills/` | One folder per skill, each with its `SKILL.md` and an `agents/openai.yaml` for Codex CLI. |
| `skills/ship-tickets/ship-tickets-loop.md` | The loop `ship-tickets` runs, with the specs sent to each worker. |
| `skills/ship-tickets/skill-provenance.md` | The check that workers will load Matt Pocock's `tdd` and `code-review`. |
| `skills/route-tickets/SKILL.md` | The steps `route-tickets` follows, and the rules that move a ticket. |
| `skills/grill-board/` | The steps `grill-board` follows, in `SKILL.md`; what the subagent that builds a prototype follows, in `prototypes.md`; the commands the agent uses, in `board.mjs`; the server that keeps a grilling and its rules, in `server.mjs` and `record.mjs`; the page, in `page/`, and its texts, in `texts/`. |
| `skills/setup-ship-tickets/shipping-template.md` | The format of `docs/agents/shipping.md`. |
| `skills/setup-ship-tickets/merge-hook.sh` | The Claude Code hook setup adds to a repo with Merge approval `auto`: it approves the plain merge of the repo's own PRs, and asks about an External PR. |
| `docs/` | The documentation site, published with GitHub Pages. |
| `TESTING.md` | The checklist to run before each release. |
| `testing/` | The sandbox repo the checklist ships tickets in: its files, its tickets, and `sandbox.sh`, which creates and resets it. `route-sandbox/`, `route-tickets/` and `route-sandbox.sh` are the same for the second sandbox, where the checklist runs `route-tickets` against a fixed ticket set and its expected properties. `grill-board/` holds the properties of the grilling the checklist runs by hand, and `grill-board-test.mjs` tests the board offline, in a headless browser if there is one (`browser.mjs`). `lib.sh` holds the steps both sandbox scripts share, and the helpers of the other scripts. `run.sh` runs a case of the checklist unattended, `verify.sh` checks its result, and `merge-hook-test.sh` tests the merge hook with a fake `gh`. |

Every skill is user-invoked. Codex CLI ignores `disable-model-invocation: true` in `SKILL.md` and reads `allow_implicit_invocation: false` in `agents/openai.yaml` instead, so change the two together.

## Local development

In Claude Code, add your checkout as a marketplace instead of the GitHub repo:

```
/plugin marketplace add <path-to-checkout>
```

```
/plugin install agent-skills@samfaina
```

In other harnesses, install from the checkout with `npx skills add <path-to-checkout>`.

GitHub Pages publishes the documentation site in `docs/` on every push to `main`.

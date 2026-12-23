---
title: Harnesses
nav_order: 7
---

# Harnesses
{: .no_toc }

A **harness** is the agent program that loads the skills and runs a session, such as Claude Code or OpenCode. The skills are plain `SKILL.md` folders and Orca starts the workers, so the loop is the same in every harness. What changes is how you install the skills, how the coordinator asks you a question and waits on CI, which shell it runs commands in, and how `grill-board` waits for your answers.

The coordinator and the workers don't have to share a harness. Your session can run in OpenCode while the workers run in Claude Code, or the other way round.

1. TOC
{:toc}

## Supported harnesses

| Harness | Version checked | Status |
| --- | --- | --- |
| [Claude Code](https://github.com/anthropics/claude-code) | 2.1.357 | Supported |
| [OpenCode](https://opencode.ai/) 2 | 2.4.3 | Best effort |
| OpenCode 1, Codex CLI, Gemini CLI and others | | Untested |

The skills were tested on Windows 11: in Claude Code with Orca 1.4.320 on 23 December 2026, and in OpenCode with Orca 1.4.284 on 1 December 2026. Each release runs the full loop in Claude Code with the checklist in [`TESTING.md`](https://github.com/samfaina/agent-skills/blob/main/TESTING.md); the last run is in [#276](https://github.com/samfaina/agent-skills/issues/276).

The skills are developed and used in Claude Code. OpenCode 2 is best effort: the skills keep its install, its skill syntax and its provenance check, and the release test runs its cases when an OpenCode model that can do the work is at hand, but a release doesn't wait for them to pass. A bug the skills have in OpenCode still gets fixed when someone reports it.

`grill-board` is tested in Claude Code only: each release runs a short grilling there by hand. In every other harness, OpenCode included, it is best effort, with no case in the release test. It doesn't use Orca, so any harness that loads `SKILL.md` skills and can run Node should do. [Waiting for a send](#waiting-for-a-send) says what changes.

For the loop, any other harness should work if it loads `SKILL.md` skills and Orca supports it as an agent. `orca orchestration worker-start --help` lists the agent ids Orca knows.

OpenCode 2 is the one Orca calls `opencode2`. Orca's `opencode` is OpenCode 1, which these skills no longer check: its provenance check falls back to the one for other harnesses.

These docs write the skills as `/ship-tickets` and `/setup-ship-tickets`, as Claude Code runs them. In OpenCode 2, skills aren't slash commands: mention one in your message, as in `@ship-tickets auto 43 41`. Other harnesses may use a different syntax.

## Install

Install the skills in each harness you run a coordinator in, and Matt Pocock's skills in each harness you run workers or `/grill-board` in. Within one harness, use one installer or the other: installing both gives every skill twice.

| Harness | These skills | [mattpocock/skills](https://github.com/mattpocock/skills) |
| --- | --- | --- |
| Claude Code | The plugin | The plugin |
| OpenCode | `npx skills add samfaina/agent-skills#v0.14.0 --agent opencode` | `npx skills add mattpocock/skills --agent opencode` |
| Others | `npx skills add samfaina/agent-skills#v0.14.0` | `npx skills add mattpocock/skills` |

The Claude Code plugins. Send each command as its own message: pasted together, Claude Code reads the second as part of the first.

```
/plugin marketplace add samfaina/agent-skills
```

```
/plugin install agent-skills@samfaina
```

```
/plugin marketplace add mattpocock/skills
```

```
/plugin install mattpocock-skills@mattpocock
```

`mattpocock-skills@claude-plugins-official`, from Anthropic's official marketplace, works too. A Claude Code worker needs Matt's skills as a plugin: it calls them as `mattpocock-skills:tdd` and `mattpocock-skills:code-review`, because Claude Code has a built-in `code-review`.

`npx skills add samfaina/agent-skills#v0.14.0` works in Claude Code too, in place of the plugin. Matt's skills don't have that choice there: the provenance check expects the plugin.

OpenCode doesn't read Claude Code plugin skills, so if you use both harnesses, install through `npx skills add` for OpenCode as well. `--agent opencode` keeps that install out of Claude Code. `npx skills add` installs into the current repo; add `-g` to install for every repo.

Both installers get the latest release, never `main`: work merged since that release hasn't been through a release test yet. The plugin's marketplace serves it from the release's tag, and the `npx skills add` commands above name that tag after the `#`. To update, run `claude plugin update agent-skills@samfaina` in Claude Code. `npx skills update` keeps a copy at the tag it was installed from, so for `npx skills add`, run the install command again with the new release's tag, from this page.

## Asking you a question

Setup asks about the fields it can't settle, whether to create a missing `ready-for-agent` label (or the label `docs/agents/triage-labels.md` maps that role to), to turn on GitHub's branch deletion, to add or update the merge hook or remove the old merge rule, and for your go-ahead before it commits. With Merge approval `ask`, the loop asks before each merge, and after the final report it asks about each follow-up on its own, recommending to open it with a label, fold it into an open issue, or skip it. Workers' questions that the coordinator can't answer from the ticket and the repo reach you the same way.

| Harness | How setup and the coordinator ask |
| --- | --- |
| Claude Code | The `AskUserQuestion` tool, with the options to pick from. |
| OpenCode | The `question` tool. |
| Others | Plain text in the session. Reply in the chat. |

The loop asks with the question tool also in a run without a terminal, such as `claude -p`, and takes what the tool returns as your answer. In a harness with no question tool, or when the tool comes back without an answer, four of its questions take a set answer instead: on an older version or a red base branch, the loop stops before the first ticket; a named ticket already in flight is skipped; and the follow-ups are only listed, each with the recommended option and its reason, none opened or folded.

## Waiting on CI and workers

Once the PR is open, the coordinator waits for GitHub to list the checks and then runs `gh pr checks --watch` until they finish, which can take many minutes. From the first worker on, it waits on each worker's messages (`orca orchestration check --wait` with an explicit `--timeout-ms`) the same way, and on a timeout waits again rather than end its turn as Orca's receipt says, since under `claude -p` or `opencode run` ending the turn ends the process. How it waits depends on the harness:

| Harness | How the coordinator waits |
| --- | --- |
| Claude Code | Runs the wait in the background and gets notified when it exits. |
| OpenCode | Runs the wait in the background with the shell tool's `background` option, or in the foreground, where OpenCode moves it to the background once it runs past its timeout. Either way, OpenCode tells the coordinator when it exits. |
| Codex CLI | Untested. Expected to poll the command until it exits. |
| Gemini CLI | Untested. Expected to run the wait in the background, once its settings inject the result when a background command exits (below). |

For Gemini CLI, set this in `~/.gemini/settings.json`, or in `.gemini/settings.json` in the repo:

```json
{
  "tools": {
    "shell": {
      "backgroundCompletionBehavior": "inject"
    }
  }
}
```

## Waiting for a send

On the [board](grill-board), you answer on a page and then **send**, and the agent has to notice. It waits with a command that ends when there is a send:

| Harness | How the agent waits for a send | Status |
| --- | --- | --- |
| Claude Code | Runs the command in the background and ends its turn. Your send wakes the session, with nothing typed in the terminal. Meanwhile you can use the session for something else. | Tested |
| OpenCode, Codex CLI, Gemini CLI and others | Runs the command in the foreground, for as long as the harness lets a command run, and again each time it ends without a send. The session stays busy meanwhile. | Best effort |

A harness in the second row can end its turn instead of running the command again. Two minutes after its last command, the board says that no agent is connected and stops you from sending. What you prepared stays there: to go on, type the command the board gives you.

When you close the session, the board notices at once in Claude Code. In the others it does too if closing it ends the command that waits. Otherwise, it takes those two minutes, or ten if the agent was working on a send. A [prototype](grill-board#prototypes) can take longer than that to build: in Claude Code the board knows that the session is still there, and in the others the subagent that builds it has to say how it goes every few minutes.

## Shell

The loop runs in bash and in PowerShell 7 (`pwsh`), and passes a worker its spec the same way in both. The coordinator writes each worker's spec to a file with its file-editing tool and passes it with `--spec-file`, so no shell quotes the spec's text.

- **OpenCode on Windows** runs commands in `pwsh` unless the `SHELL` environment variable is set. Set `SHELL` to a bash path, such as Git Bash's, to use bash instead.
- **`orca` on Windows** must resolve to `orca.exe`. `orca.cmd` runs its arguments through `cmd.exe`, which cuts a multi-line argument at its first newline. The coordinator calls the `orca.exe` beside it when `orca` resolves to `orca.cmd`.

## Keeping the skills user-invoked

Every skill here is meant to run only when you ask for it by name: `/ship-tickets` merges PRs, and `/grill-board` opens a page on your computer. Each harness has its own way to say so, and each skill also opens with a line telling the model to stop if you didn't invoke it.

- **Claude Code** and **OpenCode 2** read `disable-model-invocation: true` in `SKILL.md`. OpenCode leaves the skill out of the list it shows the model, and still loads it when you mention it.
- **Codex CLI** reads `allow_implicit_invocation: false` in the skill's `agents/openai.yaml`.

In OpenCode 2, don't deny the skills in `opencode.json` (`"permission": {"skill": {"ship-tickets": "deny"}}`), as OpenCode 1 needed. OpenCode 2 doesn't need it, and the `skill` tool refuses to load a denied skill.

## Workers

The **Workers** field in [`shipping.md`](shipping-md) names the Orca agent id each worker starts in. Use one id for every worker role, or one per role:

```markdown
- **Workers:** `claude` (all roles)
- **Workers:** implement `claude`, PR `opencode2`, fix `claude`
```

A role the field leaves out gets `claude`, and a file without the field runs every worker in Claude Code. `/setup-ship-tickets` asks for it and proposes `claude`.

### The skill provenance check

The implement worker builds with Matt Pocock's `tdd` and reviews with his `code-review`. Another skill with the same name would break the loop without anyone noticing: Claude Code has a built-in `code-review`, and when two of the folders OpenCode searches hold a `tdd`, it loads the one later in its search order and says nothing. So `/setup-ship-tickets`, and `/ship-tickets` before its first ticket, check where the implement worker's harness will load both skills from:

| Harness | Passes when |
| --- | --- |
| Claude Code | `claude plugin list` shows `mattpocock-skills` enabled, from Matt's own marketplace (`mattpocock/skills`), or from one whose `mattpocock-skills` entry points at `github.com/mattpocock/skills`, as Anthropic's official marketplace does. |
| OpenCode 2 | `opencode api skill.list`, for the repo, lists `tdd` and `code-review`, the copies OpenCode loads. Each one's folder has an install record (`skills-lock.json` in the repo, or `~/.agents/.skill-lock.json`) gives `mattpocock/skills` as the source. |
| Others, or no install record | Can't pass. The coordinator checks the skills' content instead, shows you their paths and asks you to confirm before it goes on. |

Each implement worker then reports the folders it loaded the two skills from, and the coordinator stops the loop if they aren't the folders the check found.

### When the check fails

The report names the skill and the path the worker would load it from.

- **Claude Code, plugin missing or from another source:** install `mattpocock-skills` from Matt's marketplace or Anthropic's official one, as in [Install](#install).
- **OpenCode, skill missing:** OpenCode doesn't see Claude Code plugins. Run `npx skills add mattpocock/skills --agent opencode`.
- **OpenCode, the copy it loads isn't Matt's:** another folder later in OpenCode's search order, such as `~/.config/opencode/skills/tdd`, holds a skill with the same name. Remove it or rename its folder.
- **A copy with no install record,** such as a `git clone`: the check asks you to confirm the paths. Decline if they aren't Matt's skills, and install them as above.
- **A worker loaded a different copy than the check found:** the loop stops at that ticket and reports both paths. A plugin update during the run moves the Claude Code skills to a new versioned folder, which stops the loop the same way. If both paths are Matt's, run `/ship-tickets` again.

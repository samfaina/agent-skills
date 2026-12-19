---
title: How the loop works
nav_order: 3
---

# How the loop works
{: .no_toc }

`/ship-tickets` runs the loop written for the agent in [`skills/ship-tickets/ship-tickets-loop.md`](https://github.com/samfaina/agent-skills/blob/main/skills/ship-tickets/ship-tickets-loop.md). This page explains it for people. When the two disagree, the loop file is what runs.

1. TOC
{:toc}

```mermaid
flowchart TD
    %% #46; is a dot. Mermaid reads a bare "1. " as a Markdown list and shows "Unsupported markdown: list".
    start([Start]) --> pick[1#46; Pick the next ready ticket]
    pick -->|none left, or Ship anyway on a ticket with a linked Orca worktree| report[Final report]
    report --> followups([Ask about each follow-up])
    pick --> wt[2#46; Create the ticket's worktree]
    wt --> impl[3#46; Implement worker, and gather its follow-ups]
    impl --> pr[4#46; PR worker]
    pr --> ci{5#46; CI}
    ci -->|green, or CI: none| merge[6#46; Merge]
    ci -->|red, up to 2 times| fix[Fix worker]
    fix -->|and gather its follow-ups| ci
    merge -->|ask: request changes| fix
    merge -->|ask: stop| report
    merge --> clean[7#46; Clean up]
    clean --> base{8#46; Base CI}
    base -->|green, flaky, known failures only, no run, or Base CI: none| pick
    base -->|red on a new failure that fails again| report
```

## Before the first ticket

The coordinator:

- finds `orca` on your `PATH` and loads Orca's orchestration guide, the source of truth for every worker command;
- reads `docs/agents/shipping.md` from the remote default branch and stops if it isn't there, and beside it `docs/agents/triage-labels.md`, for your repo's label for each triage role, such as `ready-for-agent`;
- turns your arguments, in your order, or every open issue with your `ready-for-agent` label, lowest number first, into the **ticket set**;
- settles the **merge approval**: `ask` or `auto` from your arguments, otherwise the **Merge approval** field in `shipping.md`, otherwise `ask`;
- reads from the **Workers** field which harness each worker role starts in;
- finds which version of the loop runs, and if a newer release exists, shows both versions and the update command and asks whether to go on or stop to update, even with Merge approval `auto` (see [An older version of the loop runs](troubleshooting#an-older-version-of-the-loop-runs)). If it can't read the version, it goes on;
- checks that the implement worker's harness will load the `tdd` and `code-review` from mattpocock/skills, and stops if it would load another skill with the same name (see [the provenance check](harnesses#the-skill-provenance-check));
- checks the base branch's **Base CI**, the CI runs that pushes to it start, waiting for them if they are still running. Green, or no runs, it goes on. Red, it first reruns the failed jobs once: if they all pass, they are **flaky jobs**, and it goes on without asking. Otherwise it shows the jobs that failed again, a cancelled job among them when the run has no job that failed, and asks whether to go on or stop, even with Merge approval `auto`, since every ticket would build on a red base (see [The base branch is red before the first ticket](troubleshooting#the-base-branch-is-red-before-the-first-ticket)). With `Base CI: none`, it skips the check;
- then opens one Orca run for the whole session, which every worker belongs to.

## 1. Pick

A ticket is **ready** when it is open, none of its blockers is open, and it isn't already **in flight**. A blocker is open when GitHub reports an open blocking issue, or when an issue in a `Blocked by:` line of the ticket's body is open. The coordinator takes the first ready ticket in the order you gave the issue numbers, or the lowest-numbered ready ticket when you gave none. A ticket with an open blocker waits until its blockers close, then takes its place in your order again: with `6 2 3 1` and #6 blocked by #1, the run ships #2, #3, #1, #6.

A ticket is in flight when work on it has started outside the run, so a second worktree would duplicate it or collide with it:

- an Orca worktree of the repo is linked to the issue, on any host Orca lists. If Orca leaves a host out of its list, the coordinator says that host went unchecked;
- an open PR closes it. A merged or closed PR doesn't count;
- someone is assigned to it.

The coordinator checks this each time it would take the ticket, since work can start during the run. When you gave no issue numbers, it skips an in-flight ticket for the rest of the run and takes the next ready one. When you named the ticket, you may be resuming it on purpose, so it asks first, even with Merge approval `auto`: **Skip** or **Ship anyway**. When no one can answer, because the harness has no question tool or the question came back without an answer, it skips it. **Ship anyway** on a ticket with a linked Orca worktree creates no second worktree: the loop stops there, and you finish the ticket in that worktree. With only an open PR or an assignee, the ticket ships as usual. See [A ticket was skipped as in flight](troubleshooting#a-ticket-was-skipped-as-in-flight).

If tickets are left but none is ready, the loop stops and tells you what holds each one: the open blockers, or that it is in flight, with the worktree's path and branch, the PR's link or the assignee.

## 2. Worktree

The coordinator fetches and creates an Orca worktree for the issue, branched from the base branch on the remote. The branch name follows the naming rule in `shipping.md`, with the part taken from the issue title capped at 40 characters and cut at a whole word, whatever `shipping.md` says: a longer worktree path can pass Windows' path limit for tools such as MSVC's `link.exe` once a build tree is added.

Because tickets ship one at a time, each worktree starts from a base that already has the previous ticket merged.

## 3. Implement

A fresh agent gets the implement spec, in the harness **Workers** names for the implement role. It reads the issue and anything it links, builds test-first with the `tdd` skill, runs the full test suite, and commits. Then it reviews its own diff against the issue with `code-review`, fixes what that finds, and commits the fixes on top. It doesn't push. Its report names the folder it loaded each of the two skills from. If it can't load one of them, it fails and names the missing skill.

If the worker has a question, it asks the coordinator. The coordinator answers from the ticket and the repo when it can, and otherwise asks you and passes your answer on. The coordinator handles the PR and fix workers' questions the same way.

The implement and fix workers change files with their file-editing tool, never with shell scripts, heredocs or redirections: no one is at a worker's terminal, so a permission prompt that such a command raises waits and then refuses. If any worker still stops at a prompt and escalates that it needs input, the coordinator tells it to redo a file change with its file-editing tool rather than retry the command, and keeps waiting. That doesn't stop the loop or count as a fix round.

The coordinator accepts the work only when the branch has new commits, the working tree is clean, and both skills came from the folders the check before the first ticket found.

## 4. PR

A second fresh agent, in the same worktree, pushes the branch and opens the PR with the title and body format from `shipping.md`, working from the commits, the diff and the issue. The body ends with `Closes #<n>`.

The coordinator checks the PR is on the ticket's branch and that `Closes #<n>` is in its body.

## 5. CI

The coordinator waits until GitHub lists checks for the PR, which can take a few minutes after a push, and then until they finish. If no check starts within 10 minutes, the loop stops.

How it waits depends on its harness. Where the harness notifies it when a background command exits, as Claude Code does, it waits in the background. Otherwise it waits in the foreground and starts the wait again when it times out. [Harnesses](harnesses#waiting-on-ci-and-workers) covers each one.

- **Green:** go to the merge.
- **Red:** a fix worker reads the failing logs, reproduces the failure locally, fixes it and pushes, then CI runs again. A ticket gets at most two fix workers for CI. The third red run stops the loop.

With `CI: none` in `shipping.md`, this step is skipped.

## 6. Merge

The coordinator merges with the merge method from `shipping.md`. The merge approval it settled before the first ticket decides whether you approve first:

| Merge approval | What happens |
| --- | --- |
| `ask` (default) | Shows you the PR link, title and size, and asks: **Merge**, **Request changes** or **Stop**. Requested changes go to a fix worker, then back through CI and this question. Review rounds have no limit. |
| `auto` | Merges right away. If the harness refuses the merge, as Claude Code's auto mode does without the [merge hook](shipping-md#the-merge-hook-for-claude-codes-auto-mode), it asks you as with `ask`. |

The coordinator asks with its harness's question tool where it has one, and in plain text otherwise, except four questions of the loop, which take a set answer when no one can answer. [Harnesses](harnesses#asking-you-a-question) shows what to expect in each.

After the merge, the coordinator checks the issue closed, and closes it with a comment pointing at the PR if it didn't.

## 7. Clean up

The coordinator runs the after-merge step from `shipping.md` (deleting the remote branch, for example), removes the worktree, and checks that no worker from the run is left behind. Then it waits for Base CI.

Each of these commands runs on its own, so the harness's permission check sees exactly what runs. If the harness refuses the after-merge step or the worktree removal, as Claude Code's auto mode can, the coordinator leaves it undone and carries on: the ticket is still shipped, and the final report gives you the command to run. Before it deletes the remote branch, the coordinator checks that the branch still exists with `git ls-remote origin refs/heads/<branch>`. If GitHub already deleted it, or deletes it between the check and the deletion, the step counts as done, and the final report says once for the run that `shipping.md` deletes a branch GitHub already deletes, and that running `/setup-ship-tickets` again sets **After merge** to "nothing". Any other error from the after-merge step goes in the final report with its output. To drop the step altogether, turn on GitHub's "Automatically delete head branches" setting. `/setup-ship-tickets` offers to on a first setup, and on a later one with Merge approval `auto`.

## 8. Base CI

A repo can run a wider set of jobs on a push to the base branch than on its PRs, such as a full OS matrix only on `main`. Then a PR whose checks are green can still turn the base branch red. So after the merge the coordinator waits for the push runs of the merge commit, with no time cap, the same way it waits on a PR's checks.

- **Green:** it picks the next ticket.
- **Red on a new failure:** it first reruns the failed jobs of each red run once (`gh run rerun <run-id> --failed`), whatever the merge approval, and waits for the new attempts. Only the latest attempt counts.
- **Flaky:** every failed job passed on the rerun. Each one is a **flaky job**: it failed and then passed on the same commit, so its failure doesn't show that the merge broke it. The loop picks the next ticket, the final report marks the merge's Base CI **flaky**, and each flaky job is offered as a follow-up after the report. See [A Base CI job was flaky](troubleshooting#a-base-ci-job-was-flaky).
- **Red again:** a new failed job failed again on the rerun, or its run couldn't be rerun. It stops the loop and reports the failed jobs, with each attempt's result and link, and the job's result in the run of the merge's parent commit. The PR stays merged and the ticket closed, and it posts no comment, reverts nothing and reopens nothing: you decide whether to fix the base branch or revert the merge. See [The loop stopped after a merge turned the base branch red](troubleshooting#the-loop-stopped-after-a-merge-turned-the-base-branch-red).
- **No run within 2 minutes:** it picks the next ticket, and the final report says so. The push may be filtered by `paths` or `paths-ignore`, or the repo runs no CI on push.

The coordinator reports facts, never causes: it doesn't judge whether a failure has to do with what the merge changed, and it doesn't guess why a job failed.

If you chose to go on with a red base before the first ticket, the jobs that were failing then are **known failures**: they don't stop the loop while they keep failing, and known failures alone are never rerun. The final report names them. One that passes once stops being known, so if it fails again later, the loop stops. A ticket that breaks a known failure in a new way can't be told apart from it.

With `Base CI: none` in `shipping.md`, this step is skipped. It doesn't depend on **CI**: with `CI: none`, the loop still waits here.

## Follow-ups

Workers often find work outside their ticket that was already wrong on the base branch, such as a bug they saw in passing. The implement and fix workers list it in their reports as **follow-ups**, naming the files involved, and a fix worker asked for something outside the ticket, by CI or by your requested changes, reports it as a follow-up instead of doing it. The coordinator finds one kind of follow-up itself: a flaky job in Base CI. It recommends opening it as `ready-for-agent`, unless an open issue may already cover it, and opened that way, its brief asks an agent to reproduce the failure, name its cause and make the job deterministic. A review finding about code the ticket's own diff introduced isn't a follow-up: the worker fixes it in the ticket. Trouble with the loop itself isn't a follow-up either: it goes in the final report.

Before it releases the implement worker, the coordinator compares each follow-up's files with the files the branch changed. A follow-up that names a changed file, or no file, goes back to the worker, which fixes it in the ticket or says why it was already wrong on the base branch. The coordinator keeps only the ones the worker showed were already there, and the final report says what happened to each follow-up it sent back. If the worker fails or is gone instead of answering, the loop stops. The fix worker's follow-ups skip this check, since the out-of-scope work you or CI ask for often names a file the branch changed.

The coordinator gathers each follow-up as it keeps it, during the run: when it releases the implement worker, and when it accepts a fix worker. It doesn't tell you about it then: you see what it found in the follow-up's question. For each one, it finds the open issues it may duplicate, and the issues in the same code: those whose body names a file the follow-up names, open or closed in the last 14 days, and the ticket it came from when its branch changed that file. When the same code has two or more issues, it says so, since one issue about that code's contract may serve better than another symptom. If the ticket has a parent issue, it also finds the parent's open sub-issues about the same part of the product, even when they name no file.

Then it reads the code the follow-up names on the base branch, as it stands then, without running anything, and suggests a **triage role** for it: `ready-for-agent` when the problem is still there, the fix is clear without a design or product decision, the scope is contained, and nothing duplicates it or chains with it; `ready-for-human` when an agent can't do it, such as work that needs credentials, an external dashboard or manual testing; and `needs-triage` for everything else, including any doubt. It offers only these three roles, and only those whose label your repo has, read from `docs/agents/triage-labels.md` (the role names without the file).

Last, it decides which option to recommend, so that accepting each recommendation doesn't fill your tracker. The first of these that applies wins, and the question gives its reason in one line:

1. **Skip**, when the problem no longer shows on the base branch, such as when another ticket of the run made it go away.
2. **Skip**, when the follow-up isn't worth an issue. It is worth one when what the worker saw shows a failure someone can hit: a wrong result, a crash, lost data, a security hole, an instruction in the docs that doesn't work, or a job that fails. A cleanup, a rename, a refactor, a missing test with no failure behind it or an optional improvement isn't. Work you asked for in the notes of a **Request changes**, and a flaky job, always are.
3. **Fold**, when an open issue is already about the same work, the same code or, under the same parent, the same part of the product, and isn't in flight. A comment on an issue in flight would be lost: its worker has already read it.
4. **Open** it with the suggested role's label otherwise.

When the ticket a follow-up came from was itself opened from a follow-up, the question says so, and the rule is stricter: only a failure worse than cosmetic is worth an issue, so neither output that only looks off nor a wrong instruction in the docs is. Work you asked for and flaky jobs still always are. The coordinator knows by the line it ends those issues with, `Found while shipping #<n>` or `Found in Base CI on <base>`. A follow-up merged from several tickets gets the stricter rule only when all of them came from follow-ups.

Once the loop has finished or stopped, also when your answer stopped it, such as **Stop** at the merge question, the next thing it writes is the final report: the follow-ups are already gathered, so no search runs in between. After the report, without writing anything, it merges the follow-ups from different tickets that are the same, with no new search, reads each one's code again on the base branch as the run's merges left it, checks which of the matching issues are still open, and decides again what to recommend. Then it asks about the follow-ups, so the report is the last thing it writes before the first question. With no follow-ups, the report is its last message. It asks about each follow-up in a question of its own, which shows the follow-up, where the worker saw it, the ticket it came from, its possible duplicates and same-code issues, the suggested role, and the recommended option and why. You pick: open it with the suggested role's label, open it with another role's label, fold it into one of those open issues, or skip it. The recommended option comes first, and the others stay on offer. Your answer is the triage. It opens and folds nothing until you have answered every question, even with Merge approval `auto`, and when no one can answer, it only lists them, each with the recommended option and its reason. Each issue it opens says what the worker saw and where, ends with `Found while shipping #<n> (PR #<pr>)`, and gets the label you chose. An issue opened as `needs-triage` leaves the fix and its scope to your triage. One opened as `ready-for-agent` also gets an **Agent Brief**, as Matt Pocock's `triage` skill writes one: the desired behavior, acceptance criteria and what's out of scope, so the loop can ship it next. One opened as `ready-for-human` gets the brief too, and why an agent can't do it. A follow-up you fold becomes one comment on that issue, written as a `needs-triage` issue is, and its body and labels stay as they were. Its last message gives you the link of each issue and comment, and lists each follow-up you skipped in one line, with what was seen and where, so skipping one loses nothing.

## Workers and specs

Each worker starts in the harness that the **Workers** field in `shipping.md` names for its role: implement, PR or fix. One harness can run every role, or each role can have its own. A file without the field runs them all in Claude Code. See [Workers](harnesses#workers).

Every worker gets a written spec with the same five parts: **Target**, **Change**, **Constraints**, **Ownership** and **Observable acceptance**. The last one is the check the coordinator runs before accepting the work. A worker reporting success isn't enough on its own.

The coordinator renames each worker's Orca tab after its task, such as `#46 implement`, `#46 PR` or `#46 fix`, in place of Orca's `worker-<task id>`.

Workers in the same worktree don't share context. Each one starts empty, reads the issue, the repo and its spec, and settles with a single result.

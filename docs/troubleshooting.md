---
title: Troubleshooting
nav_order: 8
---

# Troubleshooting
{: .no_toc }

When the loop can't finish a ticket, it stops and leaves that ticket's worktree and PR exactly as they are, so you can see what happened. The final report says which step stopped and why. For a board that says no agent is connected, see [grill-board](grill-board#when-no-agent-is-connected).

1. TOC
{:toc}

## The harness doesn't find `/ship-tickets`

The skills aren't installed for the harness you're running. Claude Code loads them from the plugin, and every other harness from `npx skills add samfaina/agent-skills#v0.15.0`. OpenCode doesn't read Claude Code plugins, so a plugin install alone leaves it without the skills. See [Install](harnesses#install).

## Every skill shows up twice

The skills are installed twice in the same harness, usually once through the plugin and once through `npx skills add`. Remove one of them: `/plugin uninstall agent-skills@samfaina` in Claude Code, or `npx skills remove` for the skills.sh copy.

## An older version of the loop runs

The harness loads the copy of the skills you installed, and that copy keeps its version until you update it, so two repos can run different versions of the same `/ship-tickets`. Before the first ticket, the coordinator compares its version with the latest release. When it is older, it shows both versions and the update command, such as `claude plugin update agent-skills@samfaina --scope user`, and asks whether to go on or stop. Pick **Stop**, run the command, start a new session, and run the skill again. When no one can answer, because the harness has no question tool or the question came back without an answer, the loop stops there. A run without a terminal, such as `claude -p`, still asks when its harness offers the question tool.

The final report names the version that ran, and `/setup-ship-tickets` reports an older version as a preflight failure. A copy from `npx skills add` has no `plugin.json` to read, so the coordinator says the version is unknown and goes on. To update that copy, run the install command from [Install](harnesses#install) again: it names the latest release's tag.

## "docs/agents/shipping.md is missing"

The default branch on the remote doesn't have the file. Run `/setup-ship-tickets` and merge the PR it opens. A copy on your local branch doesn't count: the loop reads the remote default branch.

## "No ticket is ready"

Every ticket left in the set has an open blocker or is in flight. The report names the blockers holding each ticket, and the signal of each one in flight. Ship or close the blockers, or include them in the set. For a ticket in flight, see the next section.

## A ticket was skipped as in flight

Work on the ticket had already started outside the run, and the final report lists it as not started, in flight, with what the coordinator found:

- **a worktree's path and branch:** an Orca worktree is linked to the issue. Finish the ticket there, or remove the worktree with `orca worktree rm` if no one is working on it;
- **a PR's link:** an open PR closes the issue. Merge or close that PR, or take its `Closes #<n>` out of its body;
- **a login:** someone is assigned to the issue. Ask them, or unassign them if they aren't working on it.

Then run the skill again for that ticket. When you name the ticket, the coordinator asks whether to skip it or ship it anyway. **Ship anyway** stops at a ticket with a linked worktree rather than create a second one, so finish that ticket in its worktree.

## Workers would load a different `tdd` or `code-review`

The provenance check, which `/setup-ship-tickets` runs and `/ship-tickets` runs again before the first ticket, found that the implement worker's harness would load a `tdd` or `code-review` that isn't from [mattpocock/skills](https://github.com/mattpocock/skills). The report names the skill and its path. If an implement worker later loads a different copy than the check found, the loop stops at that ticket and reports both paths.

[When the check fails](harnesses#when-the-check-fails) gives the fix for each case, and [the provenance check](harnesses#the-skill-provenance-check) explains what it looks at in each harness.

## A worker is missing `tdd` or `code-review`

The implement worker couldn't load one of Matt's skills and settled as failed, naming it. Install mattpocock/skills in the harness that **Workers** names for the implement role, as [Install](harnesses#install) shows for each harness, then run the skill again.

## A worker failed

A worker settled as failed, or its result didn't pass the coordinator's check (no commits, a dirty working tree, a PR without `Closes #<n>`, or a PR that is already merged or closed because an earlier branch had the same name). The PR and fix workers never force-push, so a push the remote rejects fails the worker, as does a branch that already has an open PR, such as one you picked **Ship anyway** for. The worker's summary names the branch and quotes the error.

1. Open the worktree in Orca and read the worker's terminal.
2. Finish the ticket by hand, or fix what blocked the worker (an unclear ticket, a broken test setup) and remove the worktree with `orca worktree rm`.
3. Run the skill again for the tickets that are left.

## CI is still red after two fixes

Two fix workers couldn't get CI green. The PR stays open with the last attempt. Read the failing run (`gh pr checks <pr>`, then `gh run view <run-id> --log-failed`), fix it on the branch, and merge by hand or close the PR.

## CI never starts

No check started within 10 minutes of a push to the PR. If no checks run on PRs in this repo, set `CI: none` in `shipping.md` (see the [reference](shipping-md#why-ci-none-exists)). Otherwise, check that your workflows trigger on `pull_request` for the base branch.

## The base branch is red before the first ticket

The Base CI runs on the base branch's last commit failed before the loop started, so every ticket would build on a red base, and its failures would be hard to tell from new ones. The coordinator shows the failed jobs and the run links and asks whether to go on or stop, even with Merge approval `auto`. When no one can answer, because the harness has no question tool or the question came back without an answer, it stops there.

Before it asks, the coordinator reruns the failed jobs once. If they all pass, they are flaky jobs: it goes on without asking, and offers each one as a follow-up after the final report (see [A Base CI job was flaky](#a-base-ci-job-was-flaky)). The question shows only the jobs that failed again.

Pick **Stop** to fix the base branch first, then run the skill again. Pick **Go on** to ship anyway: the failed jobs become known failures, which don't stop the loop after a merge while they keep failing. A ticket that breaks one of those jobs in a new way goes unnoticed, and the final report says so.

## The loop stopped after a merge turned the base branch red

The PR's checks were green, but the push runs of its merge commit failed on a job that wasn't already failing, as when the repo runs a wider set of jobs on the base branch than on PRs, and it failed again when the coordinator reran it. The PR stays merged and the ticket closed. The final report gives, for each failed job, the commit, each attempt's result and link, and the job's result in the run of the merge's parent commit: passed, failed, didn't finish or no run. A job that **didn't finish** there is named with its conclusion, such as `didn't finish (cancelled)`: a newer push, a timeout or a person can cancel a job, and then that run doesn't show whether it was already failing. The report doesn't say who or what cancelled it, nor whether the merge caused the failure: that is yours to judge. Read the failure (`gh run view <run-id> --log-failed`), then fix the base branch or revert the merge, and run the skill again for the tickets that are left.

## The base branch is red, but no job failed

A run can be red with no job that failed: its jobs that didn't pass ended `cancelled`, as a job GitHub gave no runner does. The run itself can end `failure` or `cancelled`, as when GitHub cancels a job that outlasts its timeout, and the loop counts both as red. It then counts the run's jobs that didn't pass as its failed jobs and names each with its conclusion, such as `CI / test (macos) (cancelled)`, before the first ticket as after a merge. It reruns them once, as any failed job, and doesn't guess whether GitHub or the code is at fault: a cancelled job that passes on the rerun is a flaky job, and one cancelled again is a check that didn't run, so you decide.

A run that a newer push to the base branch cancelled, as `concurrency` with `cancel-in-progress` does, doesn't count at all. The loop leaves a cancelled run out only when its workflow has a newer push run from another commit, and the run either has no jobs, as when it was cancelled while still queued, or has a job with an annotation that starts with `Canceling since a higher priority waiting request`. Any other cancelled run is red, even when a newer push came after it, such as one with a job that outlasted its timeout, or one whose annotations the loop can't read.

## A Base CI job was flaky

A Base CI job failed, and passed when the coordinator reran it on the same commit (`gh run rerun <run-id> --failed`). Its failure doesn't show that the commit broke it, so the loop went on. The final report marks the Base CI result **flaky**, with the job, the links to both attempts, and the job's result in the previous push run. After the report, the coordinator offers the flaky job as a follow-up, which is always worth an issue: it recommends opening it as `ready-for-agent`, or folding it into an open issue that already covers it. Opened as `ready-for-agent`, its brief asks an agent to reproduce the failure, name its cause and make the job deterministic.

The coordinator reruns a run once at most, and never for known failures alone. A known failure that passes on the rerun stops being known, but isn't a flaky job.

## The loop waits 2 minutes after each merge

**Base CI** is `wait`, which is also what a `shipping.md` without the field gets, and no CI ran on push to the base branch, so the coordinator waited for a run that never came. The final report marks the merge **no run**. If the repo runs no CI on push, set `Base CI: none` in `shipping.md`, or run `/setup-ship-tickets` again, which sets it from your workflows' `push` triggers. If the run was only filtered by `paths`, the wait is expected.

## A worker couldn't be started

`worker-start` failed. The coordinator follows Orca's recovery guide and doesn't launch a duplicate. Check that Orca is running and is 1.4.282 or later, the first version verified to take `--spec-file`, that the session is in an Orca terminal, and that the agent id in **Workers** is one `orca orchestration worker-start --help` lists. Then run the skill again.

## A worker's spec arrives cut short

The coordinator should pass every spec in a file with `--spec-file`, which no shell or `cmd.exe` cuts. A spec cut short was passed as `--spec` text instead of a file, through an `orca` that resolved to `orca.cmd` on Windows, which cuts a multi-line argument at its first newline. The coordinator should call `orca.exe` instead; if it didn't, put the folder holding `orca.exe` ahead on your `PATH`. See [Shell](harnesses#shell).

## The loop asks before every merge

**Merge approval** is `ask`, which is also what a `shipping.md` without the field gets. To merge as soon as the PR's checks are green, set `Merge approval: auto` in `shipping.md`, or run `/ship-tickets auto` for one run.

## The loop asks before a merge with Merge approval `auto`

The coordinator runs in Claude Code's auto mode, which refused the merge because no human approved it. The coordinator tells you so and asks you instead. Pick **Merge** to merge that PR. To merge without asking, add the [merge hook](shipping-md#the-merge-hook-for-claude-codes-auto-mode): run `/setup-ship-tickets`, pick **Add**, merge its PR and pull it into your checkout.

If the repo already has the hook, check that your checkout has it, and that `sh` runs on your machine: on Windows, the hook needs Git Bash. If the repo has the older allow rule, check which tool ran the merge: from Claude Code's PowerShell tool, auto mode sends the merge to the classifier even when the rule matches. Pick **Replace** in `/setup-ship-tickets` to move to the hook.

## Claude Code asks you to confirm a merge

The [merge hook](shipping-md#the-merge-hook-for-claude-codes-auto-mode) didn't approve it, and the prompt says why:

- **External PR.** The PR comes from a fork or belongs to another repo. Review it first. If `origin` is your fork, every PR counts as external.
- **Not the plain command.** The command has a flag such as `--admin`, or something chained to it. The loop never runs these, so check what ran it.
- **Could not check.** `gh` failed, and the error is in the prompt. A network failure would stop the merge too.

Pick **Yes** to merge that one PR. Pick **No** to stop the turn and tell the coordinator what to do instead. In a `claude -p` run nobody can answer, so Claude Code refuses the merge, and the loop stops at that ticket.

## A merged ticket's worktree is still there

The harness refused `orca worktree rm` after the merge. Claude Code's auto mode has done this once, without naming a rule. The ticket is still shipped: the PR is merged and the issue closed. The final report gives the command. Run it yourself, for example with `! orca worktree rm --worktree issue:<n> --json` in Claude Code. If this happens on every run, add to [#54](https://github.com/samfaina/agent-skills/issues/54).

## A merged ticket's remote branch is still there

The harness refused the **After merge** step from `shipping.md`. Claude Code's auto mode has refused `git push origin --delete <branch>` under its `[Git Destructive]` rule. The ticket is still shipped: the PR is merged and the issue closed. The final report gives the command. Run it yourself, for example with `! git push origin --delete <branch>` in Claude Code.

To stop it happening, turn on **Automatically delete head branches**. With Merge approval `auto`, run `/setup-ship-tickets` again and pick **Yes** when it offers to turn the setting on. Otherwise, turn it on in the repo's **Settings** → **General** → **Pull Requests**, or with `gh repo edit --delete-branch-on-merge`, then run `/setup-ship-tickets` again. Either way, setup sets **After merge** to "nothing", so the loop has no cleanup left to refuse.

If the final report shows the deletion failed with another error, its output is in the report.

## The report says `shipping.md` deletes a branch GitHub already deletes

GitHub's **Automatically delete head branches** setting is on, but **After merge** in `shipping.md` still deletes the remote branch. Before each deletion the coordinator checks that the branch still exists, so it found the branch gone, skipped the deletion, and counted the step as done. Nothing failed: the note tells you that the file and the repo setting disagree. Run `/setup-ship-tickets` again: it sets **After merge** to "nothing", and the loop then skips the check too.

## You chose Stop

The PR stays open as it is, and the loop ends. Merge or close it yourself, then run the skill again for the tickets that are left.

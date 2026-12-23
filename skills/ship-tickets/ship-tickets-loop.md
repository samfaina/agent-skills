# Ship tickets: the loop

You are the **coordinator**: you own the ticket order, the CI wait and the merge. **Workers** are fresh Orca agents. Each does one job in the ticket's worktree and settles with `worker_done`. Tickets ship **one at a time**, so each one starts from the base branch the previous one merged into.

## When no one can answer

Four questions below have a fallback for when no one can answer: the version check and the Base CI check before the first ticket, a named ticket in flight, and the question about each follow-up after the final report. Ask each with your harness's structured question tool (`AskUserQuestion` in Claude Code, `question` in OpenCode), also in a non-interactive run such as `claude -p`: the tool's result is the user's answer. **No one can answer** only when your harness has no structured question tool, or the tool came back without an answer: an error, a denial, or an empty answer. Then don't ask that question, or don't ask it again after a call that came back without an answer, and do what its fallback says. How the run looks never decides it: a run with no terminal, or started with `-p`, can still have its questions answered.

## Before the first ticket

1. Resolve `orca` on `PATH` (`command -v orca` in POSIX shells, `(Get-Command orca).Source` in PowerShell) and load Orca's orchestration guide with `orca skills get orchestration`. On Windows it must resolve to `orca.exe`: `orca.cmd` runs arguments through `cmd.exe`, which cuts a multi-line argument at its first newline. If it resolves to `orca.cmd`, call the `orca.exe` beside it by its full path. Use this executable for every `orca` command in the run. The guide is the source of truth for every `orca orchestration` command below, except how to wait on a worker, which follows step 3 under "For each ticket". It is also the source of truth for its safety floor: an empty or timed-out wait is a checkpoint, and only an accepted `worker_done` authorizes `worker-release`. Before any stop, abandon or retry, load its `references/recovery-and-cleanup.md`.
2. Read `docs/agents/shipping.md` as the remote default branch holds it, so the loop runs the same from any worktree: `git fetch origin`, then `git show origin/<default>:docs/agents/shipping.md`, where `<default>` comes from `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`. It sets the base branch, merge method, merge approval, branch naming, CI, Base CI, workers, PR format and post-merge cleanup. If the default branch lacks the file, stop and tell the user to run `setup-ship-tickets` and merge the PR it opens.

   Beside it, read the label of each **triage role** (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) the same way: `git show origin/<default>:docs/agents/triage-labels.md`. A role's label is its cell in the "Label in our tracker" column of the role's row, without the backticks; a row whose label cell is empty means the repo doesn't use that role. Without the file, each role's label is its name: `/setup-matt-pocock-skills` writes it only when Matt Pocock's `triage` skill is installed, so a configured repo can lack it. Below, "the label of `<role>`" means this label, never the role's name written out.
3. Resolve the **ticket set**: the issue numbers from the arguments, in the order the user gave them, or, with none, every open issue with the label of `ready-for-agent`, lowest number first. With no issue numbers and `ready-for-agent` unused, stop and ask the user to name the issues to ship.
4. Resolve the **merge approval**, `ask` or `auto`: the override from the arguments when the user gave one, otherwise the **Merge approval** field in `shipping.md`. A file without the field means `ask`.
5. Resolve the **worker agents** from the **Workers** field in `shipping.md`: one Orca agent id for each role: implement, PR and fix. A single id applies to all three roles, and a role the field leaves out gets `claude`. A file without the field means `claude` for all roles.
6. Check which version of the loop runs: run the version check in `skill-version.md`, in this skill's own folder. Keep its result for the final report. By the result:
   - **current** or **unknown**: go on.
   - **older**: show the user both versions and the update command, and ask them to pick one with your structured question tool and wait for the answer, even with Merge approval `auto`, since what the run does depends on the version. **Stop** (offered first) stops before the first ticket, for the user to update and start a new session. **Go on** runs the loop as this older version, and the final report says so. If no one can answer ("When no one can answer" above), stop before the first ticket, with both versions and the update command.
7. Check that the implement agent will load Matt Pocock's `tdd` and `code-review`: run the provenance check in `skill-provenance.md`, in this skill's own folder, for that agent. On a fail, stop before the first ticket and report the skill and its path. Keep the resolved folders: each ticket's step 3 (Implement worker) compares the worker's report with them.
8. Check the base branch's **Base CI**, the CI runs that pushes to it start, unless `shipping.md` sets **Base CI** to `none`. A file without the field means `wait`. The field is independent of **CI**: `CI: none` still checks here. Read the push runs of the base branch's head commit, `<sha>` from `git rev-parse origin/<base>`:

   ```text
   gh run list --commit <sha> --event push --json databaseId,workflowName,status,conclusion,url,createdAt
   ```

   Only the latest run of each workflow counts, since a commit pushed again starts new runs. If any of them is still running, wait for it as the per-ticket **Base CI** step (step 8 under "For each ticket") does. If that commit started none, take the latest completed push run of each workflow on the branch instead, from `gh run list --branch <base> --event push --status completed --limit 50` with the same `--json`.

   A run is red when its conclusion is `failure`, `timed_out`, `startup_failure` or `cancelled`. A `cancelled` run is a check that didn't pass, whether GitHub cancelled it, as when a job outlasts its timeout, or someone did. Only a newer push that cancelled it makes it no check at all, as a workflow's `concurrency` with `cancel-in-progress` does. That a newer push exists doesn't show that it cancelled the run, so before you count a `cancelled` run, check whether a newer push **replaced** it, which takes both of these:
   - **Its workflow has a newer push run**: `gh run list --branch <base> --event push --workflow "<workflow>" --limit 20`, with `headSha` added to the `--json`, lists one from another commit that was created after it.
   - **The run looks as GitHub leaves one that a newer push cancelled**: `gh run view <id> --json jobs` gives an empty list of jobs, since it was cancelled while still queued and no job can have timed out, or at least one of its jobs has an annotation that starts with `Canceling since a higher priority waiting request`. Read a job's annotations with `gh api --paginate 'repos/{owner}/{repo}/check-runs/<job id>/annotations' --jq '.[].message'` (keep the quotes), where `<job id>` is the job's `databaseId` in that list. Read the `cancelled` jobs first, and stop at the first job that has it: one is enough, since the others can be cancelled with no annotation.

   Leave a replaced run out, as if its commit had started no run of that workflow. Any other `cancelled` run is red, even with a newer push run. That includes a run whose jobs can't be read, as when `gh` errors, which isn't an empty list, and a run with jobs where you found no annotation that starts with those words, whether there is none or some couldn't be read. The annotations only decide whether the run counts: never give one as the cause of a failure.

   A red run's **failed jobs** are the jobs whose conclusion is `failure` or `timed_out`, from `gh run view <id> --json jobs`. Name each by its workflow and its job, the matrix combination included, such as `CI / test (ubuntu, 2.30)`. A red run can have none: a job GitHub gave no runner ends `cancelled`. Then its failed jobs are its jobs whose conclusion is anything but `success`, `skipped` and `neutral`. Name each with its conclusion, such as `CI / test (macos) (cancelled)`, so the user sees it wasn't a test failure. A red run with none of those either, such as a run that couldn't start, has no jobs: its workflow alone is its failed job. So every red run has at least one failed job. Don't guess whether GitHub or the code caused a cancelled job: it is a check that didn't run. A failed job is the same job as a known failure when its workflow and job match, whatever its conclusion.

   **Rerun once.** When the result has a failed job that is not a known failure, rerun the failed jobs of each red run once before you decide, whatever the Merge approval: `gh run rerun <id> --failed`. Keep the id of each run you rerun: never rerun a run a second time during the loop, and never rerun when the only failed jobs are known failures. Wait for the new attempts as for the push runs: once `gh run view <id> --json attempt,status` shows the next attempt, wait for it with `gh run watch <id> --interval 30`. Then read the result again by the rule above: only the latest attempt counts, for every job. A failed job that passed on the rerun and is not a known failure is a **flaky job**: it failed on a commit and passed when run again on the same commit, so its failure doesn't show that the commit broke it. Keep each flaky job as a **follow-up** (see "Follow-ups"), with the ticket it showed on, or with this check when it showed here, and run its Gather. If a run's rerun can't happen, as when `gh` errors, the harness refuses it, or the run couldn't start and has no jobs to rerun, read that run's result as it stood, without a rerun.

   For each failed job that is not a known failure, keep these facts for the final report: the commit; the result of each attempt, with its link, the run's `url` followed by `/attempts/<n>`; and the same job's result in the base branch's **previous push run** of its workflow. For a merge, that is the latest push run of its parent commit, which GitHub gives without a fetch, `gh api 'repos/{owner}/{repo}/commits/<sha>' --jq '.parents[0].sha'` (keep the quotes), from `gh run list --commit <parent> --event push --workflow "<workflow>"` with the same `--json`. Otherwise it is the latest push run of that workflow on the base branch whose commit isn't the red run's and that was created before the red run: `gh run list --branch <base> --event push --workflow "<workflow>" --limit 20`, with `headSha` added to the `--json`. A previous push run that ended `cancelled` is still that run, even when a newer push replaced it: neither leave it out nor look for an older one. Leaving out a replaced run is only for the runs you check for red.

   Read the job there with `gh run view <id> --json jobs`. Its result is the job's own, whatever its run's conclusion:
   - **passed**: it ended `success`.
   - **failed**: it ended `failure` or `timed_out`.
   - **didn't finish**: it ended any other way. Name it with its conclusion, such as `didn't finish (cancelled)`, and don't say who or what cancelled it.
   - **no run**: there is no such run, or the run has no such job or skipped it.

   **Facts, never causes.** These facts are all you give about a Base CI failure. Never judge or say whether a merge, its diff or a ticket caused a failure, and never suggest that a failure relates to a PR or ticket: the user reads the facts and decides.

   Keep the result for the final report. By the result:
   - **Green**, or **no runs** at all: go on.
   - **Flaky**: every failed job passed on the rerun. Go on, asking nobody: the check counts as green, with flaky jobs.
   - **Red**: a failed job failed again on the rerun, or its run couldn't be rerun. Show the user those failed jobs, with each one's facts above, and ask them to pick one with your structured question tool and wait for the answer, even with Merge approval `auto`, since every ticket would build on a red base and its failures would be hard to tell from new ones. **Stop** (offered first) stops before the first ticket. **Go on** runs the loop and records each of those failed jobs as a **known failure**: it was already failing before the first ticket, and the user chose to ship on top of it. If no one can answer ("When no one can answer" above), stop before the first ticket, with those failed jobs and their facts.
9. Bind one Run for the whole session: `orca orchestration run-create --objective "Ship tickets #a, #b, …" --json`. Then go to the first ticket's step 1.

Done when the guide is loaded, `shipping.md` is read, each triage role has its label or is unused, the ticket set is an ordered list of numbers, the merge approval is `ask` or `auto`, each worker role has an agent id, the version check has a result and, when older, the user's answer, `tdd` and `code-review` each have a resolved folder, the Base CI check has a result (green, no runs, skipped with `none`, flaky, or red) and, when red, the user's answer and the known failures, each flaky job is kept as a follow-up, and a Run is bound.

## For each ticket

### 1. Pick

A ticket is **ready** when, checked in this order:

1. it is open;
2. none of its blockers is open: `gh api 'repos/{owner}/{repo}/issues/<n>' --jq .issue_dependencies_summary.blocked_by` returns `0` (keep the quotes: PowerShell reads bare braces as a script block), and every issue in a `Blocked by:` line of its body is closed;
3. it is not **in flight**: no work on it has started elsewhere (below).

Take the first ready ticket in the set's order. A ticket with any open blocker is skipped until its blockers close, and the loop takes the next ready one: with `6 2 3 1` and #6 blocked by #1, the run ships #2, #3, #1, #6.

Check whether a ticket is in flight each time Pick would choose it, not once before the first ticket, since work can start elsewhere during the run. It is in flight when any of these holds, and you keep the signal you found:

- **An Orca worktree is linked to it.** In `orca worktree list --json`, a row whose `projectId` is `github:<owner>/<repo>` (compared without case) has `linkedIssue` equal to `<n>`, or an entry in `linkedItems` with `provider` `github`, `type` `issue` and `number` `<n>`: a worktree linked with `--reference` may fill only the second. The listing covers every repo in Orca and every host its `hostScope` names, and issue numbers repeat across repos, so a row of another repo never counts. If the result says `truncated`, list again with a `--limit` above its `totalCount`. Hosts in `hostScope.omittedHostIds` weren't listed, so no row from them is no evidence of no worktree there: when it names any, say in one line which hosts went unchecked, once for the run, and say it again in the final report. The signal is the row's `path` and `branch`.
- **An open PR closes it.** `gh issue view <n> --json closedByPullRequestsReferences,assignees` lists the PRs that close it, merged and closed ones included, without their state. Read each one's with `gh pr view <url> --json state`. Only an `OPEN` one counts. The signal is its URL.
- **It has an assignee.** The same `assignees` list is not empty. The signal is each assignee's `login`.

What happens to an in-flight ticket depends on how the ticket set was resolved:

- **No issue numbers** (every open issue with the label of `ready-for-agent`): skip it for the rest of the run, without asking, and take the next ready ticket. Say in one line which ticket you skipped and its signals.
- **Issue numbers given:** the user may be resuming the ticket on purpose. Show them the ticket and its signals, then ask them to pick one with your structured question tool and wait for the answer, even with Merge approval `auto`, which covers merges only. **Skip** (offered first) skips it for the rest of the run, as with no issue numbers. **Ship anyway** takes it, unless an Orca worktree is linked to it: never create a second worktree for a ticket. Stop the loop at that ticket instead, and end the run as "Stopping" says: the final report tells the user to finish it in that worktree, by its path and branch. With only an open PR or an assignee, **Ship anyway** goes on to step 2. If no one can answer ("When no one can answer" above), skip it.

Keep each skipped ticket and its signals for the final report. A skipped ticket is not checked again during the run.

Tickets left but none ready, the ones skipped as in flight included: stop and report, for each one, what holds it: the open blockers holding it, or that it is in flight, with its signals.

### 2. Worktree

```text
git fetch origin
orca worktree create --name <slug> --issue <n> --base-branch origin/<base> --json
```

`<slug>` follows the branch naming in `shipping.md`, with the part taken from the issue title capped at 40 characters, whatever `shipping.md` says: a longer worktree path can pass Windows' path limit for tools such as MSVC's `link.exe` once a build tree is added. A prefix the branch naming adds, such as the issue number and its hyphen (`332-`), doesn't count and is always kept, nor does a prefix Orca adds to the branch. A title part of 40 characters or fewer stays as it is. A longer one keeps the most whole words that fit in 40 characters, ending on a word, not a hyphen; if its first word alone is longer than 40 characters, cut that word at 40. For example, `332-a-checkout-that-rebases-local-commits-cancelled-in-its-final-…` becomes `332-a-checkout-that-rebases-local-commits`. Record the worktree path and branch from the result. Address the worktree as `issue:<n>` from here on.

### 3. Implement worker

Pass every spec in a file, the same way in every shell. Write it with your file-editing tool (Write in Claude Code), never with a shell heredoc, here-string or redirection, to a file of its own outside the ticket's worktree: your session's scratchpad, or the OS temp directory. A file inside the worktree would leave `git status --porcelain` non-empty and fail the acceptance checks below. Name each file by ticket and role, so no spec overwrites another: `<n>-implement.md` here, then `<n>-pr.md`, and `<n>-fix-1.md`, `<n>-fix-2.md` and so on for each fix worker the ticket gets. The follow-ups sent back below go in `<n>-follow-ups.md`. Pass the file's absolute path, since Orca reads a relative one from the current directory:

```text
orca orchestration worker-start --worktree issue:<n> --agent <implement agent> --task-title "#<n> implement" --spec-file <absolute path of <n>-implement.md> --json
```

Start every worker below this way, each from its own file. If `worker-start` fails, follow its receipt, as the guide says, and leave the file as it is.

Orca titles each worker's tab `worker-<task id>`, which doesn't say which ticket or role it is. Give the tab the task title: take the worker's terminal handle from `terminal` in the `worker-start` result, then run `orca terminal rename --terminal <handle> --title "#<n> implement"`. Do the same for every worker you start below, with its own task title. The title only labels the tab, since Orca tracks the worker by its dispatch and handle. If the result has no `terminal` or the rename fails, carry on.

Then wait for the worker's messages the way step 5 waits on CI, the same in an interactive session and a non-interactive run:

```text
orca orchestration check --wait --types worker_done,escalation,question --timeout-ms <ms>
```

If your harness notifies you when a background command exits, run it in the background with `--timeout-ms 3600000`: in Claude Code, with the Bash tool's `run_in_background`, then wait for the notification that it exited. Otherwise run it in the foreground with a `--timeout-ms` below your harness's command timeout (Claude Code's Bash tool caps a command at 10 minutes), and run it again each time it times out. Always pass `--timeout-ms`: Orca's default timeout is shorter than most workers take.

An empty or timed-out wait is a checkpoint: run the wait again. Don't follow the `next` its receipt gives ("end your turn"). Orca wakes an interactive session later, but under `claude -p` or `opencode run` ending your turn ends the process, and the run stops with the worker still working. So while a worker you started has no accepted `worker_done` yet, end your turn only while a background wait is running; if none is, start one first. If Orca wakes you while your own background wait is running, such as with a terminal wake that names a `check` command, don't run that `check`: wait for your wait's exit notification and read the message from its output, so two checks don't compete for the same message.

Wait this way on every worker you start below: the PR and fix workers, and the reply to follow-ups sent back. Handle its questions and escalations as here.

Each spec has the worker write its `worker_done` summary to `.worker-done.md` at the root of the worktree and send it with `--body-file`, so that no shell rewrites the backslashes in its paths. As soon as a `worker_done` reaches you, delete `<path>/.worker-done.md` if it is there, before any check below: by then Orca has read it, and a later commit in the worktree would otherwise pick it up.

Answer each worker `question` with `reply`. Answer from the ticket and the repo when they hold the answer, otherwise ask the user and relay what they say.

An `escalation` with `stopReason: needs-input` usually means the worker hit a permission prompt that no one was at its terminal to answer, such as the one a file edit made through a shell heredoc raises. Steer it, then keep waiting:

```text
orca orchestration send --to dispatch:<dispatch_id> --subject "Use your file-editing tool" --body "No one can answer a permission prompt in your terminal. If the command that raised it changed a file, redo the change with your file-editing tool (Edit or Write in Claude Code) instead of retrying the shell command. Then carry on with your task."
```

The worker reads the steer once its prompt closes. Sending it doesn't stop the loop, doesn't count as a fix round, and doesn't change the step's acceptance check. This step covers `needs-input` only: handle an escalation with any other `stopReason` as the guide says.

Accept `--outcome succeeded` when:

- `git -C <path> log origin/<base>..HEAD --oneline` lists commits;
- `git -C <path> status --porcelain` is empty;
- the summary's `tdd:` and `code-review:` lines give the base directory of each skill the worker loaded, and the realpath of each matches the resolved folder from "Before the first ticket" (realpaths as `skill-provenance.md` defines them). Compare each path exactly as it reached you. A line with a control character in it, such as a tab or an escape where a backslash belongs, is unreadable: a shell garbled it on the way. Handle it as a missing line, below, and never decode or rebuild the path yourself. On a mismatch, stop the loop and report both paths: the worker built or reviewed with a different skill.

Some workers write those lines only after they settle. If the summary lacks them, or one is unreadable, look further before you release the worker: give it up to two minutes to go idle, then read its output with `orca orchestration worker-read --dispatch <dispatch_id> --limit 3000 --json` and take the lines from a later `worker_done` or from its terminal, using only a line with no control character in it. Stop the loop only if no such line is in either place, and say in the final report which tickets' lines came from the worker's output, and which of them were unreadable in its summary.

The worker's **follow-ups** are each line of the `follow-ups:` block in its summary, or wherever you found the `tdd:` and `code-review:` lines. You keep them with the ticket as the file check below settles, run the **Gather** of "Follow-ups" for each one as you keep it, and offer them after the final report. A summary without the block has no follow-ups: that never stops the loop or fails the acceptance check.

A follow-up is work that was already wrong on `origin/<base>`. Before you release the worker, check each one against the files the branch changed, `git -C <path> diff --name-only origin/<base>..HEAD`. A follow-up that names only files outside that list is kept with the ticket now: run its Gather. A follow-up that names a file in that list, or that names no file, goes back to the worker, which fixes it or shows it was already there. Send all of them in one message. Write its body to a file of its own as you write a spec, `<n>-follow-ups.md`, and pass the file's absolute path with `--body-file`:

```text
orca orchestration send --to dispatch:<dispatch_id> --subject "Follow-ups in your diff" --body-file <absolute path of <n>-follow-ups.md>
```

```text
These follow-ups name a file your branch changed, or no file. A problem in code your diff introduced is part of #<n>. For each one, either fix it and commit, or say why it was already wrong on origin/<base> before your first commit. Then settle with worker_done again, sending its summary with --body-file from .worker-done.md as your spec says. In its summary, write a `sent-back:` line with one line under it per follow-up, `- <title>: fixed` or `- <title>: pre-existing, <why>`. Put the block just before the two lines that end every summary your spec asks for: `tdd:` followed by the folder that holds the SKILL.md of the `tdd` you loaded, and `code-review:` followed by that of the `code-review`. Give each folder as your harness reported it when the skill loaded, or else the folder of the SKILL.md you read.
<each follow-up sent back, as its `- <title>: <what you saw and where>` line>
```

Orca's guide says a worker that has settled gets a `send` as a new Task and reports on it with a new `worker_done`, as the `send` receipt says. Orca can release a settled worker on its own about two minutes after its `worker_done`, and a `send` reopens a worker it closed. Wait for that `worker_done` as above, and steer a `needs-input` escalation as above. Accept the reply when `git -C <path> log origin/<base>..HEAD --oneline` still lists commits, `git -C <path> status --porcelain` is still empty, and its `sent-back:` block has a `fixed` line, or a `pre-existing` line with a reason, for each follow-up you sent. The reply needs no `tdd:` or `code-review:` line to pass: you checked them at the first `worker_done`. Then drop the fixed ones from the ticket's follow-ups and keep the pre-existing ones as the worker first wrote them, beside the follow-ups that named only files the branch didn't change, and run the Gather of each pre-existing one. For the final report, keep each follow-up you sent back and how it was resolved.

The loop stops at this step, with the follow-ups sent back unresolved, when:

- the `send` receipt says the worker refused the message, as a finished worker on a paired Orca server does;
- the reply settles with `--outcome failed`, or fails its acceptance check;
- an escalation says the worker `exited` or was `lost`.

Silence is not one of them: wait on the reply as on any worker (above), and never release a worker whose reply hasn't been accepted.

Then `worker-release`. There is nothing to acknowledge: the `check` that returned the `worker_done` already marked it handled.

### 4. PR worker

A fresh agent in the same worktree: `worker-start --worktree issue:<n> --agent <PR agent> --task-title "#<n> PR"` with the PR spec, passed in its own file as in step 3. On an existing worktree Orca opens a new terminal, so this agent starts with an empty context.

Accept when the `worker_done` summary names a PR, `git -C <path> status --porcelain` is empty, and `gh pr view <pr> --json state,headRefName,body` shows it `OPEN`, on the ticket's branch, with `Closes #<n>` in the body. A merged or closed PR is one an earlier branch with the same name left behind, not this ticket's. Release it with `worker-release`.

Then compare the PR's title and body with the PR format in `shipping.md` (`gh pr view <pr> --json title,body`). If the title differs or the body lacks a section, fix them with `gh pr edit <pr> --title <title> --body-file <file>`, writing <file> with your file-writing tool outside the repo, and say what you changed in the merge question and the final report.

### 5. CI

If `shipping.md` sets **CI** to `none`, go to step 6. A file without the field means `required`. Otherwise wait for the checks in two parts:

1. **Checks listed.** For the first minutes after a push GitHub lists no checks yet. Run `gh pr view <pr> --json statusCheckRollup --jq '.statusCheckRollup | length'` about every 30 seconds until it prints a number above 0. If it still prints 0 after 10 minutes, stop the loop: CI is `required` but no check started.
2. **Checks settled.** Run `gh pr checks <pr> --watch --fail-fast --interval 30`. This can run for many minutes. If your harness notifies you when a background command exits, run it in the background: in Claude Code, with the Bash tool's `run_in_background`, then wait for the notification that it exited. Otherwise run it in the foreground, and if it times out, run it again until it exits with a result; it is safe to rerun.

- **Exit 0 (green)** → step 6.
- **Non-zero (red)** → start a **fix worker** in the same worktree: `worker-start --worktree issue:<n> --agent <fix agent> --task-title "#<n> fix"` with the fix spec and the CI failure as its reason. Accept it when it reports the fix pushed, keep its follow-ups with the ticket and run the Gather of each, as in step 3, then run step 5 again. A fix worker's follow-ups skip step 3's file check: they include the work its reason asks for outside the ticket, which often names a file the branch changed, so the check can't tell it from a finding the worker should have fixed. The fix spec's own rule covers that case. A ticket gets at most **2** fix workers for CI. After the third red run, stop the loop.

### 6. Merge

Merge with the merge method from `shipping.md`: run `gh pr merge <pr> --<method>` as a command of its own, with nothing chained before or after it. The Claude Code merge hook that `setup-ship-tickets` adds approves only that exact command. If your harness has a Bash tool, run the merge with it, even when you run your other commands in PowerShell: a repo set up before the hook has an allow rule instead, which Claude Code's auto mode honors only for the Bash tool. The merge approval from "Before the first ticket" decides whether the user approves it first:

- **`auto`** → merge now. If the harness's permission check refuses the merge (a permission denial, as opposed to an error from `gh`), handle this ticket as `ask`: the user's answer is then what authorizes the merge. If the harness refuses `gh pr view` too, ask with the URL and title from step 4. Say in the merge question that the harness refused the unattended merge, and in the final report that `setup-ship-tickets` can add the merge hook that lets `auto` merge the repo's own PRs without asking. If the harness refuses the merge again after the user picks **Merge**, stop the loop: the user merges that PR themselves.
- **`ask`** → show the user the PR URL, its title and its size (`gh pr view <pr> --json url,title,additions,deletions,changedFiles`), then ask them to pick one and wait for the answer; if your harness has a structured question tool, use it:
  - **Merge** → merge.
  - **Request changes** → start a fix worker as in step 5, with the user's notes as its reason, then run steps 5 and 6 again. Review rounds are unlimited; the cap of 2 counts CI fixes only.
  - **Stop** → leave the PR open, stop the loop and end the run as "Stopping" says.

Once merged, confirm the merge closed the ticket: `gh issue view <n> --json state`. If it is still open, `gh issue close <n> --comment "Shipped in #<pr>"`.

### 7. Clean up

1. Apply the **After merge** step from `shipping.md`, unless it says "nothing": for example `git push origin --delete <branch>` with the branch from step 2. When the step deletes the ticket's remote branch, in whatever words `shipping.md` uses, first check that the branch still exists: `git ls-remote origin refs/heads/<branch>`. It only reads, so unlike the deletion it may share a command with other reads. Leave out `--exit-code`: it makes a missing branch exit 2, which the harness shows as a failed command, the very thing this check avoids. Give the full ref, not `--heads <branch>`: `ls-remote` matches a pattern against the end of each ref, so a bare branch name also matches a branch `x/<branch>`, and a deleted branch would pass for a live one. By how the check ends:
   - **No line for `refs/heads/<branch>` and no error from `ls-remote`**: GitHub already deleted the branch, so the step is done. Run no deletion, and keep for the final report that `shipping.md` deletes a branch GitHub already deletes.
   - **A line for the ref**, or **any other result** (an error from `ls-remote`, such as a network failure, or the harness refusing the check itself): run the deletion as below.

   Run the **After merge** step as a command of its own, with nothing chained before or after it. If your harness has a Bash tool, run it with that tool, even when you run your other commands in PowerShell, as for the merge in step 6. Then, by how it ends:
   - **The harness's permission check refuses it** (a permission denial, as opposed to an error from `git`): leave it undone and carry on. Keep the exact command for the final report, for the user to run. A refusal doesn't stop the loop or fail the ticket.
   - **It fails because the remote branch no longer exists** (`git` says the remote ref does not exist): GitHub deleted it after the check, so the step is done. Keep for the final report, as for a check with no output, that `shipping.md` deletes a branch GitHub already deletes.
   - **Any other error**: carry on, since the PR is merged and the ticket closed, and keep the command and its output for the final report.
2. `orca worktree rm --worktree issue:<n> --json`. This also deletes the local branch once Orca can prove it merged. Run it as a command of its own, with nothing chained before or after it, and write out the `orca` executable from "Before the first ticket" rather than a variable that holds it, so the harness's permission check sees what runs. If the harness's permission check refuses it (a permission denial, as opposed to an error from Orca), leave the worktree in place and carry on: keep the exact command for the final report, for the user to run.
3. `orca orchestration worker-list --run <run_id> --terminal-state reclaimable --json` returns no rows.

Done when the PR is merged, the ticket is closed, the **After merge** step is done or was refused or failed and kept for the final report, the worktree is removed or its removal was refused, and no worker is left reclaimable. Then go to step 8.

### 8. Base CI

The PR's checks can be green while the merge turns the base branch red: a repo can run a wider set of jobs on a push to the base branch than on its PRs. If `shipping.md` sets **Base CI** to `none`, go back to step 1. A file without the field means `wait`, whatever **CI** says. Otherwise wait for the merge commit's push runs in two parts:

1. **Runs listed.** Take the merge commit from `gh pr view <pr> --json mergeCommit --jq .mergeCommit.oid`, then run `gh run list --commit <sha> --event push --json databaseId,workflowName,status,conclusion,url,createdAt` about every 30 seconds until it lists a run. If it lists none within 2 minutes, go back to step 1, and keep for the final report that this merge started no Base CI run: the push may be filtered by `paths` or `paths-ignore`, or the repo has no Base CI.
2. **Runs settled.** Wait until every run listed has completed, with no time cap: `gh run watch <id> --interval 30` for each run still running, as step 5 waits on the PR's checks. If your harness notifies you when a background command exits, run it in the background: in Claude Code, with the Bash tool's `run_in_background`, then wait for the notification that it exited. Otherwise run it in the foreground, and if it times out, run it again until it exits; it is safe to rerun. Once they have all completed, list the runs again: a workflow can start its run after the others, so wait for any new one too.

Then read the result as step 8 of "Before the first ticket" does: only the latest run of each workflow counts, and the failed jobs come from `gh run view <id> --json jobs` by its rule: a `cancelled` run is red unless a newer push replaced it, which takes both of that step's checks, and a red run with no job that failed or timed out has its jobs that didn't pass, such as a `cancelled` one, as failed jobs, so it never falls outside the outcomes below. With a failed job that is not a known failure, rerun once as it says, keep each flaky job as a follow-up of this ticket, and keep the facts of each failed job that is not a known failure, stating no cause. Then update the known failures from the latest attempts: a known failure whose job passed in these runs, on the rerun included, leaves the list, as does one named by its workflow alone whose workflow's run is green, so if it fails again later it counts as new. A known failure that passed on the rerun is not a flaky job. A known failure whose job didn't run here stays.

- **Green**, on the first attempt or once every failed job passed on the rerun: go back to step 1. After a rerun, the ticket's Base CI result is **flaky**.
- **Failed jobs that are all known failures**: they were already failing, so go back to step 1. Keep them for the final report. When a flaky job showed beside them, the result is **flaky** too, with those known failures.
- **A failed job that is not a known failure**, which failed again on the rerun, or whose run couldn't be rerun: stop the loop, with the failed jobs and their facts. The PR stays merged and the ticket closed. Post no comment on the PR or the ticket, revert nothing and reopen nothing: the user decides whether to fix the base branch or revert the merge.

Done when the merge commit's runs have all completed, a rerun's new attempts included, and the result is kept for the final report, or no run was listed within 2 minutes, or **Base CI** is `none`.

## Stopping

Stop the loop and leave the ticket's worktree and PR exactly as they are when:

- the user picks **Ship anyway** at step 1 for a ticket an Orca worktree is linked to. Create no worktree for it: the user finishes it in that one;
- a worker settles with `--outcome failed`, or its result fails the acceptance check of its step;
- an implement worker can't resolve the follow-ups sent back to it at step 3: it refuses the message, fails, or is gone;
- CI is red after 2 fix workers, or no check starts within 10 minutes;
- `worker-start` exits non-zero (follow its receipt and the recovery reference, and launch no duplicate);
- the user picks **Stop** at step 6;
- the harness refuses a merge the user approved at step 6;
- a merge's Base CI has a failed job that is not a known failure and that failed again on the rerun, or whose run couldn't be rerun, at step 8. The PR is already merged and the ticket closed, and step 7 has cleaned up, so nothing is left behind.

However the loop stops, a user's answer that stops it included, the run then ends in the order "Final report" gives: your next message with text is the final report, in full. You gathered each follow-up when you kept it, so no search runs between the loop stopping and the report, and you write no message about the follow-ups. **Offer**, its re-check included, comes only after the report.

## Final report

Write it once the loop has finished or stopped, whatever stopped it, the user's answer included, as your next message with text. Each follow-up was gathered when you kept it (see "Follow-ups"), so run no search and write nothing about the follow-ups before the report. With follow-ups kept, the end of the run goes in this order: this report, then the **Offer** step's re-check, with tool calls and no text, then its first question, with no text of yours between the report and that question.

**The report is a message of its own, with no tool call in it.** A harness can take text written beside a tool call for reasoning and show the user one line of it: the report is then lost, though you wrote it. But a message with no tool call ends your turn, and under `claude -p` the run, unless a background command is running. So with follow-ups to ask about, when your harness notifies you when a background command exits, first run `sleep 20` in the background, with no text (in Claude Code, with the Bash tool's `run_in_background`), then write the report alone, and at the notification start **Offer**, or go on from where you were when you recover a missing report. In any other harness, or when the `sleep` can't start, put your next tool call in the report's message, after it.

Write the report in full: a message after the questions never replaces it or shortens it to a summary. With no follow-ups, or when you know before it that no one can answer the questions (see **Offer**), the report is your last message.

Start with the version of the loop that ran, from the version check before the first ticket: the running version whenever you read it, plus the latest release and the update command when it is older, and what couldn't be read and why. A retro then knows which loop ran. Next to it, the result of the Base CI check before the first ticket: green, no runs, skipped (`Base CI: none`), flaky, or red. Flaky and red give the failed jobs as the Base CI results below do, and red gives the user's **Go on** with the known failures it recorded, or the stop.

Per ticket in the set: **merged** (PR link, its Base CI result, whether the user approved a merge the harness refused, the exact **After merge** command for a cleanup the harness refused, the command and its output for a cleanup that failed, and the `worktree rm` command for any removal the harness refused), **stopped** (step, evidence, what the user needs to do), or **not started** (the blockers holding it, in flight with its signals: the linked worktree's path and branch, the open PR's link, or the assignee's login, the failed provenance check, a stop to update an older version, a stop on a red base branch, or a merge before it whose Base CI went red). For a merged or stopped ticket, also list each follow-up sent back at step 3 and how it was resolved: fixed, kept as pre-existing with the worker's reason, or unresolved because the loop stopped. Whether each kept follow-up was opened, folded or skipped comes after the report, at the **Link** step of "Follow-ups".

A merged ticket's Base CI result is one of:

- **green**, with the run links;
- **flaky**, with each flaky job, the links to both its attempts, and its result in the previous push run, plus the known failures that failed beside it, if any. Say that the loop went on, and that each flaky job is offered as a follow-up after the report;
- **red**, with the failed jobs and the run links, each marked new or known failure, and a job that didn't end `failure` or `timed_out` with its conclusion, such as `cancelled`, as step 8 of "Before the first ticket" names it. For each new one, give its facts from step 8 of "Before the first ticket": the commit, each attempt's result with its link, and its result in the previous push run. A new one that passed on the rerun is a flaky job: mark it so, and say it is offered as a follow-up after the report. Only for a new one that failed again on the rerun, or whose run couldn't be rerun, say that the loop stopped there and that the PR stays merged, for the user to fix the base branch or revert the merge. With known failures only, say that the loop went on;
- **no run**: no push run was listed within 2 minutes of the merge. Say that `Base CI: none` in `shipping.md`, or running `setup-ship-tickets` again, removes that wait when the repo runs no CI on push to the base branch;
- **skipped**: `Base CI: none`.

When the run had known failures, say that those jobs were already failing on the base branch before the first ticket, and that a ticket's new breakage of the same job can't be told apart from them.

A Base CI result gives facts, never causes, as step 8 of "Before the first ticket" says: no guess at why a job failed, and no link between a failure and a PR or ticket beyond the commit it ran on.

If the harness refused a cleanup, also say that turning on GitHub's "Automatically delete head branches" setting and running `setup-ship-tickets` again removes the step: GitHub then deletes the branch on merge, and **After merge** becomes "nothing".

If at least one ticket found its remote branch already gone at step 7, say once for the run, not once per ticket, that `shipping.md`'s **After merge** deletes a branch that GitHub's "Automatically delete head branches" setting already deletes, and that running `setup-ship-tickets` again sets **After merge** to "nothing". This is a note: the step counted as done, and nothing failed.

Trouble with the loop itself, such as a worker that failed or a tool the harness refused, goes in this report, never in the follow-ups.

## Follow-ups

Handle each follow-up in two parts. **Gather** runs during the loop, when you keep the follow-up with its ticket. The rest runs once the loop has finished or stopped, once for the whole run, after the final report (see "Final report"): **Offer**, **Open**, **Fold** and **Link**. With questions to ask, the end of the run is the report, then the Offer step's re-check with no text, then the questions. With no follow-up kept, skip the end-of-run steps: the final report is your last message.

1. **Gather**, when you keep the follow-up: at step 3, right after the file check for one that names only files the branch didn't change, and once the reply is accepted for one the worker showed was already there; at step 5, or at step 6 after **Request changes**, once you accept the fix worker, for each of its follow-ups; at step 8, or at step 8 of "Before the first ticket", for each flaky job, once its rerun has passed. Run it with tool calls and no text of its own: the user sees what it found only in the follow-up's question, after the final report. Keep its result with the follow-up for the Offer question: its matches, its chain note, its suggested role, whether its ticket came from a follow-up, and the recommended option with the reason. Look for three kinds of match, and drop no follow-up: the user decides.
   - **Possible duplicates.** Search the open issues by the key words of its title, such as `gh issue list --state open --search "<key words of its title>" --json number,title --limit 5`, and mark each issue that looks like the same work as "possible duplicate of #x".
   - **Same code.** For each file the follow-up names, search the issues whose body names its path, open or closed in the last 14 days: `gh issue list --state open --search '"<path>" in:body' --json number,title,state --limit 10`, and the same with `--state closed` and `closed:>=<date 14 days ago>` added to the search. The ticket the follow-up came from is a match too when the follow-up names a file its branch changed (`gh pr diff <pr> --name-only` once the ticket has a PR, or the list from step 3's file check before it). A path is coarse on a large file: when the follow-up names functions, rank first the issues that also name one, and drop the hits that are about other code in the file. Mark each match you keep as "same code as #x", with its state. An issue that is both kinds of match is shown once, as a possible duplicate, and still counts as a same-code match below. A follow-up with two or more same-code matches, open or closed, gets a **chain note**: this code has a chain of issues, and one issue about the code's contract may serve better than another symptom.
   - **Same parent.** When the ticket the follow-up came from has a parent issue, an open sub-issue of that parent about the part of the product the follow-up is about is a match, even when it names no file. Mark it as "same part as #x", unless it is already one of the matches above. It isn't a same-code match, so it never counts for the chain note. List the sub-issues once per ticket, leaving out the ticket itself and those of another repo; `"parent":null` means there is nothing to look for:

     ```text
     gh api graphql -F owner='{owner}' -F repo='{repo}' -F number=<n> -f query='query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) { issue(number: $number) { parent { number subIssues(first: 100) { nodes { number title state repository { nameWithOwner } } } } } } }'
     ```

   Then suggest a **triage role** for the follow-up. Run `git fetch origin` and read the code it names on `origin/<base>`, as it stands then, without running anything: no tests, builds or scripts. Suggest one role:
   - `ready-for-agent`: the problem is still there, the desired behavior is clear without a design or product decision, the scope is contained, and it has no possible duplicate and no chain of same-code issues.
   - `ready-for-human`: an agent can't do it, such as work that needs credentials, an external dashboard or manual testing.
   - `needs-triage`: everything else, including any doubt.

   Only these three roles are ever suggested or offered, and only a role whose label is an exact line of `gh label list --limit 1000 --json name --jq '.[].name'`: an unused role, or one whose label the repo lacks, is **not on offer**. Run that listing once for the run, the first time a Gather needs it, and reuse its result. Suggest the role that fits best among those on offer.

   A **flaky job** is a follow-up you found yourself, not a worker. Its title names the job, such as "Flaky Base CI job: CI / test (ubuntu, 2.30)", and what it saw is the commit and the links to both attempts. It names no file, so its Gather searches only for possible duplicates, by its title, and reads no code: suggest `ready-for-agent`, or `needs-triage` when the search found a possible duplicate. It came from the ticket whose merge it showed on, or from the Base CI check before the first ticket.

   Then decide whether the follow-up is **worth an issue**:
   - It is when what the worker saw shows a failure someone can hit: a wrong result, even one that only looks off, a crash, lost data, a security hole, an instruction in the docs that doesn't work, or a job that fails. "Could be a problem" shows none.
   - A cleanup, a rename, a refactor, a missing test with no failure behind it, or an optional improvement isn't.
   - **A follow-up of a follow-up** has a stricter rule. Read the body of the ticket it came from, `gh issue view <n> --json body --jq .body`: a line that starts with `Found while shipping #` or `Found in Base CI on`, which **Open** ends its issues with, means that ticket was itself opened from a follow-up. Without that line, the ticket counts as any other. Keep with the follow-up that its ticket came from one, for its question to say so. Then only a failure worse than cosmetic is worth an issue: a wrong result, a crash, lost data, a security hole or a job that fails, not output that only looks off, nor an instruction in the docs that doesn't work.
   - Work the user asked for themselves, in the notes of a **Request changes**, and a flaky job are always worth an issue, whatever the rules above say. What else the fix worker found while it worked on those notes isn't work the user asked for.

   Last, decide the **recommended option**, the first of these that applies, with its reason in one line:
   1. The problem no longer shows on `origin/<base>`, for instance because another ticket of the run changed that code: **Skip**, and the reason says so.
   2. The follow-up isn't worth an issue: **Skip**. The reason is what it lacks, such as "a rename, with no failure behind it".
   3. An open match of any kind is really about the follow-up's work, code or part of the product, not only about the same file, and isn't in flight: **Fold** into it. The reason is what that issue already covers. A match is in flight by the signals of step 1 (Pick) under "For each ticket", and here this run's own work counts too, such as the worktree and PR of the ticket it stopped at. The worker of an issue in flight has already read it, so a comment there would be lost when the issue closes.
   4. Otherwise, open it as the suggested role's label. The reason is the failure it shows, or that the user asked for it, and why the role fits.
2. **Offer**, only once the final report is written, however the loop ended: in full, in a message the user can see, sent the way "Final report" says. Your reasoning, a line of narration or a word that the loop stopped isn't the report, and neither is one written beside a tool call where it should have been a message of its own. Check for it before the re-check's first tool call, and write it now if it is missing.

   **A missing report** found at any later point, before the first question, between two or after the last, is recovered: your next message with text is the report, in full and sent the way "Final report" says, before you ask another question, open or fold anything, or write the **Link** list. When only that list is left, it goes in the same message, after the report. Go on from where you were, and never repeat a question already answered.

   Then the **re-check**, with tool calls and no text. Merge the follow-ups from this run that describe the same work into one, without new searches: it keeps every ticket it came from and the union of their matches, and gets the chain note when that union has two or more same-code matches. It is a follow-up of a follow-up only when every ticket it came from was opened from one, and it is work the user asked for when any of those merged into it is. Two flaky jobs that name the same job are the same work. Then run `git fetch origin` once and read again the code each follow-up names on `origin/<base>`, as it stands after the run's merges, without running anything; a flaky job names none, so it keeps the role its Gather suggested. When that code, or a merge of follow-ups, changes the role that fits, suggest the new one: a merged follow-up that gets the chain note is no longer `ready-for-agent`. Read again the state of each match that was open, and whether it is in flight: the run may have closed it since. Then decide again whether it is worth an issue and which option to recommend, by the rules in **Gather**.

   Then ask about each follow-up on its own: one structured question per follow-up, one tool call each, one after the other. Ask the first one right after the re-check, with no text of yours between the final report and it, as "Final report" says. Show no list of all of them first and offer no shortcut before the questions, such as acting on all or none. The user may see only the question, so each one stands on its own: the follow-up's title, what the worker saw and where (for a flaky job, the commit and the links to both attempts), the ticket or tickets it came from, saying which of them were themselves opened from a follow-up, or the check before the first ticket, its possible duplicates, its same-code matches with their state, its same-parent matches, the chain note when it has one, the suggested role, and the recommended option with its reason in one line, whichever it is.

   Offer at most four options: the recommended one first, then the others in this order:
   1. Open as the suggested role's label.
   2. Open as the label of the next most plausible role on offer.
   3. Fold into #x, only when the follow-up has an open match, of any kind. A closed issue is never on offer. One in flight is, and the option says so, with its signals. With several, the option names the closest one: those not in flight come first, and among them possible duplicates, then same-code matches, then same-parent ones. If the user picks it, a second question asks which of them to fold into, one option per open match in that order, up to four. With none, the third role's label takes this slot, when it is on offer.
   4. Skip.

   An open option shows the repo's label, with the role in brackets when they differ: "Open as `agent-ready` (ready-for-agent)". When none of the three roles is on offer, a single "Open without a label" option replaces the open options.

   Ask every question, and wait for each answer, before you open or fold anything, even with Merge approval `auto`: that covers merges only.

   If no one can answer ("When no one can answer" above), end your last message, the one with the final report, with each follow-up as its question would show it, its recommended option and the reason included, and open and fold none, not even for a question answered before. When you learn it only from a question, with the report already written, your last message is that list alone. When you know this before the report, as with no structured question tool, run no re-check, since no tool call runs between the loop's end and the report: show each follow-up as its Gather left it, merged as the re-check says, and decide its recommended option again only from what the run already told you, such as a match it shipped since, which is closed, or one it stopped at, which is in flight.
3. **Open.** For each follow-up the user chose to open, write its body with your file-writing tool, outside the repo, by the role the user chose:
   - `needs-triage`, or "Open without a label": two sections, `## What happened`, what the worker saw, and `## Where`, the files or lines it named. The body describes the problem as the worker saw it: the fix and its scope are for triage to set, since the agent that ships the issue later reads any limit written here as a fence.
   - `ready-for-agent`: the same two sections, then an `## Agent Brief` section, the contract the agent that ships the issue works from. The user's answer is the triage, so this brief sets the fix and its scope. Write it as below, adapted from the `AGENT-BRIEF.md` of Matt Pocock's `triage` skill.
   - `ready-for-human`: the same as `ready-for-agent`, and the brief also says why an agent can't do it.

   An Agent Brief has these fields, each a bold label followed by its text:

   - **Category:** `bug` or `enhancement`.
   - **Summary:** what needs to happen, in one line.
   - **Current behavior:** what happens now: the broken behavior for a bug, the status quo for an enhancement.
   - **Desired behavior:** what should happen once the work is done, edge cases and error conditions included.
   - **Key interfaces:** the types, function signatures and config shapes that change, and how.
   - **Acceptance criteria:** a `- [ ]` list of concrete criteria, each one testable on its own.
   - **Out of scope:** what the issue must not change, such as adjacent features that seem related.

   The issue may wait for weeks while the code changes, so the brief names interfaces and behavior, never file paths or line numbers: those go stale, and `## Where` already gives them as the worker saw them. It says what the code should do, not how to change it: the agent explores the code afresh and makes its own implementation choices.

   A flaky job's `## What happened` gives the commit, each attempt's result with its link, and the job's result in the previous push run, and its `## Where` names the job by its workflow and job. Like every Base CI fact, it states no cause. Opened as `ready-for-agent`, its brief asks the agent to find why the job fails on some runs only and make it deterministic:

   - **Category:** `bug`.
   - **Summary:** find why the job fails on some runs only and make it deterministic.
   - **Current behavior:** the job failed on a commit and passed when run again on the same commit, as `## What happened` shows.
   - **Desired behavior:** the agent reproduces the failure by repeating the test or the job, names its cause, then fixes it in the test or the code, wherever the cause is. If the cause lies outside the repo, such as the runner or a GitHub service, it changes no code and says so on the issue.
   - **Key interfaces:** the job and the tests it runs.
   - **Acceptance criteria:** `- [ ] The PR names the cause.` and `- [ ] The affected test passes on repeated runs.`
   - **Out of scope:** hiding the failure, such as by retrying or skipping the test, instead of fixing its cause.

   Its last line is `Found while shipping #<n> (PR #<pr>)`, or `Found while shipping #<n>` when that ticket stopped before its PR. A follow-up merged from several tickets gets one such line per ticket. A flaky job from the check before the first ticket gets `Found in Base CI on <base> before the first ticket` instead. Open it with `gh issue create --title "<title>" --body-file <file> --label <label of the chosen role>`, leaving out `--label` for "Open without a label".
4. **Fold.** For each follow-up the user folded into #x, write the body as a `needs-triage` body at **Open**, sections and last lines alike, and post it as one comment on #x: `gh issue comment <x> --body-file <file>`. Leave the body and labels of #x as they are, since triage may have written them, and open no issue for it.
5. **Link.** Once you have opened and folded them all, check that you wrote the final report: if you didn't, this message starts with it, as **Offer** says for a missing report. Then list per ticket each follow-up the user acted on: opened as #x with its label, with the issue's link, or folded into #x, with the comment's link, which `gh issue comment` prints. Then list each follow-up the user skipped, in one line of its own, so that skipping it loses nothing: `- <title>: <what was seen and where>`, with the title as its question gave it. When the user skipped them all, that is the only list. With the report written before, the message has nothing else: the report already told the run.

## Specs

Each spec meets Orca's task-spec contract: Target, Change, Constraints, Ownership, Observable acceptance. Fill the `<placeholders>` and send the rest as written.

<!-- Maintainers: before editing this spec, read https://github.com/samfaina/agent-skills/blob/main/docs/adr/0004-the-implement-spec-copies-matts-implement-skill.md -->

### Implement spec

```text
Target: GitHub issue #<n> in <owner>/<repo>, worked in this worktree on branch <branch>.

Change: build what the ticket asks. Read it first with `gh issue view <n> --comments`, plus any spec or parent issue it links. Then:
- Build test-first: call the Skill tool with `tdd` (in Claude Code, `mattpocock-skills:tdd`), at the seams the ticket or its spec names.
- Run typechecking and single test files as you go, and the full test suite once at the end.
- Commit to the current branch.
- Review your diff: call the Skill tool with `code-review` (in Claude Code, `mattpocock-skills:code-review`, not its built-in `code-review`), against `origin/<base>` with issue #<n> as the spec, and fix what it finds. A finding about code your diff introduced is part of #<n>, even when the fix changes another file or takes more than the ticket names: fix it now rather than defer it. Commit the fixes on top of the commits you reviewed.
- Settle with `worker_done`. In its summary, list your follow-ups: work in this repo that was already wrong on `origin/<base>` before your first commit, such as a bug you saw in passing outside #<n>. Write a `follow-ups:` line with one line under it per follow-up, `- <title>: <what you saw and where>`, naming each file involved by its path from the repo root, or write `follow-ups: none`. The coordinator sends back any follow-up that names a file your branch changed, or no file. Trouble with your own job, such as a tool that failed, is not a follow-up: report it in the summary as usual. Put the block just before the two lines that end the summary: `tdd:` followed by the folder that holds the SKILL.md of the `tdd` you loaded, and `code-review:` followed by that of the `code-review`. Give each folder as your harness reported it when the skill loaded, or else the folder of the SKILL.md you read.

If `tdd` or `code-review` is not available to you, stop, and settle with `--outcome failed`, naming the missing skill.

Constraints: follow the repo's agent instruction files (AGENTS.md, CLAUDE.md and the like) and the docs they point to. Keep the commits local: another worker pushes the branch and opens the PR. Change files with your file-editing tool (Edit or Write in Claude Code), never with shell scripts, heredocs or redirections: no one is at your terminal to answer the permission prompt those can raise, so it waits, then refuses. Send every `worker_done` summary with `--body-file`: write it to `.worker-done.md` at the root of this worktree with your file-writing tool, replacing any copy there, and pass the file's absolute path. Never pass a summary with `--body`: a shell rewrites the backslashes, quotes and `$` in an argument, which garbles a Windows path. Leave the file in place after the send and never commit it: the coordinator deletes it.

Ownership: this worktree and its branch.

Observable acceptance: every acceptance criterion in #<n> is met, the full test suite passes, and the work is committed with a clean working tree. Every worker_done summary ends with the `tdd:` and `code-review:` lines, the one you send again after the coordinator sends follow-ups back included.
```

### PR spec

```text
Target: branch <branch> in this worktree, which implements issue #<n>.

Change: push the branch with `git push -u origin HEAD` and open a new PR against <base> with `gh pr create --body-file .pr-body.md`. Write the title and body as docs/agents/shipping.md describes, working from the commits (`git log origin/<base>..HEAD`), the diff and issue #<n>. The body ends with `Closes #<n>`. Write the body to `.pr-body.md` at the root of this worktree with your file-writing tool, so that no shell rewrites its backticks, quotes or `$`, and delete it once `gh pr create` has run. Never commit it.

Constraints: publish the code exactly as committed. Open the PR even if `gh pr view` or `gh pr list` finds one for this branch: a merged or closed PR from an earlier branch with the same name is not this ticket's. Take the URL from the output of `gh pr create`. Never force-push, with `--force`, `--force-with-lease` or a `+` refspec: a remote branch with this name may hold someone else's work, such as an open PR. If the remote rejects the push, or `gh pr create` says this branch already has an open PR, stop and settle with `--outcome failed`, naming the branch and quoting the error. Send every `worker_done` summary with `--body-file`: write it to `.worker-done.md` at the root of this worktree with your file-writing tool, replacing any copy there, and pass the file's absolute path. Never pass a summary with `--body`: a shell rewrites the backslashes, quotes and `$` in an argument, which garbles a Windows path. Leave the file in place after the send and never commit it: the coordinator deletes it.

Ownership: the branch on the remote and its PR.

Observable acceptance: the PR is open against <base>, `.pr-body.md` is deleted, and the working tree is clean. Put the PR's URL in the worker_done summary.
```

### Fix spec

```text
Target: PR #<pr> (branch <branch>, issue #<n>) in this worktree.

Reason: <reason>

Change: fix what the reason describes, run the checks it concerns locally, commit, and push. For a CI failure, find it with `gh pr checks <pr>` and `gh run view <run-id> --log-failed`, and reproduce it with the commands in the repo's CI workflow. A problem you find in code this branch introduced is part of issue #<n>: fix it before you push. Then settle with `worker_done`, and in its summary list your follow-ups: work the reason asks for outside the scope of issue #<n>, and work in this repo that was already wrong on `origin/<base>` before the branch's first commit. Write a `follow-ups:` line with one line under it per follow-up, `- <title>: <what you saw and where>`, naming each file involved by its path from the repo root, or write `follow-ups: none`. Trouble with your own job, such as a tool that failed, is not a follow-up: report it in the summary as usual.

Constraints: stay within the scope of issue #<n>. When the reason, from CI or from the user's notes, asks for something outside that scope, don't do it: report it as a follow-up. Never force-push, with `--force`, `--force-with-lease` or a `+` refspec, and never rewrite commits already pushed: the PR's history stays as reviewed. If the remote rejects the push because the branch has commits you don't, bring them in with `git pull --rebase`, which replays only your unpushed commits, check again, and push. If that conflicts or the push is still rejected, stop and settle with `--outcome failed`, quoting the error. Change files with your file-editing tool (Edit or Write in Claude Code), never with shell scripts, heredocs or redirections: no one is at your terminal to answer the permission prompt those can raise, so it waits, then refuses. Send every `worker_done` summary with `--body-file`: write it to `.worker-done.md` at the root of this worktree with your file-writing tool, replacing any copy there, and pass the file's absolute path. Never pass a summary with `--body`: a shell rewrites the backslashes, quotes and `$` in an argument, which garbles a Windows path. Leave the file in place after the send and never commit it: the coordinator deletes it.

Ownership: this branch.

Observable acceptance: the checks named in the reason pass locally and the fix is pushed.
```

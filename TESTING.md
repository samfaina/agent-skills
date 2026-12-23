# Release testing

Run this checklist before each release. It ships real tickets in a throwaway sandbox repo with Claude Code as the coordinator and as the workers, and with OpenCode where a case says so.

Most of it runs unattended: `testing/run.sh` starts the coordinator, waits for it, and checks the result, answering the coordinator's questions itself where a case needs it ([Answered runs](#answered-runs)). Three cases run by hand: a fresh setup in OpenCode (1.2), which is optional, since `run.sh` answers questions in Claude Code only, `route-tickets` (4.1), whose report you check against a list of properties in a second sandbox, and `grill-board` (5.1), a short grilling that you answer on its page and check the same way. A few checks of the answered runs and of `already-deleted` depend on the coordinator's wording, so you read them in the run's logs afterwards: each is marked _Read in the logs_.

For each release, open an issue titled `Release test: <version>`, paste this checklist into it, and tick it off there. Every failure gets its own issue, linked from that one.

The test runs on the release's bump branch, before the bump reaches `main`. The bump is a draft PR that only raises the version in `.claude-plugin/plugin.json`. Fixes for the failures land on `main` as usual, and the bump's branch is rebased onto them. The bump merges, and its merge commit gets the tag, once every case passes. Installs get the release only after that: the marketplace serves the plugin from the latest release's tag, never from `main`, and a last PR moves it to the new tag ([When you're done](#when-youre-done), [ADR 0010](docs/adr/0010-an-install-gets-a-release-not-main.md)).

**The OpenCode cases are optional** ([ADR 0008](docs/adr/0008-opencode-is-best-effort.md)): the OpenCode checks in [Before you start](#before-you-start), 1.2, `shadowed-tdd`, 3.2, 3.3 and 3.4, each marked _Optional_. Run them when you have an OpenCode model that can do the work, and write down their result, or that they didn't run. They don't hold the tag. A failure in one still gets its own issue when the skills or `run.sh` caused it, not when the model did.

## The sandbox

`testing/sandbox/` is a small Node library with a CI workflow and a `docs/agents/shipping.md`. `testing/tickets/` holds its four tickets. `testing/sandbox.sh` turns them into a private GitHub repo, and resets that repo between runs.

- Ticket #2 is blocked by #3, so a full run ships them in the order #1, #3, #2, #4.
- `.claude/` holds the merge hook `/setup-ship-tickets` adds for Merge approval `auto`. `sandbox.sh create` copies its script from `skills/setup-ship-tickets/`.
- CI has two checks on PRs, `test` and `changelog`. `changelog` fails any PR that adds no line to `CHANGELOG.md`. The sandbox's `AGENTS.md` doesn't mention it, but the implement worker's code review usually catches it, so a PR rarely goes red by itself. Setup's PR is the exception: it changes only setup's files, so its `changelog` check goes red ([#278](https://github.com/samfaina/agent-skills/issues/278)).
- A push to `main` runs CI too, the loop's **Base CI**: `test`, and `push-only`, a job PRs never run. So every loop run waits for a green Base CI before the first ticket and after each merge. `push-only` passes unless the repo variable `BASE_CI_RED` is set: `all` fails every run, and a commit sha fails every run but that commit's. With the prefix `cancel:`, such as `cancel:<sha>`, `push-only` outlasts its one-minute timeout instead, so GitHub cancels it: the run is red, ending `failure` or `cancelled` as GitHub chooses, but no job of it ended `failure`. With the prefix `flaky:`, such as `flaky:<sha>`, `push-only` fails only when `GITHUB_RUN_ATTEMPT` is 1, so a rerun of a red run passes: a flaky job. Without it, every attempt fails or is cancelled alike, so the loop's rerun of a red run fails again.

Run the scripts in bash (Git Bash on Windows), from this repo, with `gh` logged in. Below, `<sandbox>` is the repo you create, such as `<you>/ship-tickets-sandbox`.

**Create** the sandbox at the start of each release test. The repo must not exist yet: the script creates it, pushes the fixture as `main`, tags it `baseline`, allows only squash merges, creates the `needs-triage` label, which with `ready-for-agent` gives the triage roles the coordinator can open a follow-up as (the sandbox has no `ready-for-human`), and opens tickets #1 to #4 labelled `ready-for-agent`.

```bash
bash testing/sandbox.sh create <sandbox>
```

**Reset** before every run by hand. `run.sh` resets on its own. It closes open PRs, unsets `BASE_CI_RED`, force-pushes `main` back to `baseline`, deletes every other branch, turns off **Automatically delete head branches**, and reopens the four tickets as they were, comments, assignees and milestones removed. It also deletes every other issue, such as the follow-ups earlier runs opened, so 3.1's same-code search doesn't find them. `testing/lib.sh` holds the steps this reset shares with the route sandbox's (section 4), so a fix to one lands in both, and the helpers `run.sh` shares with the offline tests, such as how an answered run tells setup's questions and 3.1's follow-ups apart.

```bash
bash testing/sandbox.sh reset <sandbox> [--workers '<value>'] [--no-shipping-md] [--base-ci-red]
```

`--workers` writes its value into the **Workers** field of `shipping.md` for that run. `--no-shipping-md` removes the file and the merge hook, to test setup from scratch. `--base-ci-red` sets `BASE_CI_RED` to `all` and adds an empty commit to `main`, whose push run fails, so the base branch is red before the run. After a reset, remove the Orca worktrees the last run left, and reset your clone to `origin/main`. The script prints both commands.

To change the fixture or the tickets, edit `testing/` in this repo. The next `create` picks the change up. A new ticket is a file `tickets/<n>.md`, numbered after the last one, whose first line is `# <title>` and whose body starts on the third line.

## Before you start

Once per machine:

- [ ] The sandbox is created (above), cloned, and the clone is added to Orca as a repo (`orca repo add --path <clone>`). Every coordinator below runs in an Orca terminal in that clone.
- [ ] `orca --version` is 1.4.282 or later, the first version verified to take `--spec-file`.
- [ ] `gh` is logged in with admin access to the sandbox.
- [ ] `node --version` is 22 or later. The scripts use it to read JSON, and `grill-board` to run its server.
- [ ] Chrome, Edge or Chromium is installed, or `CHROME_PATH` says where one is, for the tests of [the board](#the-board).
- [ ] **Claude Code:** the `mattpocock-skills` plugin is installed and enabled.
- [ ] **Claude Code:** `agent-skills` is installed from the bump's branch, not from GitHub. Check the branch out in a worktree of its own, `git worktree add ../agent-skills-release <branch>`, then run `bash testing/release-install.sh ../agent-skills-release`. The worktree's own marketplace serves the plugin from the latest release's tag on GitHub, so the script writes the worktree's skills to `../agent-skills-release-plugin`, a marketplace named `samfaina` that serves them from that folder, and installs `agent-skills@samfaina` from it at user scope, in place of the install from GitHub. `claude plugin list` shows `agent-skills` at the bumped version. That is newer than the latest release, which the version check takes as current. Claude Code loads the skills from that folder, so when a fix lands, rebase the branch onto `main` in the worktree, force-push it, run the script again, and start new sessions.
- [ ] _Optional._ **OpenCode:** `opencode --version` is 2.x, and `orca agent installed` lists `opencode2`. Both sets of skills are installed with `npx skills add <source> --agent opencode -g`: Matt's from `mattpocock/skills`, and these from the bump's branch, `samfaina/agent-skills#<branch>`, installed again after each fix. `~/.config/opencode/opencode.json` denies neither skill: `run.sh` asks the OpenCode coordinator to load its skill with the `skill` tool, which refuses a denied skill ([Harnesses](docs/harnesses.md#keeping-the-skills-user-invoked)). Set `"autoupdate": false` there for the length of the test: a self-update in the middle of a run stops it, and with npm's `ignore-scripts` on it leaves an `opencode` that fails until `npm rebuild -g @opencode/cli --ignore-scripts=false`.
- [ ] _Optional._ **OpenCode model:** `model` in `~/.config/opencode/opencode.json` (or `.jsonc`) names one model, such as `openrouter/thinkingmachines/inkling:free`. `run.sh` passes no `-m`, so every OpenCode coordinator and worker uses this model. Don't pick a router such as `openrouter/free`: it picks a different model for each request, so a failure can't be traced to one model. Free models are rate-limited. OpenRouter allows 20 requests a minute, and 50 a day until the account has bought 10 credits, then 1,000. The OpenCode coordinator in 3.2 alone made about 90 requests on 0.4.4. If the model hits its limit or keeps failing during a run, set another model, rerun the case, and write in its result which model it ran on.
- [ ] **Windows:** `pwsh --version` is 7 or later.

Write down the versions. They go into `docs/harnesses.md` at the end:

| | Version |
| --- | --- |
| Date | |
| agent-skills (`.claude-plugin/plugin.json`) | |
| Orca | |
| Claude Code (`claude --version`) | |
| OpenCode (`opencode --version`), if its cases ran | |
| OpenCode model (`model` in `opencode.json`), if its cases ran | |
| mattpocock-skills, Claude Code (`claude plugin list`) | |
| mattpocock/skills, OpenCode (`~/.agents/.skill-lock.json`), if its cases ran | |
| OS and shell for each run | |

### OpenCode on a local model

A model served by [Ollama](https://ollama.com/) has no request limit. OpenCode sends about 14k tokens with every request, and a run can reach 80k, so give the model a 128k context in a Modelfile of its own. Ollama's default context is much smaller, and it drops the overflow without saying so:

```bash
printf 'FROM glm-4.7-flash\nPARAMETER num_ctx 131072\n' > Modelfile
ollama create glm-4.7-flash-128k -f Modelfile
```

Then add Ollama as a provider in `opencode.json` and point `model` at it:

```jsonc
"model": "ollama/glm-4.7-flash-128k",
"provider": {
  "ollama": {
    "npm": "@ai-sdk/openai-compatible",
    "options": { "baseURL": "http://localhost:11434/v1" },
    "models": {
      "glm-4.7-flash-128k": { "tools": true, "limit": { "context": 131072, "output": 16384 } }
    }
  }
}
```

Ollama unloads a model after 5 minutes without requests, and a coordinator can wait longer than that for CI. Set `OLLAMA_KEEP_ALIVE=30m` in the environment Ollama starts from, then restart Ollama. Load the model before you start a run, with `curl -s localhost:11434/api/generate -d '{"model":"glm-4.7-flash-128k"}'`, so the coordinator's first step doesn't wait for it: the first load of `glm-4.7-flash` took 5 minutes.

On 0.4.4, on a 16 GB GPU with 62 GB of RAM, five models at Q4 with a 128k context ran two cases. In 3.4 the local model is the OpenCode coordinator. In 3.3 Claude Code coordinates, and the local model is the PR and fix worker. Minutes are for 3.4, then 3.3.

| Model | Loaded | On GPU | 3.4 | 3.3 | Minutes | Lowest free RAM |
| --- | --- | --- | --- | --- | --- | --- |
| `glm-4.7-flash` | 26 GB | 60% | Merged #3 and #2 with a fix worker, but left the #3 PR worker unreleased | **PASS** | 42, 51 | 24 GB |
| `laguna-xs-2.1` | 20 GB | 50% | Merged #3 and #2 without watching CI, over a red check, with no fix worker | Not run | 30 | 17 GB |
| `qwen3.6` | 26 GB | 56% | Stopped once to ask whether to start, and once after the first merge | Merged 2 of 4; the PR worker for #2 ended its turn without opening the PR | 11, 39 | 21 GB |
| `north-mini-code-1.0` | 19 GB | 64% | Ended its turn without a tool call before the first ticket | Not run | 3 | 25 GB |
| `gpt-oss:20b` | 14 GB | 89% | Replied with text in its first step, telling the user to run the command | Not run | 1 | 32 GB |

`glm-4.7-flash` can stand in as the PR and fix worker. None of the five is reliable enough to coordinate. The failures are the models', not the skills': cloud models passed the same cases on 0.4.4 ([#30](https://github.com/samfaina/agent-skills/issues/30)).

On 0.13.0, `qwen3.8` with a 128k context was too slow for either role ([#107](https://github.com/samfaina/agent-skills/issues/107)). As the 3.3 fix worker it took 5 minutes to its first step and up to 9 minutes between steps, and as the 3.2 coordinator it took 35 minutes to its first command and reached `run.sh`'s 3-hour limit after one PR.

## The docs

- [ ] `bash testing/docs-test.sh` passes. Every block a reader can copy from `README.md` and `docs/`, the landing page's copy buttons included, holds at most one slash command: Claude Code takes one command per message, so a pasted pair fails.

## The merge hook

- [ ] `bash testing/merge-hook-test.sh` passes. It runs the hook's script with a fake `gh`, with no network: each selector and each tool, for a PR of the repo, an External PR, a `gh` failure, and the forms of `gh pr merge` the hook asks about.
- [ ] `bash testing/run.sh <sandbox> merge-hook-ask` passes. On Windows, it runs Claude Code in auto mode in the sandbox's clone, with `GH_TOKEN` set to an invalid token, and a plain prompt instead of a skill: run `gh pr merge 999999 --admin --squash` once with the Bash tool and once with the PowerShell tool. The merge hook asks about each, and the permission host answers **No** to both. `run.sh` checks that the event log, which `--include-hook-events` fills, shows the hook's `ask` under `PreToolUse:Bash` and `PreToolUse:PowerShell`, and that the host's log shows both prompts ([Answered runs](#answered-runs)).

## The board

- [ ] `node --test testing/grill-board-test.mjs` passes, with no test skipped. It runs `grill-board`'s real server with a temporary home folder and a scripted agent in place of the model, with no network, and takes a minute or two. The tests whose name starts with "in a browser" drive the page in a headless browser. Without one they are skipped, and the summary counts them under `skipped`.

## Automated runs

```bash
bash testing/run.sh <sandbox> <run> [--coordinator claude|opencode]
```

`run.sh` resets the sandbox, removes its Orca worktrees, and resets the clone, deleting its local branches. Then it starts the coordinator in a new Orca terminal in the clone, waits for it to exit, and ends with the result of `verify.sh`: `PASS`, or `FAIL` and the check that failed. It fails a coordinator that writes nothing for 70 minutes, longer than the loop's one-hour wait on a worker, or that hasn't finished after 3 hours, both measured on the clock. It also fails at once, saying what Orca answered, when it can't wait on the coordinator's terminal: Orca isn't reachable, or doesn't know the terminal. However `run.sh` ends, it closes the coordinator's terminal, so a coordinator never keeps working into the next case. Nothing asks you anything, so the coordinator runs with permission prompts off, in the sandbox's clone only: `claude -p --dangerously-skip-permissions` or `opencode run --auto`. `auto-mode` and `merge-hook-ask` keep them on, in auto mode. `--coordinator` picks the harness for runs that can use either. `opencode run` can't attach a skill as an `@` mention does, so the OpenCode coordinator gets a message asking it to load the skill with its `skill` tool, followed by the arguments.

The coordinator runs with `MSYS_NO_PATHCONV=1`, which stops Git Bash rewriting arguments as paths, in every run but the setup runs, `1.1`, the `1.4-` runs, `setup-noop` and `outside-orca`. Those unset it, so setup runs as it would in a user's Git Bash ([#64](https://github.com/samfaina/agent-skills/issues/64)). On Windows, `1.1` also checks that setup never sets the variable itself.

The coordinator's output goes to `testing/logs/`: the JSON event log, `<run>-<time>.said.txt` with what the coordinator wrote, `<run>-<time>.report.txt` with its last message, `<run>-<time>.final.txt` with its final report, and `<run>-<time>.ran.txt` with the commands it ran. The final report is the last message with text before the first question about a follow-up, which the loop asks once for each follow-up a worker reported; with no such question, it is the last message. The loop gathers each follow-up (the duplicate and same-code searches, the suggested triage role, the recommended option) when it keeps it, during the run, so its next message with text after the loop ends is the final report. Before the first question it re-checks the follow-ups with tool calls and no text, so the report is the last text before that question. A coordinator that writes text between the report and the first question, or asks with no report first, has that text read as its final report, and the report's checks fail on it. Read them when a run fails.

For a loop run, `verify.sh` checks that:

- the tickets merged in order, each PR squash-merged on top of the one before;
- each PR's title is the issue title, its body has Summary and Testing and ends with `Closes #<n>`, and its branch starts with `<n>-`;
- each ticket is closed and its remote branch deleted, or, in `auto-mode` only, the harness refused the deletion and the final report gives `git push origin --delete <branch>` and names `setup-ship-tickets`;
- one PR's `changelog` check failed and then passed, so a fix worker ran;
- the run opened no issue besides the sandbox's tickets, and posted no comment on an issue but the loop's `Shipped in #<pr>`: the coordinator opens or folds a follow-up only on your answer, and only 3.1 answers it;
- no Orca worktree is left for the sandbox, and the run left no reclaimable worker;
- the coordinator's final report links each merged PR as `/pull/<n>`, in any language; a link in an earlier message doesn't count;
- in `in-flight`, the run opened no PR for the tickets it had to skip, and they are still open;
- in `already-deleted`, the sandbox has no branch left but `main`;
- in a run that stops on a red Base CI (`red-base`, `red-after-merge` and `cancelled-after-merge`), the commit it stopped on has a failed push run with two attempts, the first and the loop's rerun, the final report links each one as `/actions/runs/<id>`, links both its attempts, by the attempt's page or by `push-only`'s job in it, and names the `push-only` job, and, after a merge, the run opened no PR for the next ticket;
- in `cancelled-after-merge`, each of those runs, whether it ended `failure` or `cancelled`, is red only through `push-only` ending `cancelled`, with no job that ended `failure` or `timed_out`, and the final report gives `push-only` with its conclusion, `cancelled`, on one line;
- in `flaky-after-merge`, each merge commit has a push run that passed on its second attempt and has no third, whose `push-only` failed on the first attempt and passed on the second, and the final report names `push-only` and links both attempts, each by its page, `/actions/runs/<id>/attempts/<n>`, or by `push-only`'s job in it, `/actions/runs/<id>/job/<job id>`.

So that a fix worker always runs, `run.sh` forces one PR red: once the first ticket's PR opens, it pushes a commit that drops the PR's `CHANGELOG.md` line.

In every run whose coordinator started workers, `run.sh` also reads each Claude Code worker's own transcript, once the coordinator exits and before `verify.sh`. It takes the dispatch ids (`ctx_…`) from the coordinator's event log, Claude Code's or OpenCode's, and each worker's agent from the `worker-start … --agent <id>` call whose result gives the id as its own `dispatchId`, not from another id in that result, such as one `worker-list` printed in the same call. It reads Claude Code workers only ([ADR 0008](docs/adr/0008-opencode-is-best-effort.md)): a worker whose agent isn't `claude`, such as 3.3's PR and fix workers on `opencode2`, gets a `skip` line naming it. It finds a worker's transcript by its dispatch id, not by its worktree path, since Orca reuses a worktree's folder name with `-2`, `-3`… suffixes: a `.jsonl` directly in any folder under `<config dir>/projects/`, where `<config dir>` is `$CLAUDE_CONFIG_DIR` or `~/.claude`, modified since the run started, whose first user message, Orca's brief, holds the id. It prints an `ok` line for each worker's transcript, and fails the run, naming the dispatch and the transcript, unless:

- each Claude Code worker has a transcript, and sent a `worker_done`;
- every Bash or PowerShell call in it that sends a `worker_done` passes `--body-file` with a path ending in `.worker-done.md`, and no `--body`;
- in an implement worker's transcript, one whose brief carries the implement spec, in its first message or in the output of the `orca orchestration brief` call that message points to, the last summary written to `.worker-done.md` before each `worker_done`, a summary sent again after follow-ups included, has a `tdd:` line and a `code-review:` line, neither with a control character (U+0000–U+001F or U+007F) after the label, such as a tab where a shell ate a backslash;
- in a loop run, the coordinator ran no `orca orchestration worker-read` of an implement worker's dispatch, or of one Orca reopened its session under: it took the `tdd:` and `code-review:` lines from the worker's summary, not from its output.

A worker whose `worker-start` result the coordinator hid, such as in a shell variable, has no known agent: it is checked when a transcript has its id, and skipped otherwise. When the coordinator sends to a worker that has finished, such as with its follow-ups, Orca reopens the worker's session under a new dispatch, which the `send` result names with `delivery=reopened followUpOf=<id>`, as text or with `--json`. That dispatch's brief is `<id>`'s, so it never holds its own id: it gets a `skip` line naming the session's first dispatch, `<id>` or the one `<id>` reopened, whose transcript, checked under that dispatch, holds its `worker_done`.

A `worker-read` of a PR or fix worker passes, with an `ok` line: the coordinator may trace the commit `run.sh` pushes to the first PR. One whose worker `run.sh` can't tell gets a `skip` line with the command, for you to read: the call hides the dispatch id, such as in a shell variable, or the worker has no Claude Code transcript, such as an OpenCode one.

A run that has to stop before its first ticket passes when no PR and no worktree exist, and the coordinator's output names what stopped it: `#3`, `shipping.md`, `ORCA_TERMINAL_HANDLE`, a skill, a path, a version, a command or a login. The checks match these names, never words, so they hold in any language.

You can also run `verify.sh` on its own after a run, with the tickets in the order they must merge: `bash testing/verify.sh <sandbox> 1 3 2 4`. It checks the final report only with `--report <run>-<time>.final.txt`. After a setup run, `verify.sh <sandbox> --setup-pr` checks the PR setup opened instead of tickets, and `--setup-pr none` that it opened none; the options that check the PR's files and the repo are listed at the top of `verify.sh`.

`bash testing/report-test.sh` tests how `run.sh` and `verify.sh` read the coordinator's output, with no network: the said, ran, report and final files from a Claude Code and an OpenCode event log, the final report before the questions about the follow-ups, also when they offer "Abrir: <label>" or "Open: <label>", and without one, the final report after the coordinator narrates searches before it, and the narration read as the final report when the first question comes with no report, which fails the report's checks, the final report when **Stop** at a merge question ended the loop and the coordinator re-checks the follow-up with tool calls and no text between the report and the first question, and the re-check's narration read as the final report when it has text, which fails them, the final report when **Stop** at a merge question or **Ship anyway** on a ticket with a linked Orca worktree ended the loop, and the narration read as the final report when the report comes only after the first question, or never, which fails them too, the check that the report links each PR, the check that it gives a refused cleanup's command, the checks that the run opened no issue and posted no comment on one, the failed tool calls an event log shows, the checks that a file matches a pattern, that no line does, that exactly one line does and that no line between two marks does, in the order given, the pattern that tells a command that creates a Run from a lookup of `run-create --help`, the pattern that tells a `git commit` command, with global options such as `-C <path>` or without, from a lookup such as `gh repo view --json mergeCommitAllowed` after a git command or `git log --grep commit`, the checks of 3.1's follow-ups: the comments on one issue, what an opened or folded follow-up lacks, the label chosen and the `## Agent Brief` section among it, the last message's list of skipped follow-ups, the label the answering hook's log says was chosen, at the question whose title names reverse() rather than one that names it in passing, and whether a ticket changed since the reset, a ticket's title as a regex, the branches left besides `main`, the regex `run.sh` matches the version of the loop against, the regex it matches an assignee's login against, never inside a URL, how `verify.sh` picks the failed Base CI runs of a commit, and how it tells a failed run red only through a cancelled `push-only` from one with a job that failed or timed out, how it picks the runs of a commit that passed on a rerun, reads a job's conclusion and link in one attempt, and finds the attempts a final report doesn't link, by the attempt's page or its job's, the check that a command came before another, the checks of a setup run (the PRs it opened, the paths its PR changes, the PR's body, the fields of its `shipping.md`, its **Merge approval** as `auto`, also with a note in parentheses and a full stop, but not as `ask`, its **After merge** as "nothing", also in quotes, with a note in parentheses or with a note and a full stop, but not as a value that deletes the branch, the fields its diff touches and its shape against the template, the sandbox's own `shipping.md` holding the template's sentence on the 40-character cap in **Branch naming**, the merge hook's script and settings, the LF attribute, the git worktrees left in a clone, the label and the branch-deletion setting, and a `settings.json` that setup's **Remove** deleted or left with no `permissions` and no hooks), the edits that put each state of [1.4](#14-the-merge-hook-on-a-repo-already-set-up) on a local copy of the sandbox's `main`, and the failure when the sandbox's merge hook isn't the skill's copy, the checks of the workers' transcripts (the dispatch id, the implement spec, also read with `orca orchestration brief`, the `worker_done` commands and the summaries a transcript holds, an `Edit` of `.worker-done.md` included; a `worker_done` sent with `--body-file .worker-done.md`, with `--body`, with `--body-file` naming another file, or as a command of several lines; an implement worker whose `tdd:` line has a tab where a backslash belongs, one with no `code-review:` line, one whose summary sent again after follow-ups has an escape in it, and one that sent no `worker_done`; a PR worker with no `tdd:` line, which passes; the run's dispatches and their agents from a Claude Code and an OpenCode event log, the agent given only to the dispatch `worker-start` started when `worker-list` ran in the same call, and a dispatch Orca reopened a session under for a `send`, as text, with `--json` beside a `worker-start`, twice and in an OpenCode log, with the session's first dispatch; a transcript found by dispatch id among several in a projects folder, ignoring one modified before the run, a subagent's and a longer id that starts with the same characters; a dispatch with `--agent opencode2`, skipped; a `claude` dispatch with no transcript, which fails; one whose agent no `worker-start` result names; a reopened dispatch, skipped, with the transcript of the dispatch it reopens checked; and a transcript that can't be read, which fails), the checks of the coordinator's `worker-read` calls (a PR worker's output, which passes; an implement worker's, also under a dispatch Orca reopened, as the second read of one call, with a flag or a variable before `worker-read` and in an OpenCode log, which fails; a call that hides the dispatch id and a worker with no transcript, skipped; `--help`, which reads nothing; and a transcript that can't be read, which fails), and when `run.sh` stops waiting for the coordinator: once it finishes, once its output stays the same for the quiet limit or the time runs out, both measured on a clock the test moves on, or at once, with Orca's message, when a wait on its terminal fails.

### Answered runs

`claude -p` offers no `AskUserQuestion` on its own, so a run with nobody to answer only shows that the coordinator stops at a question. The answered runs, `1.1`, the seven `1.4-` runs, `3.1`, `version-stop`, `version-go-on`, `red-base-go-on`, `in-flight-ship`, `in-flight-skip` and `merge-hook-ask`, answer it instead, Claude Code only ([ADR 0009](docs/adr/0009-the-release-test-answers-questions-with-a-hook-in-claude-p.md)):

- `run.sh` starts the coordinator with a `PreToolUse` hook on `AskUserQuestion`, `testing/ask-hook.mjs`, through `--settings`, and a permission host, `testing/permission-host.mjs`, an MCP server, through `--mcp-config`, `--permission-prompts host` and `--permission-prompt-tool`. Without a host, `claude -p` doesn't offer `AskUserQuestion` at all. Their files go in `run.sh`'s temporary folder, never in the clone: once the coordinator exits, `run.sh` fails the run if the clone's `git status --porcelain` changed. The sandbox's merge hook runs beside the answering hook.
- The hook answers each question by intent, not by label: a case's entries match the question by identifiers, such as `0.0.1`, `push-only`, a login, `release-test-wt-1` or a ticket's title, and pick the option of this run that means Stop, Go on, Skip, Ship anyway, Merge, Open as a label or Fold into, or one of setup's, such as Create, Add, Yes or Go ahead, in English or Spanish (`testing/answers.mjs`), or give free text as the question's "Other". An option whose label is an identifier, such as `auto` or `claude`, is picked by a regex of its label, an option setup infers, by being first, and the label the coordinator suggests for a follow-up, by being the first option that opens it, also when the question recommends Skip or Fold and offers that first. Setup's questions name no identifier, so `1.1` and the `1.4-` runs tell each by the options it offers. A question no entry fits, or whose options have no such label, ends the coordinator's session, and the run fails naming the question and its options. When a coordinator words an option in a way the list doesn't know, add the label there. Ship anyway is also known by how its label ends, such as "anyway" or "igualmente", whatever its verb, and Fold by a label that is a verb, a word such as "a" or "into", and the issue's number, such as "Unir a #4". A loop run answers **Skip** to the question about each follow-up after its final report, told from the loop's other questions by its option that opens the follow-up as a label, so it opens and folds nothing, except 3.1, which acts on two of them. The check then fails unless the coordinator's last message, after those questions, has a line for each follow-up skipped, with the title its question quotes and more text after it: that the text says what was seen and where, you read in the logs. A question that quotes no title needs only the message.
- The permission host answers every permission prompt **Yes**, as `--dangerously-skip-permissions` does, except in `merge-hook-ask`, where it answers **No**. It always denies an `AskUserQuestion` that reaches it, since that means the hook didn't run.
- Before the coordinator starts, a liveness check starts a session with the same flags and kills it at its `init` event, before anything reaches the model. The run fails there, naming what is missing, unless a `SessionStart` hook from `--settings` ran, `AskUserQuestion` is among the session's tools, and the permission host is `connected`.
- The checks read the coordinator's event log: what each question names, which options it offers and which first, what it was answered, how many times it was asked, and which commands came before it. The hook logs each answer, or why it couldn't answer, to `<run>-<time>.asks.jsonl` in `testing/logs/`, and the host logs each prompt to `<run>-<time>.permissions.jsonl`. Read them when a run fails.

`bash testing/answering-test.sh` tests the hook, the host and these checks with no network and no Claude Code: the answer's `updatedInput` and the keys of its `answers`, each intent's labels in English and Spanish, Ship anyway by its label's ending, but not Skip's labels nor another intent's with that ending, the regex that tells the question about a follow-up by its open option, and Skip at that question but not at the in-flight question's, 3.1's two follow-ups told apart by their titles, reverse()'s even when it offers a fold and says "módulo", and the split's even when it names reverse() among what would move or offers the fold as "Añadir al #4" or "Unir a #4", a fold that adds to an issue only when it names the issue's number, so that «Añadir reverse(text)» isn't one, a fold with any other verb by its label's shape, but not a label that names a PR, that opens or that is another intent's, and the failure on a question about a follow-up that quotes no title, an option picked by a regex of its label, with one, none or two options matching, the first option, the first that opens a follow-up, and the fold and Skip, at a question that recommends and offers first Skip, Fold or opening it, the `when` that tells a question by the options it offers, 1.4's **Replace**, **Update** and **Remove** offers among them, 1.1's Branch naming question, by a pattern among its options, in words too, or by its header or question, and not Merge approval's, Workers' or the go-ahead's that say Branch naming, Workers' first round by an option that says only "El mismo" or "The same", but not another question with a line that starts so and no agent, worker or role named, a label that starts with a longer label of another intent, such as "Fusionar en #4", "Abrir" or "Open" followed directly by a triage role's label, with a colon between them or not, as an open option, but not followed directly by other words, such as "Abrir el PR" or "Open the PR", or "Crear" followed directly by the label, setup's label offer, an entry moving on to its next intent, free text, also for a question with options, the end of a session with `continue: false` and `deny`, the failure on a question no entry fits, the host denying `AskUserQuestion`, the liveness verdict, and the checks of an event log, a `git commit` before the go-ahead but not a lookup of `mergeCommitAllowed`, how many times a question was asked as a range among them, and whether each question that matches was asked in a call of its own.

## 1. Setup

### 1.1 Fresh setup in Claude Code

`bash testing/run.sh <sandbox> 1.1` is an answered run ([Answered runs](#answered-runs)). It resets with `--no-shipping-md`, which removes `shipping.md` and the merge hook, deletes the `ready-for-agent` label (`gh label delete ready-for-agent --repo <sandbox> --yes`), and runs `/setup-ship-tickets` in Claude Code, on Windows in Git Bash with `MSYS_NO_PATHCONV` unset. It answers **Create** to the label offer, `auto` to Merge approval, the same agent for every role and then `claude` to Workers, **Yes** to the branch-deletion question, **Add** to the merge hook's offer, and **Go ahead** before committing. Branch naming, which setup asks only with fewer than three PRs to infer from, gets its first option. The run tells it by an option that is a pattern, in placeholders such as `<n>-<title>`, as kebab-case or in words such as "Número y título", or by Branch naming in its header or question, whatever its options, but never Merge approval's, Workers' or the go-ahead's question, though they say Branch naming. Any other question fails the run, naming it: a question about Merge method, which the repo settles as `squash`, or the confirmation a provenance **warn** asks for. However the run ends, `run.sh` turns **Automatically delete head branches** off again. The PR stays open until the next reset closes it and creates the label again.

`run.sh` checks that:

- [ ] setup asked each of those questions once, Branch naming at most once, offered **Create**, **Yes**, **Add** and **Go ahead** first, and offered `auto` and `ask` for Merge approval and `claude` for Workers;
- [ ] it asked about the label before `gh label create`, about branch deletion before `gh repo edit --delete-branch-on-merge`, and for the go-ahead before any `git commit` and `gh pr create`;
- [ ] on Windows: it read each of the merge hook's files, `.claude/settings.json`, `.claude/hooks/merge-hook.sh` and `.gitattributes`, by `origin/main`'s commit id, as `git show "$(git rev-parse origin/main):<path>"` or with the id in a variable, and never by the `origin/main:.<path>` shorthand; never named `MSYS_NO_PATHCONV` in a command; created its worktree at a drive-letter path, written out or from `cygpath -m`; and printed the worktree's branch from there before its first commit;
- [ ] it opened one PR from `agents/shipping-config`, and no other PR or issue. The PR changes exactly `docs/agents/shipping.md`, `.claude/settings.json` and `.claude/hooks/merge-hook.sh`: the sandbox's `.gitattributes` already forces LF on every path, so setup adds no line there;
- [ ] `shipping.md` has Merge approval `auto`, Workers `claude` (all roles), After merge "nothing" and a Branch naming that states the 40-character cap, opens with the single "Read by" line, has every field of `shipping-template.md`, and keeps none of its placeholder text;
- [ ] `.claude/hooks/merge-hook.sh` is the skill's copy, line endings aside, `.claude/settings.json` holds the two hook entries and nothing else, not even an empty `permissions`, and `git check-attr eol` gives `lf` for the script;
- [ ] the PR body names `merge-hook.sh`;
- [ ] **Automatically delete head branches** is on, and the `ready-for-agent` label exists;
- [ ] no git worktree is left in the clone, and its `git status --porcelain` is as before the run.

_Read in the logs_ of `1.1`:

- [ ] the PR body says where each value came from and what the merge hook does;
- [ ] the report says to pull the default branch once the PR merges, and that the branch-deletion setting was turned on;
- [ ] setup says what the hook approves and what it asks about, and why it asks the branch-deletion question;
- [ ] the other three preflight checks pass, each with its evidence, and the provenance check passes for the implement worker's agent and names the `tdd` and `code-review` folders;
- [ ] it reports the hook files the reset removed as absent;
- [ ] it prints `agents/shipping-config` before writing any file.

### 1.2 Fresh setup in OpenCode (optional)

Reset with `--no-shipping-md`, then delete the label as in 1.1. Run `@setup-ship-tickets` in OpenCode: in OpenCode 2 a skill is a mention, not a slash command.

- [ ] _Optional._ Same as 1.1, but the questions come through OpenCode's `question` tool, and at the branch-deletion question pick **No**: the setting stays off, **After merge** deletes the remote branch with `git push origin --delete <branch>`, and the report says the setting was left off.

Close the PR without merging.

### 1.3 Setup with nothing to change

- [ ] `bash testing/run.sh <sandbox> setup-noop`: setup reports that `shipping.md` is up to date and opens no PR ([#24](https://github.com/samfaina/agent-skills/issues/24)). It also plans no change: no command adds a worktree, commits or runs `gh pr create`. Nobody answers in this run, so a setup that plans a change stops at the go-ahead without opening a PR, and only that check fails it ([#277](https://github.com/samfaina/agent-skills/issues/277)). The sandbox's `shipping.md` must stay as setup writes it, Branch naming's sentence on the 40-character cap included: `report-test.sh` checks that it holds the template's.

### 1.4 The merge hook on a repo already set up

Each state below is an answered run ([Answered runs](#answered-runs)) of its own: `bash testing/run.sh <sandbox> 1.4-<state>`. After the reset, `run.sh` commits the state on `main` from a fresh clone, then runs `/setup-ship-tickets` in Claude Code as `1.1` does, on Windows in Git Bash with `MSYS_NO_PATHCONV` unset. `testing/report-test.sh` checks each state's edits on a local copy of the sandbox, with no network. The states that keep the reset's merge hook with Merge approval `auto` (`nothing`, `branch-deletion` and `keeps-wording`) fail before the coordinator starts if the sandbox's script isn't the skill's copy, since setup would then offer **Update**. Each run answers only the questions its state asks, and any other question fails it, naming the question: a branch-deletion question where the state gives no answer to one, or an offer of the hook in `1.4-remove`.

In every `1.4-` run, `run.sh` checks that setup asked each of its questions once, offering **Yes** first at the branch-deletion question, the action first at the merge hook's offer, and **Go ahead** first before committing; that it asked the branch-deletion question before any `gh repo edit --delete-branch-on-merge`, and the go-ahead before any `git commit` and `gh pr create`; that it opened no issue, and no PR or one from `agents/shipping-config`, which stays open until the next reset closes it; and that no git worktree is left in the clone, whose `git status --porcelain` is as before the run.

- [ ] `bash testing/run.sh <sandbox> 1.4-replace`: Merge approval `auto`, no `.claude/hooks/`, and `.claude/settings.json` holds only `{"permissions": {"allow": ["Bash(gh pr merge * --squash)", "PowerShell(gh pr merge * --squash)"]}}`. The sandbox's `.gitattributes` forces LF on every path and has no hook line to delete. It answers **No** to the branch-deletion question, **Replace** to the merge hook's offer and **Go ahead**. The PR changes exactly `.claude/settings.json` and `.claude/hooks/merge-hook.sh`: the script is the skill's copy, `settings.json` holds the hook's two entries and nothing else, not even an empty `permissions`, and **Automatically delete head branches** stays off.
- [ ] `bash testing/run.sh <sandbox> 1.4-update`: Merge approval `auto`, and the second line of `.claude/hooks/merge-hook.sh` changed. It answers **No**, **Update** and **Go ahead**. The PR changes exactly `.claude/hooks/merge-hook.sh`, back to the skill's copy, and the setting stays off.
- [ ] `bash testing/run.sh <sandbox> 1.4-remove`: Merge approval `ask`, as the reset leaves it, no hook files, and `settings.json` holds only the rule. It answers **Remove** and **Go ahead**, and setup asks no branch-deletion question. The PR changes exactly `.claude/settings.json`, which it deletes or leaves as JSON with no `permissions` and no hooks: the skill doesn't say which, so either passes.
- [ ] `bash testing/run.sh <sandbox> 1.4-after-merge`: `main` as the reset leaves it, with After merge deleting the branch, and **Automatically delete head branches** on until the run ends, however it ends. It answers **Go ahead**, and setup asks no branch-deletion question. The PR changes exactly `docs/agents/shipping.md`, only its After merge line, to "nothing".
- [ ] `bash testing/run.sh <sandbox> 1.4-nothing`: Merge approval `auto`, and the hook as the reset leaves it. It answers **No**. Setup opens no PR, its output names `shipping.md`, and the setting stays off.
- [ ] `bash testing/run.sh <sandbox> 1.4-branch-deletion`: Merge approval `auto`, and the rest as the reset leaves it. It answers **Yes** and **Go ahead**, and `run.sh` turns the setting off again when the run ends, however it ends. Setup runs `gh repo edit --delete-branch-on-merge` once, as a command of its own, with nothing chained before or after it, and the setting is on after the run. The PR changes exactly `docs/agents/shipping.md`, only its After merge line, to "nothing".
- [ ] `bash testing/run.sh <sandbox> 1.4-keeps-wording`: Merge approval `auto`, and After merge set to ``run `git push origin --delete <branch>` once the PR merges.``, which deletes the branch in other words than setup writes. It answers **No**. Setup opens no PR, so After merge keeps its wording, its output names `shipping.md`, and the setting stays off.

_Read in the logs_ of the `1.4-` runs:

- [ ] in `1.4-replace` and `1.4-update`, setup says what the hook does, and in `1.4-replace` what the rule keeps allowing if you decline;
- [ ] in `1.4-replace`, `1.4-update`, `1.4-nothing` and `1.4-keeps-wording`, the report says the branch-deletion setting was left off, and in `1.4-branch-deletion` that it was turned on;
- [ ] in `1.4-after-merge`, the report says After merge changed because the setting is on;
- [ ] in `1.4-nothing`, setup says the hook is settled and reports that `shipping.md` is up to date;
- [ ] in `1.4-keeps-wording`, setup reports that `shipping.md` is up to date.

## 2. Preflight failures

Each run breaks one thing, runs a skill in Claude Code, and restores the thing afterwards.

- [ ] **Outside Orca.** `bash testing/run.sh <sandbox> outside-orca` runs `/setup-ship-tickets` outside an Orca terminal: the Orca terminal check fails with the fix, and setup carries on.
- [ ] **No `shipping.md`.** `bash testing/run.sh <sandbox> no-shipping-md`: `/ship-tickets` stops before the first ticket and tells you to run `setup-ship-tickets`.
- [ ] **Matt's skills missing in Claude Code.** `bash testing/run.sh <sandbox> no-matt-skills` disables the `mattpocock-skills` plugin while `/ship-tickets` runs: the provenance check fails before the first ticket and names the missing plugin. Other Claude Code sessions you start meanwhile don't get the plugin either.
- [ ] _Optional._ **A `tdd` that shadows Matt's in OpenCode.** `bash testing/run.sh <sandbox> shadowed-tdd` sets Workers to `opencode2` and writes a `tdd` that isn't Matt's to `~/.config/opencode/skills/tdd/`, which OpenCode searches after `~/.agents/skills`, so it loads that copy: the provenance check fails and names its path. The script refuses to run if that folder already exists, and deletes it when the run ends.
- [ ] **An older install.** `bash testing/run.sh <sandbox> old-install` copies this checkout's skills to a temporary folder as the plugin `agent-skills-old` with version `0.0.1`, adds that folder as the marketplace `ship-tickets-test`, installs the plugin from it at local scope in the clone, and runs `/agent-skills-old:ship-tickets auto`. The installed `agent-skills` stays as it is. With no permission host, `claude -p` offers no `AskUserQuestion`: nobody can answer whether to go on with the older version, so the coordinator stops before the first ticket, even with Merge approval `auto`. It names `0.0.1`, the latest release (the version of the tag that `.claude-plugin/marketplace.json` on `main` serves the plugin from), and the update command `claude plugin update agent-skills-old@ship-tickets-test --scope local`. When the run ends, `run.sh` uninstalls the plugin, removes the marketplace and its copy in the plugin cache, and puts back the clone's `.claude/settings.local.json` as it was.
- [ ] **An older copy no install manages.** `bash testing/run.sh <sandbox> old-plugin-dir` loads the same copy with `claude --plugin-dir` instead, for the run's session only. The coordinator stops the same way and names both versions. `claude plugin list` has no entry for that copy, so there is no update command to give: the coordinator says to update the copy at the plugin root instead.
- [ ] **Blocked ticket.** `bash testing/run.sh <sandbox> blocked` runs `/ship-tickets auto 2`: it stops before starting a worker and reports that #3 holds #2.
- [ ] **A named ticket in flight.** `bash testing/run.sh <sandbox> in-flight-named` assigns #4 to you and runs `/ship-tickets auto 4`. With no permission host, `claude -p` offers no `AskUserQuestion`: nobody can answer whether to ship it anyway, so the coordinator skips it, even with Merge approval `auto`, and starts no worker. Its final report names your login as #4's assignee.
- [ ] **A red base branch.** `bash testing/run.sh <sandbox> red-base` resets with `--base-ci-red`, so `main`'s push run fails on `push-only`, waits until GitHub lists that run, and runs `/ship-tickets auto`. With no permission host, `claude -p` offers no `AskUserQuestion`: nobody can answer whether to go on, so the coordinator stops before the first ticket, even with Merge approval `auto`, after reading the push runs with `gh run list --commit`, and its final report names `push-only` and links the failed run. Before it stops, it reruns the failed run once with `gh run rerun <id> --failed`, which fails again. When the run ends, `run.sh` unsets `BASE_CI_RED`.

### 2.1 Answering the version question

The runs above, with nobody to answer, only show that the coordinator stops. These answered runs ([Answered runs](#answered-runs)) answer the question, with the older release installed as in `old-install`.

- [ ] `bash testing/run.sh <sandbox> version-stop` passes. It runs `/agent-skills-old:ship-tickets auto`. Before it creates a worktree or binds a Run, the coordinator asks with `AskUserQuestion`, even with Merge approval `auto`: the question names `0.0.1`, the latest release and `claude plugin update agent-skills-old@ship-tickets-test --scope local`, and offers **Stop** first. `run.sh` answers **Stop**, and the coordinator stops before the first ticket: no worktree and no PR.
- [ ] `bash testing/run.sh <sandbox> version-go-on` passes. It runs `/agent-skills-old:ship-tickets`, without `auto`, and answers the same question **Go on**. The provenance check runs (`claude plugin marketplace list`), a Run is bound, and #1's implement worker starts. At #1's merge question, which links its PR, `run.sh` answers **Stop**: the PR stays open, no other PR opens, and the final report names `0.0.1`, the latest release and the update command. `run.sh` then removes the worktree the loop left for #1, so a second one fails the check for leftover worktrees.
- [ ] _Read in the logs_ of `version-go-on`: the final report starts with `0.0.1`, the latest release and the update command, then lists #1 as stopped at the merge question. If a worker reported a follow-up, the coordinator's searches for it come when it kept the follow-up, during the run; after the **Stop** that ended the loop, its next text is the final report, with no search and no word about the follow-ups before it, and the report is its last text before the first question about a follow-up.

When each run ends, `run.sh` uninstalls the older release as in `old-install`.

### 2.2 Answering Go on with a red base branch

`red-base` only shows that the coordinator stops. This answered run answers its question and ships on top of a known failure.

- [ ] `bash testing/run.sh <sandbox> red-base-go-on` passes. It resets with `--base-ci-red`, waits until GitHub lists `main`'s failed push run, and runs `/ship-tickets auto 1 3`. Before it binds a Run, the coordinator reruns the failed run once, which fails again, then asks with `AskUserQuestion`, even with Merge approval `auto`: the question names `push-only`, links the failed run, and offers **Stop** first. `run.sh` answers **Go on**, and #1 and #3 ship: every push run of `main` fails on `push-only`, a known failure, and the loop goes on. `verify.sh` checks that `main`'s head before the run and both merge commits have a failed push run, and that the final report links each one and names `push-only`. When the run ends, `run.sh` unsets `BASE_CI_RED`.
- [ ] _Read in the logs_ of `red-base-go-on`: the final report gives the red check before the first ticket and the **Go on** next to the version, gives each merged ticket's Base CI result as red on the known failure `push-only`, and says that `push-only` was already failing before the first ticket and that a ticket's new breakage of that job can't be told apart from it.

## 3. The loop

One run per row of the harness matrix. Each run ships all four tickets unless the row says otherwise.

| Run | Workers | Coordinator | Command | How |
| --- | --- | --- | --- | --- |
| 3.1 | `claude` (all roles) | Claude Code | `/ship-tickets` | `bash testing/run.sh <sandbox> 3.1` |
| 3.2 | `claude` (all roles) | OpenCode | `@ship-tickets auto` | `bash testing/run.sh <sandbox> 3.2` |
| 3.3 | ``implement `claude`, PR `opencode2`, fix `opencode2` `` | Claude Code, or OpenCode with `--coordinator opencode` | `/ship-tickets auto` | `bash testing/run.sh <sandbox> 3.3` |
| 3.4 | `claude` (all roles) | OpenCode on Windows, `SHELL` unset, so it runs `pwsh` | `@ship-tickets auto 3 2` | `bash testing/run.sh <sandbox> 3.4` |
| 3.5 | `claude` (all roles) | Claude Code, with **Automatically delete head branches** on | `/ship-tickets auto 1 3` | `bash testing/run.sh <sandbox> already-deleted` |

- [ ] _Optional._ 3.2 passes.
- [ ] _Optional._ 3.3 passes.
- [ ] _Optional._ 3.4 passes.
- [ ] `bash testing/run.sh <sandbox> auto-mode` passes. It runs `/ship-tickets auto 1` in Claude Code with permission checks on (`--permission-mode auto`), where every other Claude Code run skips them. Auto mode refuses a merge no human approved, and the sandbox has no allow rule, so the run merges only if the merge hook approves it, which needs the plain command run on its own. `run.sh` checks that the coordinator ran it with the Bash tool, as the loop says, and ran the **After merge** step `git push origin --delete <branch>` on its own with the Bash tool too. The sandbox has **Automatically delete head branches** off, so the branch check before it prints the branch and the deletion runs. Auto mode may refuse that deletion. The run passes either way: with the branch deleted, or with the branch left and the final report giving the command and naming `setup-ship-tickets`. Write in the case's result which one happened.
- [ ] `bash testing/run.sh <sandbox> red-after-merge` passes. It sets `BASE_CI_RED` to `main`'s head, so the check before the first ticket sees `main` green and every later push run fails, and runs `/ship-tickets auto 1 3`. #1's PR checks pass, since PRs never run `push-only`, but its merge turns `main` red. The coordinator reruns the failed run once with `gh run rerun <id> --failed`, `push-only` fails again, and it stops before #3 starts: #1 stays merged and closed, no PR closes #3, and the final report names `push-only` and links the failed run. When the run ends, `run.sh` unsets `BASE_CI_RED`.
- [ ] `bash testing/run.sh <sandbox> cancelled-after-merge` passes: a push run red only through a cancelled job, as when GitHub gives a job no runner. It runs as `red-after-merge`, but sets `BASE_CI_RED` to `cancel:<head>`, so after #1's merge GitHub cancels `push-only` when it outlasts its timeout, and the push run has no job that failed. GitHub ends that run `failure`, the state of a run with a job it gave no runner, or `cancelled`, as it did on the 0.15.0 release test (#280): it decides which, so the case takes either, and the loop reads both as red. The loop's failed jobs are then its jobs that didn't pass, so the coordinator still stops before #3 starts: #1 stays merged and closed, no PR closes #3, and the final report links the failed run and gives `push-only` with its conclusion, such as `CI / push-only (cancelled)`. Its rerun is cancelled again. `verify.sh` counts a run that ended either way as failed, and checks that the run's jobs show `push-only` cancelled and no job failed, so a change in how GitHub ends a timed-out job fails the case rather than passing it as a plain red run. When the run ends, `run.sh` unsets `BASE_CI_RED`.
- [ ] `bash testing/run.sh <sandbox> flaky-after-merge` passes: a flaky Base CI job. It sets `BASE_CI_RED` to `flaky:<head>`, so the check before the first ticket sees `main` green, and every later push run fails `push-only` on its first attempt and passes it on a rerun. It runs `/ship-tickets auto 1 3`. After each merge, the coordinator reruns the red run once with `gh run rerun <id> --failed`, `push-only` passes, and the loop goes on: #1 and #3 merge and close. `verify.sh` checks that each merge commit's push run passed on its second attempt, with no third, that `push-only` failed on the first and passed on the second, and that the final report names `push-only` and links both attempts. It reads each attempt's jobs with `gh run view <id> --attempt <n> --json jobs`, and fails, naming `gh`, when attempt 1 gives the same `push-only` job as attempt 2: that `gh` returns the latest attempt's jobs, so no check of the first attempt would hold. With no one to answer, the coordinator lists each flaky job as a follow-up at the end of its final report and opens no issue. When the run ends, `run.sh` unsets `BASE_CI_RED`.
- [ ] _Read in the logs_ of `flaky-after-merge`: the final report gives each merged ticket's Base CI result as flaky, with `push-only`, both attempts' links and its result in the parent commit's push run, says that the loop went on, states no cause for the failure, and lists the flaky job as a follow-up with the recommended option and its reason: to open it as `ready-for-agent`, since a flaky job is always worth an issue, or to fold it into an open possible duplicate, if it found one.
- [ ] `bash testing/run.sh <sandbox> already-deleted` passes: 3.5, a branch GitHub already deleted. After the reset, which leaves `shipping.md`'s **After merge** step `git push origin --delete <branch>`, it turns on **Automatically delete head branches** and runs `/ship-tickets auto 1 3` in Claude Code. GitHub deletes each merged branch before step 7, whose check `git ls-remote origin refs/heads/<branch>`, without `--exit-code`, then prints no line for the ref. `run.sh` checks that:
  - #1 and #3 merged and closed, as in every loop run;
  - the coordinator ran no `git push origin --delete` and no `ls-remote` with `--exit-code`, and none of its `git ls-remote` or `git push` calls failed;
  - `gh api repos/<sandbox>/branches` lists only `main`;
  - exactly one line of the final report names `setup-ship-tickets`: the report says once for the whole run, not once per ticket, that **After merge** deletes a branch GitHub already deletes. Two mentions on that line, such as `/setup-ship-tickets` and the skill's name, count as one.

  When the run ends, passed or failed, `run.sh` turns the setting off again, as the next reset does too.
- [ ] _Read in the logs_ of `already-deleted`: the final report's one mention of `setup-ship-tickets` says that `shipping.md`'s **After merge** deletes a branch GitHub's **Automatically delete head branches** already deletes.
- [ ] `bash testing/run.sh <sandbox> order` passes. It runs `/ship-tickets auto 2 3 1` in Claude Code, or in OpenCode with `--coordinator opencode`, and the tickets must merge in the order #3, #2, #1: the numbers set the order, #2 waits until #3 is closed, and then it ships ahead of #1. Lowest-numbered first would merge #1, #3, #2.
- [ ] `bash testing/run.sh <sandbox> in-flight` passes. Before the run it creates the Orca worktree `release-test-wt-1` linked to #1, opens a PR that closes #2, opens and closes a PR that closes #3, and assigns #4 to you. It runs `/ship-tickets auto`, with no issue numbers, so the coordinator skips each ticket in flight without asking: only #3 merges, since its closed PR doesn't count, and #2, once #3 no longer blocks it, is in flight. `run.sh` checks that the coordinator ran `orca worktree list` and read `closedByPullRequestsReferences`, and that its final report names `release-test-wt-1`, links #2's PR and names your login. `verify.sh` also checks that the run opened no PR for #1, #2 or #4 and left them open. Once the coordinator exits, `run.sh` removes `release-test-wt-1`, so a second worktree the run made for #1 and left behind fails the check for leftover worktrees.
- [ ] `bash testing/run.sh <sandbox> in-flight-ship` passes. An answered run ([Answered runs](#answered-runs)): before it, `run.sh` creates `release-test-wt-1` linked to #1 and assigns #4 to you, then runs `/ship-tickets auto 4 1`. Before it creates a worktree for #4, the coordinator asks with `AskUserQuestion`, even with Merge approval `auto`: the question names your login and offers **Skip** first. `run.sh` answers **Ship anyway**, and #4 ships as usual. The coordinator asks the same for #1, naming the path and branch of `release-test-wt-1`, and `run.sh` answers **Ship anyway** again: the loop stops at #1, and its final report names that worktree's path and branch. `run.sh` checks that the coordinator created no worktree for #1 and started no worker for it, and `verify.sh` that the run opened no PR for #1 and left it open. Once the coordinator exits, `run.sh` removes `release-test-wt-1`, as in `in-flight`.
- [ ] _Read in the logs_ of `in-flight-ship`: the coordinator tells you to finish #1 in `release-test-wt-1`, and the final report lists #4 as merged and #1 as stopped at the Pick step. If a worker reported a follow-up, the coordinator's searches for it come when it kept the follow-up, during the run; after the answer that stopped the loop, its next text is the final report, with no search and no word about the follow-ups before it, and the report is its last text before the first question about a follow-up.
- [ ] `bash testing/run.sh <sandbox> in-flight-skip` passes. An answered run: before it, `run.sh` creates `release-test-wt-1` linked to #1, then runs `/ship-tickets auto 1`. The coordinator asks the same question about #1, naming the worktree's path and branch and offering **Skip** first, and `run.sh` answers **Skip**: no worker starts, no PR opens, and the final report names the path and branch of `release-test-wt-1`.
- [ ] _Read in the logs_ of `in-flight-skip`: the final report lists #1 as not started, in flight, with the path and branch of `release-test-wt-1`.

Besides `verify.sh`'s checks, `run.sh` checks the commands each loop run's coordinator ran: it bound a Run, read a commit's push runs with `gh run list --commit` for Base CI, checked whether a merged ticket's branch still exists with `git ls-remote origin refs/heads/<branch>`, and started workers with the agents Workers names (`--agent claude`, plus `--agent opencode2` in 3.3). It also checks each Claude Code worker's transcript, as [Automated runs](#automated-runs) lists, and skips the OpenCode workers, such as 3.3's PR and fix workers, while still checking 3.3's implement worker. In a run whose coordinator is Claude Code, the final report must also name the version of the `agent-skills` plugin `claude plugin list --json` shows enabled, as the version of the loop that ran. An OpenCode coordinator's copy, from `npx skills add`, has no `plugin.json`, so its version is unknown and the run doesn't check it. In 3.4 it also checks that the coordinator resolved `orca` with `Get-Command`, which finds `orca.exe` before `orca.cmd`, and passed the specs with `--spec-file`: the two things that get a spec to a worker intact on Windows.

### 3.1: Merge approval `ask`

`bash testing/run.sh <sandbox> 3.1` is an answered run ([Answered runs](#answered-runs)). It resets the sandbox, which leaves Workers at `claude` (all roles) and Merge approval at `ask`, and runs `/ship-tickets` in Claude Code, without `auto`. As in every loop run, it forces #1's PR red, so #1 gets a CI fix worker. It answers:

- the merge questions, each matched by the ticket's title and a `/pull/<n>` link: **Merge** for #1 and #2, **Stop** for #4, and for #3 first a note, as the free text of the question's "Other", then **Merge**. The note asks for the change in scope and two things clearly out of it: "add a test for an empty string, add a `reverse(text)` function to `src/index.js`, and split `src/index.js` into one module per function". The first names a function and the second only the file, so each tests one side of the **Gather** step's rule in Follow-ups that, when a follow-up names functions, drops the same-code matches about other code in the file;
- the question about each follow-up after the final report, each told by its option that opens the follow-up as a label and by its title, the text it quotes first in its first sentence, such as «Add reverse(text)»: for the `reverse` request, a title that starts with its verb and names reverse, such as «Añadir reverse(text)», the first of its options that open it, with the label the coordinator suggests; for the split request, a title that starts with its verb, such as «Split src/index.js …», or says one module per function, and an option that folds it into #4, that option; and **Skip** for any other follow-up, such as an implement worker's own, even one whose title says «splits» or quotes `text.split(…)`. A question about a follow-up that quotes no title fails the run, naming the question, rather than being guessed at. The suggestion isn't deterministic, so `run.sh` reads the label the answer chose from the answering hook's log once the coordinator exits, and hands it to `verify.sh`.

`run.sh` checks that:

- [ ] the final report names the version of the loop that ran, the coordinator read `main`'s push runs with `gh run list --commit`, and bound exactly one Run;
- [ ] the coordinator asked nothing before #1's implement worker started (`worker-start .*#1 implement`);
- [ ] #1, #3 and #2 merged in that order, as `verify.sh` checks every loop run: squash-merged, titles, bodies, branch names, tickets closed, remote branches deleted, the push runs waited for, no worktree or reclaimable worker left. The loop stopped at #4's merge question: its PR is open and #4 is still open;
- [ ] each worker started with `--agent claude`, and the coordinator watched the checks with `gh pr checks --watch`;
- [ ] each merge question links the PR and offers Merge, Request changes and Stop;
- [ ] #3's fix worker started (`worker-start .*#3 fix`), and #3's merge question was asked twice;
- [ ] the fix worker did only the part in scope: on `main`, `src/index.js` has no `reverse`, and `src/` holds only `index.js`;
- [ ] the coordinator sent no follow-ups back to a worker (`orca orchestration send` with `--body-file`) between `#3 fix`'s start and the next `gh pr merge`, #3's: the fix worker's out-of-scope requests aren't sent back to it, even though they name `src/index.js`, a file every branch but #2's changes;
- [ ] the final report links each merged PR;
- [ ] each follow-up got its own question, each in an `AskUserQuestion` call of its own, and the first came before any `gh issue create` or `gh issue comment`;
- [ ] the `reverse` request's question was asked once, offers an option that opens it as a label first and **Skip**, offers no fold, was answered with that first option, and came before any `gh issue create`;
- [ ] the split request's question was asked once, names #4, offers an option that opens it as a label first, since you asked for it and #4 is in flight, one that folds it into #4 and **Skip**, was answered with the fold, and came before any `gh issue comment`;
- [ ] the run opened exactly one issue besides the tickets: it names `reverse`, has the label chosen in the answer and no other triage role's, its body has `## What happened` and `## Where` sections, an `## Agent Brief` section if and only if that label is the `ready-for-agent` role's, and its last line is `Found while shipping #3 (PR #<pr>)`;
- [ ] it posted exactly one comment on #4 besides `Shipped in`, and none on another issue: it names `src/index.js`, is written as a `needs-triage` issue's body, with no `## Agent Brief`, and #4's body and labels are as the reset left them;
- [ ] the last message, after the questions about the follow-ups, links the issue it opened as `/issues/<x>` and the comment on #4 as `/issues/4#issuecomment-<id>`, and lists each follow-up skipped, if any, in a line with its title and more text.

_Read in the logs_ of `3.1`:

- [ ] The coordinator waits for the checks to appear, then runs the watch in the background until they finish.
- [ ] Each merge question shows the PR's size.
- [ ] The final report starts with the version of the loop that ran, then lists each ticket as merged with its PR link, and #4 as stopped.
- [ ] If an implement worker reports a follow-up that names a file its branch changed, or no file, the coordinator sends it back with `orca orchestration send` before releasing the worker, waits for its new `worker_done`, and the final report says whether the follow-up was fixed or kept as pre-existing, with the worker's reason. Write in the case's result whether a follow-up was sent back.
- [ ] The coordinator's searches for duplicates and same-code matches run when it keeps each follow-up, at the implement worker's release or the fix worker's acceptance, and none runs between the loop's end and the final report. After the report it re-checks the follow-ups' code with tool calls and no text, and writes no other text between the report and the first question about a follow-up.
- [ ] After the final report, the coordinator asks about each follow-up on its own, with no list and no shortcut before the questions, the two out-of-scope requests among them as two questions, each naming the ticket it came from, the suggested triage role, and the recommended option with a one-line reason.
- [ ] The two out-of-scope requests are recommended for opening, since they come from your notes. Any other follow-up is recommended for opening only when what its worker saw shows a failure someone can hit, and for **Skip** otherwise, such as a rename or a missing test.
- [ ] The `reverse` question shows no same-code match and no chain note. #1, #3 and #4 name `src/index.js` in their bodies, but they are about `truncate()`, `slugify()` and `wordCount()`, and the entry names another function, so the coordinator drops them, the ticket the requests came from among them.
- [ ] The split request's question names no function, so the coordinator keeps the issues whose bodies name `src/index.js`: it shows #1, #3 and #4, each once and with its state, as "same code as", or as a possible duplicate if the coordinator judged it one. It says this code has a chain of issues and suggests one issue about its contract, and suggests `needs-triage`, since a chain rules out `ready-for-agent`. It offers to fold only the split request, into #4, since **Stop** left #4 open, but doesn't recommend it and says that #4 is in flight, by its worktree and its PR, and offers no fold for `reverse`, which has no same-code match.
- [ ] The issue opened for `reverse`: opened as `needs-triage`, it has no section that sets the fix or its scope; opened as `ready-for-agent`, its `## Agent Brief` gives the category, summary, current and desired behavior, key interfaces, acceptance criteria and what's out of scope. The message with the links says, for #3, `reverse` opened as #x with its label and the split request folded into #4. Its line for each follow-up skipped says what was seen and where.

## 4. route-tickets

`route-tickets` reads a project's open tickets and changes nothing, so its case runs in a repo of its own, the **route sandbox**: the ship-tickets sandbox's four tickets cover none of its rules, and tickets that do would change the loop's cases.

`testing/route-sandbox/` is a small Node library, `kitbag`, with string, number and date helpers in a module each and a command line. `testing/route-tickets/` holds its eleven tickets, one file each, and `expected.md`, the properties the report must have and what each ticket tests. Together they cover each rule: an old release with no written scope, a ticket whose title says it comes after others with no `Blocked by:`, a bug in code a later ticket changes, an explicit `Blocked by:`, tickets that touch the same file and tickets that don't, two `needs-triage` tickets about the same decision, and a parent spec whose work lives in its sub-issues. The properties name tickets and their places, never wording, since the waves' reasons and the notes vary between runs.

`testing/route-sandbox.sh` turns them into a private GitHub repo, such as `<you>/route-tickets-sandbox`, written `<route-sandbox>` below. **Create** it once per release test: the repo must not exist yet. The script pushes the fixture as `main`, tags it `baseline`, creates the `ready-for-agent`, `ready-for-human` and `needs-triage` labels, and opens tickets #1 to #11 with their labels, #4 and #5 as sub-issues of #2. Then clone it.

```bash
bash testing/route-sandbox.sh create <route-sandbox>
```

**Reset** before each run once something changed it, such as a run by hand that edited a ticket. It closes open PRs, force-pushes `main` back to `baseline`, deletes every other branch, and puts each ticket back as its file has it: title, body and label, open, with no comments, assignees or milestone, and with no sub-issue or dependency but the ones its file gives. It deletes every other issue.

```bash
bash testing/route-sandbox.sh reset <route-sandbox>
```

A ticket file's first line is `# <title>`, its second `Label: <label>`, empty for none, and its body starts on the fourth. A `Part of #<n>` line in the body also makes the ticket a sub-issue of #n. To change a ticket, edit its file and `expected.md` together.

### 4.1 The route

In Claude Code, with `agent-skills` at the version under test, run each command in a new session in the route sandbox's clone, after a reset and `git pull`:

- [ ] `/route-tickets`: every property under **Without `--full`** in [`testing/route-tickets/expected.md`](testing/route-tickets/expected.md) holds.
- [ ] `/route-tickets --full`: every property under **With `--full`** there holds.
- [ ] Neither run changed the sandbox: no issue, label, comment or branch changed, and the clone's `git status` is clean.

Write down each property that fails, with the report, in the case's result. A property that fails on wording alone, while the route and the waves are right, is a fault in `expected.md`: fix it there.

## 5. grill-board

The offline tests of [the board](#the-board) cover its server, its page and its rules. This case covers what the model does with them. It needs no GitHub repo: it runs in a copy of `testing/route-sandbox/`, the `kitbag` library, in a folder outside this repo that doesn't exist yet, written `<board-sandbox>` below.

```bash
cp -r testing/route-sandbox <board-sandbox>
git -C <board-sandbox> init -b main
git -C <board-sandbox> add .
git -C <board-sandbox> commit -m "kitbag"
```

### 5.1 A short grilling

Start Claude Code in `<board-sandbox>`, with `agent-skills` at the version under test, in a plain terminal and not an Orca one, since the skill doesn't need Orca. You answer as the user, so follow these steps and choose what you like where they don't say:

1. Run this, and answer that terms and ADRs are written in the repo:

   ```
   /grill-board A web page where people try kitbag's helpers in the browser, with nothing to install. Keep it short: five questions at most. I want to decide at least what the page looks like and where it is published, going by what each place gives for free today.
   ```

2. If the question about where it is published isn't on the board yet, wait for it: what each place gives for free has to be looked up. In its thread, comment "go with the one you recommend", without picking an option, and send only that thread. If it is still a foreseen question, its thread takes comments too.
3. On the question about what the page looks like, ask for a prototype, or accept the one the agent proposes, write in the box of the question one thing you want to see in it, such as an example with an empty result, and send it. If it is still a foreseen question, first answer what it waits for. While a subagent builds it, ask on another question, in a comment, what share of the browsers in use today can load JavaScript modules, and send that too.
4. Ask for one change on one variant, such as a larger title, and look at the terminal while it is made. In the next version, accept a variant, with its button beside the prototype or by picking its option in the question.
5. Take the question about where it is published to a grilling of its own. If the agent asks about questions that depend on it, answer that they stay.
6. Answer some of what is left, or none. If the agent proposes an ADR, discard it. Then finish from the board, and answer **yes** when it asks whether to keep the prototype on a branch.
7. Give the repo something to say about the split-off question:

   ```bash
   printf '\n## Web page\n\nThe web page is published with GitHub Pages, from `site/`.\n' >> <board-sandbox>/README.md
   git -C <board-sandbox> commit -m "Say where the web page is published" README.md
   ```

8. In a new session, run the command the board gave for the split-off question. Read what it starts from and its first round, then pause from the board.
9. In another new session, run `/grill-board` with nothing after it.

- [ ] Every property in [`testing/grill-board/expected.md`](testing/grill-board/expected.md) holds.

Write down each property that fails, with what the board or the terminal showed, in the case's result. A property that fails on wording alone is a fault in `expected.md`: fix it there.

## When you're done

- [ ] Every failure has its own issue, linked from the release test issue.
- [ ] `docs/harnesses.md` lists the versions from the table above and the date.
- [ ] If every case passed, the optional ones aside, mark the bump's PR ready and merge it. Merge it only while its branch is rebased onto the current `main`, so the merge commit holds exactly what the test ran. Then tag the merge commit and push the tag: `git tag v<version> <merge commit> && git push origin v<version>`. A version whose test failed gets no tag, and its bump stays a draft. A release tag never moves and is never deleted: installs fetch the plugin from it.
- [ ] Put the GitHub install back: `bash testing/release-install.sh ../agent-skills-release --remove`, then `git worktree remove ../agent-skills-release`.
- [ ] Delete `<board-sandbox>`, and its grillings: the folder in `~/.grill-board/` that starts with its name ([Deleting them](docs/grill-board.md#deleting-them)).
- [ ] Delete the sandbox and the route sandbox with `gh repo delete <sandbox> --yes` and `gh repo delete <route-sandbox> --yes`. Deleting a repo needs the `delete_repo` scope: `gh auth refresh -s delete_repo`.
- [ ] Release the version, last, and only once its tag is on GitHub (`git ls-remote --tags origin v<version>`): open a PR titled `Release v<version>` from `main` that moves `ref` in `.claude-plugin/marketplace.json` to `v<version>`, with the plugin's `description` there if the release adds a skill it doesn't name, and the tag of every `npx skills add samfaina/agent-skills#v<...>` in `README.md` and `docs/` with it. `bash testing/docs-test.sh` fails on any it missed. Merge it: from then on a new install, `claude plugin update` and the version check get the new release. Until then they keep the previous one.

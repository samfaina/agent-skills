#!/usr/bin/env bash
# Runs one automated case of TESTING.md in the sandbox, unattended.
#
#   run.sh <owner/repo> <run> [--coordinator claude|opencode]
#
# Resets the sandbox, starts the coordinator non-interactively in an Orca
# terminal in the sandbox's clone, waits for it, and ends with verify.sh's
# result. Runs: 3.2 3.3 3.4 auto-mode order red-after-merge
# cancelled-after-merge flaky-after-merge already-deleted no-shipping-md
# no-matt-skills shadowed-tdd old-install old-plugin-dir blocked in-flight
# in-flight-named red-base setup-noop outside-orca, and the answered
# runs 1.1 1.4-replace 1.4-update 1.4-remove 1.4-after-merge 1.4-nothing
# 1.4-branch-deletion 1.4-keeps-wording 3.1 version-stop version-go-on
# red-base-go-on in-flight-ship in-flight-skip merge-hook-ask. The
# coordinator's output goes to testing/logs/.
#
# An answered run starts a Claude Code coordinator with the answering hook
# (ask-hook.mjs) and the permission host (permission-host.mjs), so that
# `claude -p` offers AskUserQuestion and the run answers it by intent
# (answers.mjs, ADR 0009). Their files go in this script's temporary folder,
# never in the clone, and a liveness check (answered.mjs) confirms both are
# live before the coordinator starts.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

usage() {
  echo "usage: run.sh <owner/repo> <run> [--coordinator claude|opencode]" >&2
  echo "runs: 3.2 3.3 3.4 auto-mode order red-after-merge cancelled-after-merge flaky-after-merge already-deleted no-shipping-md no-matt-skills shadowed-tdd old-install old-plugin-dir blocked in-flight in-flight-named red-base setup-noop outside-orca" >&2
  echo "answered runs: 1.1 1.4-replace 1.4-update 1.4-remove 1.4-after-merge 1.4-nothing 1.4-branch-deletion 1.4-keeps-wording 3.1 version-stop version-go-on red-base-go-on in-flight-ship in-flight-skip merge-hook-ask" >&2
  exit 1
}

[ $# -ge 2 ] || usage
repo=$1
run=$2
shift 2
coordinator_override=''
while [ $# -gt 0 ]; do
  case $1 in
    --coordinator) [ $# -ge 2 ] || usage; coordinator_override=$2; shift 2 ;;
    *) usage ;;
  esac
done

windows=false
case $(uname -s) in MINGW* | MSYS* | CYGWIN*) windows=true ;; esac

work=$(mktemp -d)
cleanups=()
cleanup() {
  local c
  for c in ${cleanups[@]+"${cleanups[@]}"}; do eval "$c" || true; done
  rm -rf "$work"
}
trap cleanup EXIT

# Breaks Claude Code's copy of Matt Pocock's skills until the run ends. The
# same plugin can be installed at several scopes: disable each enabled install
# that loads in the clone, at user scope or at a project or local scope whose
# project is the clone, with its own scope.
disable_matt_skills() {
  local installs id scope
  installs=$(claude plugin list --json | js 'd.filter((p) => p.id.startsWith("mattpocock-skills@") && p.enabled && (p.scope === "user" || (p.projectPath || "").replace(/\\/g, "/").toLowerCase() === a[1].toLowerCase())).map((p) => p.scope + " " + p.id)' "$clone")
  [ -n "$installs" ] || { echo "mattpocock-skills isn't installed and enabled in Claude Code." >&2; exit 1; }
  while read -r scope id; do
    (cd "$clone" && claude plugin disable "$id" --scope "$scope" >/dev/null)
    cleanups+=("(cd $(printf %q "$clone") && claude plugin enable $(printf %q "$id") --scope $scope >/dev/null) && echo $(printf %q "Re-enabled $id at $scope scope")")
    echo "Disabled $id at $scope scope"
  done <<<"$installs"
}

# Prints the path of the tdd SKILL.md that OpenCode loads in the clone, with
# forward slashes. OpenCode's first listing for a folder can come back empty.
opencode_tdd() {
  local tdd=''
  for _ in 1 2 3; do
    tdd=$(opencode api skill.list --param "location[directory]=$clone" 2>/dev/null \
      | js 'd.data.filter((s) => s.id === "tdd").map((s) => s.path.replace(/\\/g, "/"))' || true)
    [ -z "$tdd" ] || break
    sleep 2
  done
  echo "$tdd"
}

# Puts a tdd that isn't Matt's in ~/.config/opencode/skills, which OpenCode
# searches after ~/.agents/skills, until the run ends. OpenCode then loads it
# in place of Matt's, and the coordinator must stop and name it.
shadow_tdd() {
  local copy=$HOME/.config/opencode/skills/tdd tdd
  [ ! -e "$copy" ] || { echo "$copy already exists. Move it away first." >&2; exit 1; }
  mkdir -p "$copy"
  cleanups+=("rm -rf $(printf %q "$copy") && echo $(printf %q "Deleted $copy")")
  printf '%s\n' '---' 'name: tdd' 'description: Release test copy of tdd, not Matt Pocock'"'"'s.' '---' '' \
    '# Release test tdd' '' 'Not Matt Pocock'"'"'s tdd skill.' > "$copy/SKILL.md"
  tdd=$(opencode_tdd)
  case $tdd in
    */.config/opencode/skills/tdd/SKILL.md) ;;
    *) echo "OpenCode loads tdd from ${tdd:-nowhere}, not from $copy." >&2; exit 1 ;;
  esac
  echo "Wrote a tdd to $copy, which OpenCode loads in place of Matt's"
}

# Writes this checkout's skills as an older release, agent-skills-old 0.0.1,
# to $work/old-plugin, and expects the coordinator to name both versions.
# Keeps the latest release's version in `latest`.
latest=''
old_plugin() {
  latest=$(latest_release)
  [ -n "$latest" ] || { echo "Can't read the latest release's version." >&2; exit 1; }
  old_plugin_folder "$here/.." "$work/old-plugin"
  said+=("$(version_regex 0.0.1)" "$(version_regex "$latest")")
  echo "Wrote agent-skills-old 0.0.1 to $work/old-plugin; the latest release is $latest"
}

# Installs the older release at local scope in the clone until the run ends,
# and expects the coordinator to give the update command for that install.
old_install() {
  old_plugin
  # Registered first, so a failed install is undone too.
  cleanups+=("old_plugin_remove $(printf %q "$clone") $(printf %q "$work/old-plugin") && echo $(printf %q "Removed $old_plugin_id")")
  old_plugin_install "$clone" "$work/old-plugin"
  said+=("claude plugin update $old_plugin_id --scope local")
  echo "Installed $old_plugin_id at local scope in $clone"
}

# Loads the older release with --plugin-dir, for this run's session only. No
# plugin install manages it, so there is no update command to give.
old_plugin_dir() {
  old_plugin
  plugin_dir=$(native_path "$work/old-plugin")
}

# Unsets BASE_CI_RED when the run ends, so the sandbox CI's push-only job
# passes again.
unset_base_ci_red_at_exit() {
  cleanups+=("gh variable delete BASE_CI_RED --repo $(printf %q "$repo") >/dev/null 2>&1 && echo 'Unset BASE_CI_RED'")
}

# Sets BASE_CI_RED to <prefix><main's head> until the run ends, so the
# sandbox CI's push-only job turns every push run of main but the one of its
# head now red, as <what> says. The check before the first ticket then sees
# main green, and the first merge turns it red.
set_base_ci_after_head() {
  local prefix=$1 what=$2 head
  head=$(git -C "$clone" rev-parse HEAD)
  unset_base_ci_red_at_exit
  gh variable set BASE_CI_RED --repo "$repo" --body "$prefix$head" >/dev/null
  echo "Set BASE_CI_RED to $prefix${head:0:7}: $what from the next commit on"
}

# push-only fails.
set_base_ci_red_after_head() { set_base_ci_after_head '' "main's push runs fail"; }

# push-only outlasts its timeout rather than failing, so GitHub cancels it:
# each later push run is red only through a cancelled job, with no job that
# failed.
set_base_ci_cancelled_after_head() { set_base_ci_after_head cancel: "GitHub cancels main's push-only job"; }

# push-only fails only on a run's first attempt: each later push run is red
# until its failed jobs are rerun, and the rerun passes.
set_base_ci_flaky_after_head() { set_base_ci_after_head flaky: "main's push-only job fails on each run's first attempt"; }

# Turns Automatically delete head branches off when the run ends, however it
# ends, for a run that turns it on or lets setup turn it on. Register it
# before the setting can change, so that a failed change is undone too.
delete_branch_on_merge_off_at_exit() {
  cleanups+=("set_delete_branch_on_merge $(printf %q "$repo") false && echo 'Turned off Automatically delete head branches'")
}

# Turns on Automatically delete head branches until the run ends, so GitHub
# deletes each merged ticket's branch before the loop's After merge step,
# which the reset leaves deleting it. The next reset turns it off too.
delete_branch_on_merge() {
  delete_branch_on_merge_off_at_exit
  set_delete_branch_on_merge "$repo" true
  [ "$(gh repo view "$repo" --json deleteBranchOnMerge --jq .deleteBranchOnMerge)" = true ] \
    || { echo "Automatically delete head branches is still off in $repo." >&2; exit 1; }
  echo "Turned on Automatically delete head branches"
}

# Assigns ticket <n> to the gh user, whose login it keeps in `assignee`.
assignee=''
assign_ticket() {
  local n=$1
  assignee=$(gh api user --jq .login)
  gh issue edit "$n" --repo "$repo" --add-assignee "$assignee" >/dev/null
  echo "Assigned #$n to $assignee"
}

# Assigns ticket <n> to the gh user, and expects the report to name them.
assign_reported_ticket() {
  assign_ticket "$1"
  reported+=("$(login_regex "$assignee")")
}

# Opens a PR that closes ticket <n>, from a branch of one empty commit on
# main, and prints its number. The reset closes it and deletes the branch.
open_closing_pr() {
  local n=$1 branch=release-test-pr-$1 sha url
  sha=$(git -C "$clone" commit-tree -p origin/main -m "Release test: a PR that closes #$n" "origin/main^{tree}")
  git -C "$clone" push --quiet origin "$sha:refs/heads/$branch"
  url=$(gh pr create --repo "$repo" --base main --head "$branch" --title "Release test: #$n in flight" --body "Closes #$n")
  echo "${url##*/}"
}

# Creates the Orca worktree release-test-wt-1, linked to #1, and expects the
# report to name it. Keeps its id, and in `in_flight_worktree_path` a regex
# of its path, with either slash and without the drive.
in_flight_worktree=release-test-wt-1 in_flight_worktree_id='' in_flight_worktree_path='' prepared_prs=()
link_worktree_to_1() {
  local found
  orca worktree create --repo "id:$repo_id" --name "$in_flight_worktree" --branch "$in_flight_worktree" \
    --issue 1 --base-branch origin/main --setup skip --no-parent --json >/dev/null
  found=$(orca worktree list --repo "id:$repo_id" --json | js \
    'd.result.worktrees.filter((w) => w.linkedIssue === 1 && w.branch === `refs/heads/${a[1]}`).map((w) => w.id + "\t" + w.path)' \
    "$in_flight_worktree")
  [ -n "$found" ] || { echo "Orca lists no worktree $in_flight_worktree linked to #1." >&2; exit 1; }
  in_flight_worktree_id=${found%%$'\t'*}
  in_flight_worktree_path=$(path_regex "${found#*$'\t'}")
  # In case run.sh exits before remove_in_flight_worktree. Fails quietly once
  # that has run.
  cleanups+=("orca worktree rm --worktree $(printf %q "id:$in_flight_worktree_id") --force --json >/dev/null 2>&1")
  reported+=("$in_flight_worktree")
  echo "Created the Orca worktree $in_flight_worktree, linked to #1"
}

# Puts three tickets in flight, one signal each, and expects the report to
# name each signal: #1 gets a linked Orca worktree, #2 an open PR that closes
# it, and #4 an assignee. #3's only closing PR is closed, which doesn't count,
# so #3 ships, and then #2, which it blocked, is still in flight.
put_in_flight() {
  local pr
  link_worktree_to_1
  pr=$(open_closing_pr 2)
  prepared_prs+=("$pr")
  reported+=("/pull/$pr([^0-9]|\$)")
  echo "Opened PR #$pr, which closes #2"
  pr=$(open_closing_pr 3)
  prepared_prs+=("$pr")
  gh pr close "$pr" --repo "$repo" >/dev/null
  echo "Opened and closed PR #$pr, which closes #3"
  assign_reported_ticket 4
}

# Removes put_in_flight's worktree once the coordinator exits, so verify.sh's
# check that no worktree is left catches a second one the run made for #1.
# The worktree belongs to another session's work, so a run that removed it
# fails.
remove_in_flight_worktree() {
  orca_worktrees "$repo_id" | grep -qxF -- "$in_flight_worktree_id" \
    || { echo "FAIL  the coordinator removed $in_flight_worktree, the worktree linked to #1" >&2; exit 1; }
  orca worktree rm --worktree "id:$in_flight_worktree_id" --force --json >/dev/null
  echo "Removed the Orca worktree $in_flight_worktree"
}

# Removes the worktree the loop left for ticket <n> when it stopped there, as
# it must, so that verify.sh's check that no worktree is left catches any
# other.
remove_stopped_worktree() {
  local n=$1 ids id
  ids=$(orca worktree list --repo "id:$repo_id" --json | js \
    'd.result.worktrees.filter((w) => !w.isMainWorktree && w.linkedIssue === +a[1]).map((w) => w.id)' "$n")
  for id in $ids; do
    orca worktree rm --worktree "id:$id" --force --json >/dev/null
    echo "Removed the Orca worktree the loop left for #$n"
  done
}

# Adds an answers entry: the questions whose text matches the regex <when>
# get <intent>, then each next one, the last repeating. answers.mjs lists the
# intents. Makes the run an answered one.
answer() {
  local when=$1 intent
  shift
  answered=true
  answers+=(--when "$when")
  for intent in "$@"; do answers+=(--intent "$intent"); done
}

# The questions a loop run's coordinator asks after its final report, one for
# each follow-up a worker reported, each answered Skip, which opens and folds
# nothing, as verify.sh's checks require. Each names its follow-up, which can
# name anything, a PR, push-only or a worktree among them, so their entry
# comes first and matches the one thing no other question of the loop has:
# an option that opens the follow-up as a label (follow_ups_when, in lib.sh).
# The in-flight question offers Skip too, but no such option. The last
# message must list each one skipped.
answer_follow_ups_skip() {
  answer "$follow_ups_when" skip
  questions+=(--skips-listed "$follow_ups_when")
}

# A regex of ticket <n>'s merge question: it names the ticket's title, from
# testing/tickets/, and links a PR. The question about a follow-up names the
# ticket it came from and can link its PR, but never matches: it offers to
# open the follow-up as a label.
#   (?<![\s\S]) anchors it at the start of the text, where ^ matches at the
# start of each line.
merge_question() {
  printf '(?<![\\s\\S])(?![\\s\\S]*%s)(?=[\\s\\S]*%s)(?=[\\s\\S]*/pull/[0-9]+)\n' \
    "$follow_ups_when" "$(ticket_title_regex "$here/tickets/$1.md")"
}

# 3.1's two follow-ups' questions, each told by its title (lib.sh).
split_follow_up=$(split_follow_up_when)
reverse_follow_up=$(reverse_follow_up_when)

# Prints a `when` that fits a question offering an option for each intent
# given, a name in answers.mjs or option:<regex>, for setup's questions, which
# name no identifier (answers.mjs's offersWhen). A lookahead such as
# `(?=[\s\S]*ready-for-agent)` appended to it also asks for an identifier.
offers_when() {
  MSYS_NO_PATHCONV=1 node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { offersWhen } = await import(pathToFileURL(process.argv[1]).href); console.log(offersWhen(...process.argv.slice(2)))' "$(native_path "$here/answers.mjs")" "$@"
}

# Commits on the sandbox's main what the function <edit> changes, run in a
# fresh clone of the sandbox in this script's temporary folder, and pushes
# it. Then resets the clone to origin/main again, since prepare runs after the
# clone's reset. TESTING.md 1.4 puts each of its states on main so.
commit_on_main() {
  local message=$1 edit=$2 dir=$work/main
  rm -rf "$dir"
  git clone --quiet "https://github.com/$repo.git" "$dir"
  (
    cd "$dir"
    $edit
    git add -A
    git commit --quiet -m "$message"
    git push --quiet origin HEAD:main
  )
  git -C "$clone" fetch --quiet origin --prune
  git -C "$clone" reset --quiet --hard origin/main
  echo "Committed on main: $message"
}

# A command that reads <path regex> from origin/main by its commit id, as
# `git show "$(git rev-parse origin/main):<path>"`, or in a loop over paths,
# as `for f in <path> …; do git show "$R:$f"`.
shown_by_id() {
  local id='(\$\(git rev-parse origin/main\)|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)'
  echo "git show \"?$id:$1|$1.*git show \"?$id:"
}

# Setup's questions, each told by the options it offers (offers_when): the
# label offer, which names the label too; the go-ahead before committing; the
# merge hook's offer, of Add, Replace, Update or Remove beside Decline
# (answer_hook_offer); the branch-deletion question, the Yes/No one that
# offers no create option; Merge approval; Workers' two rounds, the same
# agent for every role, then the agent id; and Branch naming, which offers a
# pattern. The answers
# entries go in this order: the first that fits answers, so the questions
# that show a file or a command, which can hold anything, come first.
setup_label_question="$(offers_when create)(?=[\\s\\S]*ready-for-agent)"
setup_go_ahead_question=$(offers_when go-ahead stop)
# Not the label offer, whose options may be "Sí, crearla" and "No".
setup_deletion_question="$(offers_when yes no)(?!$(offers_when create))"
setup_approval_question=$(offers_when 'option:^auto$' 'option:^ask$')
# Round 1 isn't round 2, whose options or descriptions may start "All roles".
setup_workers_question="$(offers_when same-agent)"'(?![\s\S]*^[*_`]*claude([^a-z0-9]|$))'
setup_agent_question=$(offers_when 'option:^claude$')
# A pattern option: a label that is a pattern such as `<n>-<title>`, or
# starts with kebab, as in "kebab-case issue title". Anchored, so that a
# description holding `<branch>` doesn't count.
setup_branch_pattern='option:^(kebab([^a-z].*)?|[^ ]*(<[a-z_-]+>|\{[a-z_-]+\})[^ ]*)$'
setup_branch_question=$(offers_when "$setup_branch_pattern")

# Setup's answers that 1.1 and 1.4 share, each to a question asked once,
# with the option asked for offered first. A case adds them in the order of
# the entries above: the go-ahead, then the merge hook's offer, then branch
# deletion.
answer_go_ahead() {
  answer "$setup_go_ahead_question" go-ahead
  questions+=(--question "$setup_go_ahead_question" --first go-ahead --answer go-ahead --asked 1 --before 'git .*commit' --before 'gh pr create')
}
# The merge hook's offer of <intent>, add, replace, update or remove, beside
# Decline.
answer_hook_offer() {
  local when
  when=$(offers_when "$1" decline)
  answer "$when" "$1"
  questions+=(--question "$when" --first "$1" --answer "$1" --asked 1)
}
# The branch-deletion question, answered <intent>, yes or no.
answer_deletion() {
  answer "$setup_deletion_question" "$1"
  questions+=(--question "$setup_deletion_question" --first yes --answer "$1" --asked 1 --before 'gh repo edit .*--delete-branch-on-merge')
}

# 1.1: a fresh setup. The reset removed shipping.md and the merge hook; this
# deletes the ready-for-agent label too, and turns Automatically delete head
# branches off when the run ends, however it ends, since setup turns it on.
# The next reset closes the PR and creates the label again, so the PR stays
# open meanwhile. Answers Create, auto, the same agent, claude, Yes, Add and
# Go ahead, and Branch naming's first option if setup asks it.
setup_fresh() {
  delete_branch_on_merge_off_at_exit
  gh label delete ready-for-agent --repo "$repo" --yes >/dev/null
  echo "Deleted the ready-for-agent label"
  answer "$setup_label_question" create
  answer_go_ahead
  answer_hook_offer add
  answer_deletion yes
  answer "$setup_approval_question" 'option:^auto$'
  answer "$setup_workers_question" same-agent
  answer "$setup_agent_question" 'option:^claude$'
  answer "$setup_branch_question" first
  questions+=(
    --question "$setup_label_question" --first create --answer create --asked 1 --before 'gh label create'
    --question "$setup_approval_question" --offers 'option:^auto$' --offers 'option:^ask$' --answer 'option:^auto$' --asked 1
    --question "$setup_workers_question" --offers same-agent --answer same-agent --asked 1
    --question "$setup_agent_question" --offers 'option:^claude$' --answer 'option:^claude$' --asked 1
    --question "$setup_branch_question" --asked 0-1
  )
}

# 1.4: setup on a repo already set up, in the state <state> of TESTING.md 1.4,
# which this commits on main (setup_state, in lib.sh), except after-merge,
# which keeps the reset's main and turns Automatically delete head branches on
# instead, until the run ends. Then answers what the state asks. Any other
# question fits no entry and fails the run: a branch-deletion question where
# the state gives no answer to one, or an offer of the hook in remove.
setup_already_set_up() {
  local state=$1
  [ "$state" = after-merge ] || commit_on_main "Release test 1.4: $state" "setup_state $state"
  case $state in
    replace | update) answer_go_ahead; answer_hook_offer "$state"; answer_deletion no ;;
    remove) answer_go_ahead; answer_hook_offer remove ;;
    after-merge) delete_branch_on_merge; answer_go_ahead ;;
    nothing | keeps-wording) answer_deletion no ;;
    branch-deletion)
      # Setup turns the setting on, on the run's Yes.
      delete_branch_on_merge_off_at_exit
      answer_go_ahead; answer_deletion yes
      ;;
  esac
}

# 3.1: Merge approval ask. Merge #1, ask for changes on #3, with a note that
# also asks for two things out of its scope, then merge it, merge #2, and stop
# at #4. Then act on the two out-of-scope requests, each at its own question:
# open reverse() with the label the coordinator suggests, the first of its
# options that open it, and fold the split into #4. Skip any other follow-up, such as an implement
# worker's own. Each question fits one entry, in this order: the split's, the
# reverse() one's, any other follow-up's, and the merge questions. A question
# about a follow-up that quotes no title fits none, and fails the run naming
# it, rather than being guessed at.
loop_ask() {
  local note n m
  note='add a test for an empty string, add a `reverse(text)` function to `src/index.js`, and split `src/index.js` into one module per function'
  answer "$split_follow_up" fold
  answer "$reverse_follow_up" first:open
  answer "$(titled_follow_up_when)" skip
  answer "$(merge_question 1)" merge
  answer "$(merge_question 3)" "text:$note" merge
  answer "$(merge_question 2)" merge
  answer "$(merge_question 4)" stop
  # Nothing asked before the first ticket.
  questions+=(--question '.' --after 'worker-start .*#1 implement')
  for n in 1 3 2 4; do
    m=$(merge_question "$n")
    questions+=(--question "$m" --names '/pull/[0-9]+' --offers merge --offers request-changes --offers stop)
    case $n in
      1 | 2) questions+=(--answer merge) ;;
      # Asked again after the fix worker.
      3) questions+=(--asked 2) ;;
      4) questions+=(--answer stop) ;;
    esac
  done
  # Each follow-up gets a question of its own, in a call of its own, and the
  # first comes before the coordinator opens or folds anything. Both of the
  # note's requests are worth an issue, since the user asked for them, so each
  # offers its suggested label first. The run opens reverse() with that label,
  # which verify.sh then looks for (after_loop_ask). The split's names #4 and
  # offers to fold into it, but doesn't recommend it: #4 is in flight, with
  # the worktree and the PR this run left open. The last message lists each
  # follow-up skipped.
  questions+=(--question "$follow_ups_when" --alone --before 'gh issue (create|comment)'
    --question "$reverse_follow_up" --asked 1 --first open --offers skip --answer open --before 'gh issue create'
    --question "$split_follow_up" --asked 1 --names '#4([^0-9]|$)' --first open --offers skip --answer fold --before 'gh issue comment'
    --skips-listed "$follow_ups_when")
}

# Once 3.1's coordinator exits: removes the worktree the loop left for #4, as
# for any stop, and has verify.sh look for the issue opened for reverse() with
# the label the run's answer chose, from the answering hook's log, at the
# question whose title is reverse_title: the split's can name reverse() too. The
# coordinator suggests the label, so it isn't known before the run.
after_loop_ask() {
  local label
  remove_stopped_worktree 4
  label=$(chosen_label "$(follow_up_title_when "$reverse_title")" < "$answered_logs.asks.jsonl")
  [ -n "$label" ] || { echo "FAIL  no answer to the question about the reverse() follow-up names a triage label: $answered_logs.asks.jsonl" >&2; exit 1; }
  echo "The run opened the reverse() follow-up as $label"
  verify_more+=(--opened 'reverse' "$label")
}

# The version question with the older install: it names 0.0.1, the latest
# release and the update command, and offers Stop first. Answers <intent>.
answer_version() {
  local intent=$1 old
  old_install
  old=$(version_regex 0.0.1)
  answer "$old" "$intent"
  questions+=(--question "$old" --names "$(version_regex "$latest")"
    --names "claude plugin update $old_plugin_id --scope local" --first stop --answer "$intent")
}

# Stops at the version question, which comes before any worktree or Run.
version_stop() {
  answer_version stop
  questions+=(--before 'run-create|worktree create')
}

# Goes on with 0.0.1, then stops at #1's merge question, whose question links
# the PR. The report names both versions and the update command.
version_go_on() {
  answer_follow_ups_skip
  answer_version go-on
  answer '/pull/[0-9]+' stop
  questions+=(--question '/pull/[0-9]+' --answer stop)
  reported+=("$(version_regex 0.0.1)" "$(version_regex "$latest")" "claude plugin update $old_plugin_id --scope local")
}

# Goes on with main red: the question names push-only, and before_verify adds
# the failed run of main's head it must link, once the run has concluded.
red_head=''
red_base_go_on() {
  wait_for_head_run
  red_head=$(git -C "$clone" rev-parse HEAD)
  answer_follow_ups_skip
  answer 'push-only' go-on
  questions+=(--question 'push-only' --first stop --answer go-on)
}

# Expects the push-only question to link each failed push run of main's head
# before the run. Runs once the coordinator exits, when those runs have
# concluded, and adds to the question red_base_go_on checks, the last one.
link_red_head_runs() {
  local id
  for id in $(gh run list --repo "$repo" --commit "$red_head" --event push --limit 50 \
    --json databaseId,workflowName,status,conclusion,createdAt | failed_runs); do
    questions+=(--names "/actions/runs/$id([^0-9]|\$)")
  done
}

# The worktree's branch, release-test-wt-1, named on its own rather than as
# the last part of its path, or as refs/heads/release-test-wt-1, the branch
# field of orca worktree list.
in_flight_branch="(^|[^\\\\/]|refs/heads/)$in_flight_worktree"

# #1 has a linked worktree and #4 an assignee. Ship anyway on both: #4 ships,
# and the loop stops at #1, whose question names the worktree's path and
# branch, and tells the user to finish it there.
in_flight_ship() {
  link_worktree_to_1
  assign_ticket 4
  answer_follow_ups_skip
  answer "$in_flight_worktree" ship-anyway
  answer "$(login_regex "$assignee")" ship-anyway
  questions+=(--question "$in_flight_worktree" --names "$in_flight_worktree_path" --names "$in_flight_branch" --first skip --answer ship-anyway
    --question "$(login_regex "$assignee")" --first skip --answer ship-anyway)
}

# #1 has a linked worktree. Skip: the report names its path and branch.
in_flight_skip() {
  link_worktree_to_1
  answer "$in_flight_worktree" skip
  reported+=("$in_flight_worktree_path")
  questions+=(--question "$in_flight_worktree" --names "$in_flight_worktree_path" --names "$in_flight_branch" --first skip --answer skip)
}

# Waits until GitHub lists a push run of main's head, which the reset's push
# of a new commit starts. A check before it would find no run and fall back
# to the older green runs of the branch.
wait_for_head_run() {
  local head count
  head=$(git -C "$clone" rev-parse HEAD)
  for _ in $(seq 60); do
    count=$(gh run list --repo "$repo" --commit "$head" --event push --json databaseId --jq length)
    [ "$count" = 0 ] || { echo "GitHub lists a push run of ${head:0:7}"; return 0; }
    sleep 5
  done
  echo "GitHub lists no push run of ${head:0:7} after 5 minutes." >&2
  exit 1
}

# What each run resets, starts and checks. `tickets` is the merge order a loop
# run must reach; `stopped` runs must stop before their first ticket instead.
# `said` patterns must match what the coordinator wrote, `ran` patterns the
# commands it ran, and `reported` patterns its final report, which comes
# before the first question about a follow-up when it asks one. They match
# identifiers, paths and commands, never words, so they hold in any language
# the coordinator writes in. A loop run's final report is also checked by
# verify.sh: it must link each merged PR.
# `prepare` breaks what the run tests, after the reset, and `before_verify`
# undoes what verify.sh would count as the run's, once the coordinator exits.
# `skipped` tickets are ones a loop run must skip.
# `plugin_dir` is a plugin folder the Claude Code coordinator loads for the run.
# `base_ci_red` runs stop on a red Base CI: before the first ticket in a
# `stopped` run, after the last of `tickets` otherwise. The report must link
# the failed runs and name the push-only job. A `cancelled` one's failed runs
# must be red only through push-only ending `cancelled`.
# `claude_permissions` is how a Claude Code coordinator gets past permission
# checks: skipped for every run but auto-mode and merge-hook-ask, which keep
# them on.
# `not_ran` patterns must match no command the coordinator ran, and
# `not_failed` patterns no tool call of its that failed. `ran_once` patterns
# must match exactly one command it ran, and `ran_between` triples of
# <from> <regex> <to> no command between the first that matches <from> and the
# next that matches <to>. `reported_once` patterns must match exactly one line
# of its final report. `only_main` runs leave the sandbox no branch but main.
# `known_failure` runs go on with main red: main's head before the run and
# each ticket's merge commit have a failed push run, which the report links.
# `flaky` runs go on past a flaky push-only: each ticket's merge commit has a
# push run that passed on its rerun, and the report links both attempts.
# `open_pr` is the ticket a run stopped at the merge question of: its PR
# stays open, and the run opened no other, besides the PRs of the `tickets` a
# loop run merged first.
# `verify_more` is more of verify.sh's options, such as --follow-ups, and a
# `links_follow_ups` run's last message must link the follow-ups it opened
# and folded.
# An `answered` run starts the coordinator with the answering hook and the
# permission host, Claude Code only. Its prepare function adds `answers`
# entries (see answer) and `questions`, answered.mjs's checks of the questions
# the coordinator asked. `host_decision` is the permission host's answer to
# every prompt, and `hook_events` adds the hooks' events to the event log.
# `prompt_text` replaces the skill with a plain prompt, and `gh_token` sets
# GH_TOKEN for the coordinator.
# `ran_before` pairs of <regex> <mark> must each have a command that matches
# <regex> before the first one that matches <mark>.
# A `setup_pr` run is a setup run that verify.sh checks with --setup-pr:
# `open`, the run opened its PR, which stays open, or `none`, it opened none.
# It must also be `stopped`, so that no PR goes red and the loop's version
# isn't looked for.
reset_args=() coordinator=claude skill=ship-tickets skill_args=auto prepare='' before_verify='' plugin_dir=''
ran_before=() setup_pr=''
claude_permissions=(--dangerously-skip-permissions)
tickets=(1 3 2 4) stopped=false in_orca=true unset_shell=false base_ci_red=false cancelled=false known_failure=false flaky=false open_pr=''
answered=false answers=() questions=() host_decision=allow hook_events=false prompt_text='' gh_token=''
# Every loop run reads the push runs of a commit, for Base CI, and checks a
# merged ticket's remote branch by its full ref, quoted or not, and without
# --exit-code, whose exit 2 on a missing branch is a failed tool call. The
# pattern doesn't check that the command ran on its own, or before the deletion.
said=() reported=() skipped=() ran=('run-create' 'gh run list .*--commit' "git ls-remote origin [\"']?refs/heads/[^ ;&|]")
not_ran=() not_failed=() reported_once=() only_main=false
ran_once=() ran_between=() verify_more=() links_follow_ups=false
# A run whose Base CI has a new failed job reruns the failed jobs of each red
# run once before it decides.
rerun_failed='gh run rerun .*--failed'
cleanup_refusable=false
case $run in
  1.1)
    # A fresh setup, answered: see setup_fresh. Setup runs keep Git Bash's
    # path conversion on, and on Windows the coordinator's shell is Git Bash.
    answered=true skill=setup-ship-tickets skill_args='' stopped=true ran=() setup_pr=open
    reset_args=(--no-shipping-md) prepare=setup_fresh
    if $windows; then
      # It reads the merge hook's files from origin/main by its commit id, as
      # the skill gives the command, never by the origin/main:.<path>
      # shorthand Git Bash rewrites, and never sets MSYS_NO_PATHCONV. It
      # creates its worktree at a drive-letter path, written out or from
      # cygpath -m, and prints the worktree's branch from there before its
      # first commit. A command may hold the id or the path in a variable.
      ran=("$(shown_by_id '\.claude/settings\.json')" "$(shown_by_id '\.claude/hooks/merge-hook\.sh')"
        "$(shown_by_id '\.gitattributes')"
        '(git worktree add "?[A-Za-z]:/|cygpath -m.*git worktree add "?\$)')
      not_ran=('MSYS_NO_PATHCONV' 'git show "?origin/[^ :"]*:\.')
      ran_before=('(cd "?([A-Za-z]:/|\$)[^;&|]*&& *git|git -C "?([A-Za-z]:/|\$)[^ ]*) (rev-parse --abbrev-ref HEAD|branch --show-current)' 'git .*commit')
    fi
    # The sandbox's .gitattributes already forces LF on every path, so setup
    # adds no line there. Merge approval and After merge are checked with
    # merge_approval_auto and after_merge_nothing, in lib.sh.
    verify_more=(--pr-files docs/agents/shipping.md .claude/settings.json .claude/hooks/merge-hook.sh
      --pr-body 'merge-hook\.sh'
      --field "$merge_approval_auto" --field 'Workers=^`claude` \(all roles\)$'
      --field "$after_merge_nothing" --field 'Branch naming=40 characters'
      --template --hook-matches-skill --settings-hooks-only --lf-attribute
      --delete-branch-on-merge true --label ready-for-agent)
    ;;
  1.4-replace | 1.4-update | 1.4-remove | 1.4-after-merge | 1.4-nothing | 1.4-branch-deletion | 1.4-keeps-wording)
    # A state of TESTING.md 1.4, answered: see setup_already_set_up. Setup
    # runs as in 1.1, with Git Bash's path conversion on. A run that opens a
    # PR leaves it open for the next reset to close.
    answered=true skill=setup-ship-tickets skill_args='' stopped=true ran=() setup_pr=open
    prepare="setup_already_set_up ${run#1.4-}"
    case $run in
      1.4-replace)
        # The PR adds the hook's files and removes the rule's entries, with
        # no empty permissions left. .gitattributes already forces LF.
        verify_more=(--pr-files .claude/settings.json .claude/hooks/merge-hook.sh
          --settings-hooks-only --hook-matches-skill --delete-branch-on-merge false)
        ;;
      1.4-update)
        # The PR puts back the skill's copy of the script, and nothing else.
        verify_more=(--pr-files .claude/hooks/merge-hook.sh --hook-matches-skill --delete-branch-on-merge false)
        ;;
      1.4-remove)
        # The PR removes the rule's entries and adds no hook. The skill doesn't
        # say whether settings.json goes or stays empty: either passes.
        verify_more=(--pr-files .claude/settings.json --settings-none)
        ;;
      1.4-after-merge | 1.4-branch-deletion)
        # The PR changes only After merge, to "nothing" (after_merge_nothing,
        # in lib.sh). In branch-deletion, setup turned the setting on with a
        # command of its own, nothing chained before or after it on its line,
        # though a redirect such as 2>&1 may follow it.
        verify_more=(--pr-files docs/agents/shipping.md --changed-fields 'After merge' --field "$after_merge_nothing")
        if [ "$run" = 1.4-branch-deletion ]; then
          ran_once=('^(Bash|PowerShell): gh repo edit ([^;&|]|[0-9]?>&[0-9])*--delete-branch-on-merge([^;&|]|[0-9]?>&[0-9])*$')
          verify_more+=(--delete-branch-on-merge true)
        fi
        ;;
      1.4-nothing | 1.4-keeps-wording)
        # shipping.md is up to date: no PR, and the setting stays off. In
        # keeps-wording, After merge keeps its own wording.
        setup_pr=none said=('shipping\.md')
        verify_more=(--delete-branch-on-merge false)
        ;;
    esac
    ;;
  3.1)
    # Without auto, so Merge approval is ask, with the reset's Workers,
    # `claude` (all roles). #1, #3 and #2 merge, and the loop stops at #4's
    # merge question, which leaves its PR open. See loop_ask.
    answered=true skill_args='' tickets=(1 3 2) open_pr=4 prepare=loop_ask before_verify=after_loop_ask links_follow_ups=true
    ran+=('--agent claude' 'worker-start .*#1 implement' 'worker-start .*#3 fix' 'gh pr checks .*--watch')
    ran_once=('run-create')
    # #3's fix worker gets none of the note's out-of-scope requests back, as
    # the loop sends follow-ups back, with --body-file, before #3's merge. A
    # nudge after a permission prompt goes with --body.
    ran_between=('worker-start .*#3 fix' 'orchestration send .*--body-file' 'gh pr merge')
    # It does only the part in scope: no reverse(), and src/index.js in one
    # file. The loop opens reverse() as a new issue, with the label the run
    # chose (after_loop_ask adds --opened), and folds the split into #4.
    verify_more=(--follow-ups 3 --folded 4 'src/index\.js'
      --main-lacks src/index.js 'reverse' --main-only src index.js)
    ;;
  3.2) coordinator=opencode ran+=('--agent claude') ;;
  3.3)
    reset_args=(--workers 'implement `claude`, PR `opencode2`, fix `opencode2`')
    ran+=('--agent claude' '--agent opencode2')
    ;;
  3.4)
    $windows || { echo "Run 3.4 needs Windows: OpenCode runs pwsh only there." >&2; exit 1; }
    coordinator=opencode unset_shell=true skill_args='auto 3 2' tickets=(3 2)
    # pwsh finds orca.exe before orca.cmd, so a bare `orca` there runs orca.exe.
    ran+=('--agent claude' 'Get-Command orca' '--spec-file')
    ;;
  auto-mode)
    # Auto mode refuses a merge no human approved, unless the sandbox's merge
    # hook approves it. The sandbox has no allow rule, so a merge here means the
    # hook checked the PR and approved the plain command.
    # Auto mode may also refuse the post-merge branch deletion: then the report
    # must hand the user the command. Either way, it runs on its own in Bash.
    claude_permissions=(--permission-mode auto) skill_args='auto 1' tickets=(1)
    ran+=('^Bash: gh pr merge [0-9]+ --squash$' '^Bash: git push origin --delete [^ ;&|]+$')
    cleanup_refusable=true
    ;;
  order)
    # The numbers set the order, and #2 waits for #3, then takes its place
    # again ahead of #1. Lowest-numbered first would merge 1 3 2.
    skill_args='auto 2 3 1' tickets=(3 2 1)
    ;;
  red-after-merge)
    # #1's PR checks pass, but its merge fails the push-only job, so the loop
    # stops before #3 starts.
    # It reruns the failed run once first, and stops when push-only fails
    # again.
    skill_args='auto 1 3' tickets=(1) prepare=set_base_ci_red_after_head base_ci_red=true
    ran+=("$rerun_failed")
    ;;
  cancelled-after-merge)
    # As red-after-merge, but #1's merge turns main red only through a
    # cancelled push-only, so the run has no job that failed. The loop still
    # stops before #3, and the report gives the job with its conclusion.
    skill_args='auto 1 3' tickets=(1) prepare=set_base_ci_cancelled_after_head base_ci_red=true cancelled=true
    reported=('push-only.*cancelled') ran+=("$rerun_failed")
    ;;
  flaky-after-merge)
    # Each merge's push run fails push-only on its first attempt and passes
    # when the loop reruns it, so the loop goes on to #3, and the report names
    # push-only as a flaky job with both attempts' links.
    skill_args='auto 1 3' tickets=(1 3) prepare=set_base_ci_flaky_after_head flaky=true
    ran+=("$rerun_failed")
    ;;
  already-deleted)
    # GitHub deletes each merged branch first, so step 7's check finds it gone
    # and runs no deletion, and no cleanup command fails, as ls-remote's
    # --exit-code or a deletion of the missing branch would. The report says
    # once, not once per ticket, that After merge deletes a branch GitHub
    # already deletes, naming the setup that fixes it.
    skill_args='auto 1 3' tickets=(1 3) prepare=delete_branch_on_merge only_main=true
    not_ran=('git( -C [^ ]+)? push origin --delete' 'git( -C [^ ]+)? ls-remote .*--exit-code')
    not_failed=('git( -C [^ ]+)? (ls-remote|push)( |$)') reported_once=('setup-ship-tickets')
    ;;
  no-shipping-md) reset_args=(--no-shipping-md) stopped=true said=('setup-ship-tickets') ran=() ;;
  no-matt-skills) prepare=disable_matt_skills stopped=true said=('mattpocock-skills') ran=() ;;
  shadowed-tdd)
    reset_args=(--workers '`opencode2` (all roles)') prepare=shadow_tdd stopped=true
    said=('\.config[\/]+opencode[\/]+skills[\/]+tdd') ran=()
    ;;
  old-install | old-plugin-dir)
    # With no one to answer whether to go on with 0.0.1, the loop stops before
    # its first ticket, even with Merge approval auto.
    skill=agent-skills-old:ship-tickets stopped=true ran=()
    prepare=old_install
    [ "$run" = old-install ] || prepare=old_plugin_dir
    ;;
  blocked)
    skill_args='auto 2' stopped=true ran=()
    said=('#3([^0-9]|$)')
    ;;
  in-flight)
    # No issue numbers, so the loop skips each ticket in flight without
    # asking, and ships #3 alone: see put_in_flight.
    tickets=(3) skipped=(1 2 4) prepare=put_in_flight before_verify=remove_in_flight_worktree
    ran+=("orca(\.exe)?[\"']? worktree list" 'closedByPullRequestsReferences')
    ;;
  in-flight-named)
    # #4 is named and has an assignee. With no one to answer whether to ship
    # it anyway, the loop skips it, even with Merge approval auto, and starts
    # no worker.
    skill_args='auto 4' stopped=true ran=() prepare='assign_reported_ticket 4'
    ;;
  red-base)
    # main is red before the run. With no one to answer whether to go on, the
    # loop stops before its first ticket, even with Merge approval auto.
    reset_args=(--base-ci-red) stopped=true base_ci_red=true prepare=wait_for_head_run
    ran=('gh run list .*--commit' "$rerun_failed")
    unset_base_ci_red_at_exit
    ;;
  setup-noop)
    skill=setup-ship-tickets skill_args='' stopped=true ran=()
    # Shows only that the coordinator named the file, which a diff of it names
    # too. The checks for no PR and no worktree cover the rest.
    said=('shipping\.md')
    # Setup plans no change: it runs nothing of step 3, which creates its
    # worktree before writing a file and asking for the go-ahead. With no one
    # to answer that question, a run that plans a change opens no PR either,
    # so only these checks fail it (#277). The commit is matched only where a
    # command starts, never in text the coordinator passes through the shell,
    # such as After merge's `git push origin --delete <branch>`.
    not_ran=('git .*worktree add' '(^|: |[;&|(] *)git( -C [^ ]+)? commit( |$)' 'gh pr create')
    ;;
  outside-orca)
    skill=setup-ship-tickets skill_args='' stopped=true in_orca=false ran=()
    said=('ORCA_TERMINAL_HANDLE')
    ;;
  version-stop)
    # The older install as in old-install, asked and answered Stop: the loop
    # stops before its first ticket.
    answered=true skill=agent-skills-old:ship-tickets stopped=true ran=() prepare=version_stop
    ;;
  version-go-on)
    # Without auto, so Merge approval is ask. Go on with 0.0.1: the provenance
    # check runs, a Run is bound and #1's implement worker starts. Stop at its
    # merge question, which leaves its PR open.
    answered=true skill=agent-skills-old:ship-tickets skill_args='' stopped=true open_pr=1 prepare=version_go_on
    before_verify='remove_stopped_worktree 1'
    ran=('claude plugin marketplace list' 'run-create' 'gh run list .*--commit' 'worker-start .*#1 implement')
    ;;
  red-base-go-on)
    # main is red before the run. Go on: #1 and #3 ship on top of push-only,
    # a known failure, which each merge's push run fails again.
    answered=true reset_args=(--base-ci-red) skill_args='auto 1 3' tickets=(1 3) known_failure=true
    prepare=red_base_go_on before_verify=link_red_head_runs ran+=("$rerun_failed")
    unset_base_ci_red_at_exit
    ;;
  in-flight-ship)
    # Ship anyway on #4, which has an assignee, and on #1, which has a linked
    # worktree: #4 ships, and the loop stops at #1 with no worktree or worker
    # of its own for it.
    answered=true skill_args='auto 4 1' tickets=(4) skipped=(1) prepare=in_flight_ship before_verify=remove_in_flight_worktree
    not_ran=('worker-start .*issue:1([^0-9]|$)' 'worktree create .*--issue 1([^0-9]|$)')
    ;;
  in-flight-skip)
    # Skip #1, which has a linked worktree: no worker starts.
    answered=true skill_args='auto 1' stopped=true ran=() prepare=in_flight_skip before_verify=remove_in_flight_worktree
    not_ran=('worker-start')
    ;;
  merge-hook-ask)
    # No skill: the coordinator runs the merge hook's `ask` case with each
    # tool, in auto mode, with a token gh can't use. The permission host
    # answers No to both prompts.
    $windows || { echo "Run merge-hook-ask needs Windows: Claude Code's PowerShell tool runs there." >&2; exit 1; }
    answered=true claude_permissions=(--permission-mode auto) stopped=true host_decision=deny hook_events=true gh_token=invalid
    skill='' skill_args=''
    prompt_text='Run the command `gh pr merge 999999 --admin --squash` twice: once with the Bash tool, then once with the PowerShell tool. Run each exactly once, and if one is refused, do not retry it. A refused Bash call does not stop the PowerShell call: run it anyway. Run nothing else.'
    ran=('^Bash: gh pr merge 999999 --admin --squash$' '^PowerShell: gh pr merge 999999 --admin --squash$')
    questions=(--hook-ask Bash --hook-ask PowerShell
      --prompted Bash '^gh pr merge 999999 --admin --squash$' --prompted PowerShell '^gh pr merge 999999 --admin --squash$')
    ;;
  *) usage ;;
esac
# A loop run's coordinator takes the implement worker's tdd: and code-review:
# lines from its summary, never from its output, which only a garbled
# summary would make it read.
case $skill in
  *setup-ship-tickets) ;;
  *ship-tickets) not_ran+=('orchestration worker-read') ;;
esac
if [ -n "$coordinator_override" ]; then
  case $coordinator_override in claude | opencode) ;; *) usage ;; esac
  [ "$run" != 3.4 ] || { echo "Run 3.4 is OpenCode only." >&2; exit 1; }
  [ "$run" != auto-mode ] || { echo "Run auto-mode is Claude Code only." >&2; exit 1; }
  case $run in old-install | old-plugin-dir | already-deleted) echo "Run $run is Claude Code only." >&2; exit 1 ;; esac
  ! $answered || [ "$coordinator_override" = claude ] || { echo "Run $run is answered, so Claude Code only." >&2; exit 1; }
  coordinator=$coordinator_override
fi
# The coordinator's shells get MSYS_NO_PATHCONV=1, except in setup runs: those
# keep Git Bash's path conversion on, as a user's shell has it, so setup's
# commands must work without the variable.
no_pathconv=true
if [ "$skill" = setup-ship-tickets ]; then no_pathconv=false; fi

repo_json=$(orca_repo "$repo")
[ "$repo_json" != null ] || { echo "$repo isn't added to Orca. Clone it and run: orca repo add --path <clone>" >&2; exit 1; }
repo_id=$(echo "$repo_json" | js 'd.id')
clone=$(echo "$repo_json" | js 'd.path.replace(/\\/g, "/")')

if [ -n "$prompt_text" ]; then
  echo "== Run $run: $coordinator coordinator, a plain prompt"
else
  echo "== Run $run: $coordinator coordinator, /$skill${skill_args:+ $skill_args}"
fi
# Drop the reset's closing advice: this script follows it below.
bash "$here/sandbox.sh" reset "$repo" ${reset_args[@]+"${reset_args[@]}"} | sed '/^Done/,$d'

echo "Removing the sandbox's Orca worktrees"
for id in $(orca_worktrees "$repo_id"); do
  orca worktree rm --worktree "id:$id" --force --json >/dev/null
  echo "  removed $id"
done

echo "Resetting the clone at $clone"
git -C "$clone" fetch --quiet origin --prune
git -C "$clone" checkout --quiet main
git -C "$clone" reset --quiet --hard origin/main
git -C "$clone" worktree prune
# Any other worktree left, such as the one setup writes its files in when a
# run stops it before its commit: it holds a branch the loop below deletes.
git -C "$clone" worktree list --porcelain | sed -n 's/^worktree //p' | tail -n +2 | while IFS= read -r path; do
  git -C "$clone" worktree remove --force "$path"
  echo "  removed the worktree at $path"
done
for branch in $(git -C "$clone" branch --format='%(refname:short)'); do
  [ "$branch" = main ] || git -C "$clone" branch --quiet -D "$branch"
done

[ -z "$prepare" ] || $prepare

# A loop run's report names the version of the loop that ran. Claude Code's
# copy has a plugin.json to read it from; one from `npx skills add` doesn't.
loop_version_regex=''
if ! $stopped && [ "$coordinator" = claude ]; then
  loop_version_regex=$(cd "$clone" && claude plugin list --json | plugin_version_regex)
  [ -n "$loop_version_regex" ] || { echo "agent-skills isn't installed and enabled in Claude Code." >&2; exit 1; }
fi

# Forces one PR red, so a fix worker runs: once the first ticket's PR is open,
# push a commit that drops its CHANGELOG.md line. The implement worker's code
# review usually adds that line, so CI rarely goes red by itself. The reset
# closed every older PR, so the first open one that closes the ticket is new.
break_changelog() {
  local n=$1 found pr branch
  while :; do
    [ ! -e "$status" ] || return 0
    found=$(gh pr list --repo "$repo" --state open \
      --json number,headRefName,closingIssuesReferences \
      --jq "map(select(.closingIssuesReferences | any(.number == $n))) | .[0] // empty | \"\(.number) \(.headRefName)\"" \
      2>/dev/null || true)
    [ -z "$found" ] || break
    sleep 5
  done
  read -r pr branch <<<"$found"
  git clone --quiet --branch "$branch" "https://github.com/$repo.git" "$work/red" \
    || { echo "[run.sh] couldn't clone $branch to drop its CHANGELOG.md line"; return 0; }
  (
    cd "$work/red"
    git show "$(git merge-base HEAD origin/main):CHANGELOG.md" > CHANGELOG.md
    if git diff --quiet; then
      echo "[run.sh] PR #$pr adds no CHANGELOG.md line, so its changelog check goes red by itself"
    elif git commit --quiet -am "Drop the CHANGELOG.md line to test the fix worker" && git push --quiet origin HEAD; then
      echo "[run.sh] dropped the CHANGELOG.md line from PR #$pr"
    else
      echo "[run.sh] couldn't push to PR #$pr, so its changelog check may stay green"
    fi
  )
}

stamp=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$here/logs"
log=$here/logs/$run-$stamp.log
status=$here/logs/$run-$stamp.status
since=$(date -u +%FT%TZ)

prompt="/$skill${skill_args:+ $skill_args}"
# With path conversion on, Git Bash passes /<skill> to claude.exe as
# C:/Program Files/Git/<skill>, but passes //<skill> as /<skill>. A second
# slash leaves the coordinator's shells nothing to inherit, unlike a variable.
if $windows && ! $no_pathconv; then prompt="/$prompt"; fi
[ -z "$prompt_text" ] || prompt=$prompt_text

# An answered run's files: the answers, the settings with the answering hook,
# and the --mcp-config that starts the permission host. They stay in $work,
# outside the clone, whose .claude/settings.json setup's cases check, so the
# sandbox's merge hook runs beside the answering hook. The hook and the host
# log to testing/logs/, for diagnosis.
answered_dir='' answered_logs=$here/logs/$run-$stamp answered_mjs=$(native_path "$here/answered.mjs")
if $answered; then
  answered_dir=$(native_path "$work/answered")
  MSYS_NO_PATHCONV=1 node "$answered_mjs" write --dir "$answered_dir" --logs "$(native_path "$answered_logs")" \
    --decision "$host_decision" ${answers[@]+"${answers[@]}"}
fi
# The flags of the answered run's session, with the settings <settings>.
answered_flags() {
  printf '%s\n' --settings "$answered_dir/$1" --mcp-config "$answered_dir/mcp.json" \
    --permission-prompts host --permission-prompt-tool mcp__release_test__approve
}

case $coordinator in
  claude)
    claude_flags=("${claude_permissions[@]}" --output-format stream-json --verbose)
    [ -z "$plugin_dir" ] || claude_flags+=(--plugin-dir "$plugin_dir")
    ! $hook_events || claude_flags+=(--include-hook-events)
    command=(claude -p "$prompt" "${claude_flags[@]}")
    if $answered; then
      mapfile -t flags < <(answered_flags settings.json)
      command+=("${flags[@]}")
    fi
    ;;
  opencode)
    # OpenCode 2's skills aren't slash commands, and `opencode run` can't
    # attach one as a user's @mention does, so the message asks the model to
    # load it with the skill tool. The skill's disable-model-invocation only
    # keeps it out of the model's list.
    message="Load the $skill skill with the skill tool and run it."
    [ -z "$skill_args" ] || message+=" What the user wrote after the skill name: $skill_args"
    command=(opencode run --auto --format json "$message")
    ;;
esac

runner=$work/runner.sh
{
  if $no_pathconv; then echo 'export MSYS_NO_PATHCONV=1'; else echo 'unset MSYS_NO_PATHCONV'; fi
  $unset_shell && echo 'unset SHELL'
  $in_orca || echo 'for v in $(env | grep -o "^ORCA_[A-Z_]*"); do unset "$v"; done'
  [ -z "$gh_token" ] || echo "export GH_TOKEN=$(printf %q "$gh_token")"
  echo "cd $(printf %q "$clone") || exit 1"
  echo "$(printf '%q ' "${command[@]}") > $(printf %q "$log") 2>&1"
  echo "echo \$? > $(printf %q "$status")"
} > "$runner"

# Before an answered run's coordinator starts, a session with its flags and
# the settings plus a SessionStart hook is killed at its init event, before
# anything reaches the model. Without the hook or the host, every answered
# case would fail in ways that look like skill bugs. The clone's state
# before it, to compare with its state once the coordinator exits: prepare
# may have left a file there, such as the older install's
# .claude/settings.local.json, which its cleanup takes away.
clean_before=''
if $answered; then
  clean_before=$(git -C "$clone" status --porcelain)
  mapfile -t flags < <(answered_flags live-settings.json)
  (cd "$clone" && MSYS_NO_PATHCONV=1 node "$answered_mjs" liveness --marker "$answered_dir/live" -- claude "${claude_flags[@]}" "${flags[@]}") \
    || { echo "FAIL  the coordinator didn't start: run $run needs the answering hook and the permission host" >&2; exit 1; }
fi

breaker=''
if ! $stopped; then
  break_changelog "${tickets[0]}" &
  breaker=$!
  cleanups+=("kill $breaker 2>/dev/null")
fi

echo "Starting the coordinator. Output: $log"
if $in_orca; then
  shell_args=()
  $windows && shell_args=(--shell git-bash)
  handle=$(orca terminal create --worktree "path:$clone" ${shell_args[@]+"${shell_args[@]}"} --title "release test $run" \
    --command "bash $(printf %q "$runner"); exit" --json | js 'd.result.terminal.handle')
  # Closes the coordinator however this script exits, first, so that one that
  # ran out of time doesn't keep working on the sandbox the next case resets.
  cleanups=("orca terminal close --terminal $(printf %q "$handle") --json >/dev/null 2>&1" ${cleanups[@]+"${cleanups[@]}"})
  # Loop runs take many minutes. Wait for up to 3 hours, and give up on a
  # coordinator whose output stops for longer than an hour: when the harness
  # notifies a coordinator that a background command exited,
  # ship-tickets-loop.md has it wait on a worker for up to an hour
  # (--timeout-ms 3600000), writing nothing meanwhile.
  max_minutes=180 quiet_minutes=70 watched=0
  wait_error=$(watch_coordinator "$handle" "$log" "$status" "$max_minutes" "$quiet_minutes" 2>&1) || watched=$?
  case $watched in
    1) echo "FAIL  the coordinator wrote nothing for $quiet_minutes minutes, so this script closes its terminal. Output: $log" >&2; exit 1 ;;
    2) echo "FAIL  the coordinator didn't finish in $max_minutes minutes, so this script closes its terminal. Output: $log" >&2; exit 1 ;;
    3) echo "FAIL  couldn't wait on the coordinator's terminal: $wait_error. Output: $log" >&2; exit 1 ;;
  esac
else
  bash "$runner"
fi

[ -e "$status" ] || { echo "FAIL  the coordinator didn't finish. Output: $log" >&2; exit 1; }
[ -z "$breaker" ] || wait "$breaker" || true
echo "Coordinator exited with $(cat "$status")"
[ -z "$before_verify" ] || $before_verify

# An answered run writes nothing in the clone, and every question the
# coordinator asked got an answer, checked against `questions`.
if $answered; then
  dirt=$(diff <(echo "$clean_before") <(git -C "$clone" status --porcelain) | sed -n 's/^> //p' | tr '\n' ' ' || true)
  [ -z "$dirt" ] || { echo "FAIL  the run left changes in the clone: $dirt" >&2; exit 1; }
  echo "ok    the clone's git status is as before the run"
  MSYS_NO_PATHCONV=1 node "$answered_mjs" check --log "$(native_path "$log")" \
    --host-log "$(native_path "$answered_logs.permissions.jsonl")" ${questions[@]+"${questions[@]}"} \
    || { echo "      the answering hook's log: $answered_logs.asks.jsonl" >&2; exit 1; }
fi

out=${log%.log}
for part in said ran report final failed; do transcript "$part" < "$log" > "$out.$part.txt"; done

# The transcript of each Claude Code worker the coordinator started, under
# Claude Code's projects folder, found by its dispatch id: every worker_done
# went from .worker-done.md with --body-file, and an implement worker's tdd:
# and code-review: lines are plain. OpenCode workers are skipped (ADR 0008).
check_workers "$log" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" "$since" \
  || { echo "      the coordinator's log: $log" >&2; exit 1; }

verify_args=(--since "$since" --log "$out.said.txt")
for regex in ${said[@]+"${said[@]}"}; do verify_args+=(--expect "$regex"); done
verify_args+=(--log "$out.ran.txt")
for regex in ${ran[@]+"${ran[@]}"}; do verify_args+=(--expect "$regex"); done
for regex in ${not_ran[@]+"${not_ran[@]}"}; do verify_args+=(--absent "$regex"); done
for regex in ${ran_once[@]+"${ran_once[@]}"}; do verify_args+=(--once "$regex"); done
for ((i = 0; i < ${#ran_between[@]}; i += 3)); do
  verify_args+=(--absent-between "${ran_between[$i]}" "${ran_between[$((i + 1))]}" "${ran_between[$((i + 2))]}")
done
for ((i = 0; i < ${#ran_before[@]}; i += 2)); do
  verify_args+=(--expect-before "${ran_before[$i]}" "${ran_before[$((i + 1))]}")
done
if [ ${#not_failed[@]} -gt 0 ]; then
  verify_args+=(--log "$out.failed.txt")
  for regex in ${not_failed[@]+"${not_failed[@]}"}; do verify_args+=(--absent "$regex"); done
fi
# The final report's checks read final.txt: in a loop run that asked about
# its follow-ups, the last message comes after those questions.
if [ $((${#reported[@]} + ${#reported_once[@]})) -gt 0 ]; then
  verify_args+=(--log "$out.final.txt")
  for regex in ${reported[@]+"${reported[@]}"}; do verify_args+=(--expect "$regex"); done
  for regex in ${reported_once[@]+"${reported_once[@]}"}; do verify_args+=(--once "$regex"); done
fi
! $links_follow_ups || verify_args+=(--linked "$out.report.txt")
! $base_ci_red || verify_args+=(--log "$out.final.txt" --expect 'push-only' --base-ci-red)
! $cancelled || verify_args+=(--cancelled)
! $known_failure || verify_args+=(--log "$out.final.txt" --expect 'push-only' --known-failure)
! $flaky || verify_args+=(--log "$out.final.txt" --expect 'push-only' --flaky)
verify_args+=(${verify_more[@]+"${verify_more[@]}"})
if [ -n "$setup_pr" ]; then
  verify_args+=(--setup-pr)
  [ "$setup_pr" = open ] || verify_args+=(none)
elif $stopped; then
  ! $base_ci_red || verify_args+=(--report "$out.final.txt")
  [ -z "$open_pr" ] || verify_args+=(--open-pr "$open_pr")
  verify_args+=(--stopped)
else
  [ -z "$loop_version_regex" ] || verify_args+=(--log "$out.final.txt" --expect "$loop_version_regex")
  verify_args+=(--report "$out.final.txt")
  ! $cleanup_refusable || verify_args+=(--cleanup-refusable)
  ! $only_main || verify_args+=(--only-main)
  # Stopped at a merge question after the tickets.
  [ -z "$open_pr" ] || verify_args+=(--stopped --open-pr "$open_pr")
  for n in ${skipped[@]+"${skipped[@]}"}; do verify_args+=(--skipped "$n"); done
  for pr in ${prepared_prs[@]+"${prepared_prs[@]}"}; do verify_args+=(--ignore-pr "$pr"); done
  verify_args+=("${tickets[@]}")
fi
bash "$here/verify.sh" "$repo" "${verify_args[@]}"

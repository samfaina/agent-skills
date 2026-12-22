#!/usr/bin/env bash
# Checks a finished release test run in the sandbox from GitHub and Orca state.
#
#   verify.sh <owner/repo> [options] [tickets…]
#   verify.sh <owner/repo> [options] --stopped [--open-pr <n>] [tickets…]
#   verify.sh <owner/repo> [options] --setup-pr [none] [setup options]
#
# Tickets are the issue numbers the run shipped, in the order they must merge
# (default: 1 3 2 4). --stopped checks a run that stopped: with no tickets,
# before its first ticket, with no worktree and no PR; with tickets, after
# shipping them, with no PR for another ticket. With --open-pr <n>, the run
# stopped at ticket <n>'s merge question instead: one open PR closes it, and
# it is still open. A loop run must also open no issue besides the sandbox's
# tickets, and post no comment on an issue but the loop's `Shipped in #<pr>`,
# unless --follow-ups says what it opened and folded. Options:
#
#   --since <time>      the run started at this UTC time (default: the last
#                       force-push to main, which is the last reset)
#   --log <file>        a file of the coordinator's output, for the --expect
#                       options after it (repeatable)
#   --expect <regex>    the last --log file matches this extended regex,
#                       case-insensitive (repeatable)
#   --absent <regex>    no line of the last --log file matches this extended
#                       regex, case-insensitive (repeatable)
#   --once <regex>      exactly one line of the last --log file matches this
#                       extended regex, case-insensitive (repeatable)
#   --absent-between <from> <regex> <to>
#                       no line of the last --log file between the first one
#                       that matches <from> and the next one that matches <to>
#                       matches <regex>; both marks must be there (repeatable)
#   --report <file>     the coordinator's final report, which must link each
#                       merged PR as /pull/<n> (without it, the check is
#                       skipped; a run stopped before its first ticket skips
#                       it too)
#   --cleanup-refusable the harness may refuse the post-merge cleanup: a
#                       remote branch left behind passes when the --report
#                       file gives `git push origin --delete <branch>` and
#                       names setup-ship-tickets
#   --base-ci-red       the loop stopped on a red Base CI: with --stopped,
#                       main's head at the run's start; otherwise, the last
#                       ticket's merge commit, and the run opened no PR for a
#                       ticket after it. That commit has a failed push run
#                       with two attempts, a rerun's, and the --report file
#                       links each run and both its attempts
#   --known-failure     the loop went on with main red: main's head at the
#                       run's start and each ticket's merge commit have a
#                       failed push run, and the --report file links each one
#   --cancelled         with --base-ci-red, each of those failed push runs,
#                       ended `failure` or `cancelled`, is red only through
#                       push-only ending `cancelled`: no job of it ended
#                       `failure` or `timed_out`
#   --flaky             the loop went on through a flaky push-only: each
#                       ticket's merge commit has a push run that passed on
#                       its second attempt, whose push-only failed on the
#                       first, and the --report file links both attempts
#   --skipped <n>       the loop had to skip ticket <n>: no PR the run opened
#                       closes it, and it is still open (repeatable)
#   --ignore-pr <n>     PR <n> isn't the run's, though GitHub may date it
#                       after --since: run.sh opened it to prepare the run
#                       (repeatable)
#   --only-main         the sandbox has no branch left but main
#   --follow-ups <n>    the run acted on the follow-ups it found while shipping
#                       ticket <n>, on the user's answer: in place of "no
#                       issue opened, no comment", it opened the issue
#                       --opened describes, if any, folded the comment
#                       --folded describes, if any, and did nothing else
#   --opened <regex> <label>
#                       exactly one issue opened besides the tickets: its
#                       title or body matches <regex>, it has the label
#                       <label>, the one the user chose, and no other triage
#                       role's, its body has `## What happened` and `## Where`
#                       sections, and an `## Agent Brief` section if and only
#                       if <label> is ready-for-agent (or ready-for-human), and
#                       its last line is `Found while shipping #<n> (PR #<pr>)`,
#                       or without the PR when ticket <n> has none (needs
#                       --follow-ups)
#   --folded <issue> <regex>
#                       exactly one comment on issue <issue> besides `Shipped
#                       in`, and on no other issue: it matches <regex> and is
#                       written as --opened's body is for needs-triage, with no
#                       `## Agent Brief`. A ticket's body and labels stay as
#                       the reset left them (needs --follow-ups)
#   --linked <file>     the coordinator's message <file> links the issue
#                       --opened found as /issues/<x>, and the comment --folded
#                       found as /issues/<issue>#issuecomment-<id> (needs
#                       --follow-ups)
#   --main-lacks <path> <regex>
#                       no line of the file <path> on main matches the
#                       extended regex <regex>, case ignored (repeatable)
#   --main-only <dir> <name>
#                       the folder <dir> on main holds only the names given
#                       for it (repeatable)
#   --expect-before <regex> <mark>
#                       some line of the last --log file before the first one
#                       that matches <mark> matches <regex>; the mark must be
#                       there (repeatable)
#
# --setup-pr checks a setup-ship-tickets run (TESTING.md 1.1 and 1.4) in place
# of tickets: since --since, the run opened exactly one PR, open, from
# agents/shipping-config, and no other PR and no issue; with `none`, no PR at
# all. No git worktree is left in the sandbox's clone either. The setup
# options check the PR's head, from a clone of its own, and the repo:
#
#   --pr-files <path>…  the PR changes exactly these paths
#   --pr-body <regex>   a line of the PR's body matches it, case ignored
#                       (repeatable)
#   --field '<field>=<regex>'
#                       the field of the PR's docs/agents/shipping.md matches
#                       the regex, case ignored (repeatable)
#   --changed-fields <field>…
#                       the PR's diff of shipping.md touches only those
#                       fields' lines
#   --template          shipping.md opens with the template's single "Read
#                       by" line, has each of its fields, and keeps none of
#                       its placeholder text
#   --hook-matches-skill
#                       .claude/hooks/merge-hook.sh is the skill's copy, line
#                       endings aside
#   --settings-hooks-only
#                       .claude/settings.json holds the merge hook's two
#                       entries and nothing else
#   --settings-none     .claude/settings.json is deleted, or holds no
#                       permissions and no hooks (after setup's Remove)
#   --lf-attribute      git check-attr eol gives lf for the hook script
#   --delete-branch-on-merge true|false
#                       the repo's Automatically delete head branches after
#                       the run (with none too)
#   --label <name>      the label exists (with none too)
#
# Exits non-zero on the first failed check and names it.
set -eEuo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

usage() {
  echo "usage: verify.sh <owner/repo> [--since <time>] [--log <file> [--expect <regex>|--absent <regex>|--once <regex>|--absent-between <from> <regex> <to>]…]… [--report <file> [--cleanup-refusable] [--base-ci-red [--cancelled]|--known-failure|--flaky]] [--skipped <n>]… [--ignore-pr <n>]… [--only-main] [--follow-ups <n> [--opened <regex> <label>] [--folded <issue> <regex>] [--linked <file>]] [--main-lacks <path> <regex>]… [--main-only <dir> <name>]… [tickets…]" >&2
  echo "       verify.sh <owner/repo> [--since <time>] [--log <file> [--expect <regex>|--absent <regex>|--once <regex>|--absent-between <from> <regex> <to>]…]… [--report <file> --base-ci-red [--cancelled]] --stopped [--open-pr <n>]" >&2
  echo "       verify.sh <owner/repo> [options] --stopped [--open-pr <n>] <tickets…>" >&2
  echo "       verify.sh <owner/repo> [--since <time>] [--log <file> [--expect <regex>|--absent <regex>|--once <regex>|--expect-before <regex> <mark>]…]… --setup-pr [none] [--pr-files <path>…] [--pr-body <regex>]… [--field '<field>=<regex>']… [--changed-fields <field>…] [--template] [--hook-matches-skill] [--settings-hooks-only] [--settings-none] [--lf-attribute] [--delete-branch-on-merge true|false] [--label <name>]" >&2
  exit 1
}

[ $# -ge 1 ] || usage
repo=$1
shift

since='' log='' report='' stopped=false cleanup_refusable=false base_ci_red=false cancelled=false known_failure=false flaky=false open_pr='' only_main=false
follow_ups='' opened_regex='' opened_label='' folded='' folded_regex='' linked=''
log_checks=() tickets=() skipped=() ignored_prs=() main_lacks=() main_only=()
setup_pr='' pr_files=() pr_bodies=() fields=() changed_fields=() template=false hook_matches_skill=false settings_hooks_only=false settings_none=false
lf_attribute=false delete_branch_on_merge='' label=''
# Sets `variadic` to a variadic option's values: its arguments up to the next
# option.
variadic=()
take_values() {
  variadic=()
  while [ $# -gt 0 ] && [[ $1 != --* ]]; do variadic+=("$1"); shift; done
}
while [ $# -gt 0 ]; do
  case $1 in
    --since) [ $# -ge 2 ] || usage; since=$2; shift 2 ;;
    --log) [ $# -ge 2 ] || usage; log=$2; shift 2 ;;
    --expect) [ $# -ge 2 ] && [ -n "$log" ] || usage; log_checks+=(expect "$log" "$2"); shift 2 ;;
    --absent) [ $# -ge 2 ] && [ -n "$log" ] || usage; log_checks+=(absent "$log" "$2"); shift 2 ;;
    --once) [ $# -ge 2 ] && [ -n "$log" ] || usage; log_checks+=(once "$log" "$2"); shift 2 ;;
    --absent-between) [ $# -ge 4 ] && [ -n "$log" ] || usage; log_checks+=(between "$log" "$2" "$3" "$4"); shift 4 ;;
    --expect-before) [ $# -ge 3 ] && [ -n "$log" ] || usage; log_checks+=(before "$log" "$2" "$3"); shift 3 ;;
    --setup-pr)
      setup_pr=open
      shift
      if [ "${1:-}" = none ]; then setup_pr=none; shift; fi
      ;;
    --pr-files) shift; take_values "$@"; [ ${#variadic[@]} -gt 0 ] || usage; pr_files+=("${variadic[@]}"); shift ${#variadic[@]} ;;
    --pr-body) [ $# -ge 2 ] || usage; pr_bodies+=("$2"); shift 2 ;;
    --field) [ $# -ge 2 ] && [[ $2 == ?*=* ]] || usage; fields+=("$2"); shift 2 ;;
    --changed-fields) shift; take_values "$@"; [ ${#variadic[@]} -gt 0 ] || usage; changed_fields+=("${variadic[@]}"); shift ${#variadic[@]} ;;
    --template) template=true; shift ;;
    --hook-matches-skill) hook_matches_skill=true; shift ;;
    --settings-hooks-only) settings_hooks_only=true; shift ;;
    --settings-none) settings_none=true; shift ;;
    --lf-attribute) lf_attribute=true; shift ;;
    --delete-branch-on-merge) [ $# -ge 2 ] && [[ $2 =~ ^(true|false)$ ]] || usage; delete_branch_on_merge=$2; shift 2 ;;
    --label) [ $# -ge 2 ] || usage; label=$2; shift 2 ;;
    --report) [ $# -ge 2 ] || usage; report=$2; shift 2 ;;
    --stopped) stopped=true; shift ;;
    --open-pr) [ $# -ge 2 ] || usage; open_pr=$2; shift 2 ;;
    --known-failure) known_failure=true; shift ;;
    --cleanup-refusable) cleanup_refusable=true; shift ;;
    --base-ci-red) base_ci_red=true; shift ;;
    --cancelled) cancelled=true; shift ;;
    --flaky) flaky=true; shift ;;
    --skipped) [ $# -ge 2 ] || usage; skipped+=("$2"); shift 2 ;;
    --ignore-pr) [ $# -ge 2 ] || usage; ignored_prs+=("$2"); shift 2 ;;
    --only-main) only_main=true; shift ;;
    --follow-ups) [ $# -ge 2 ] || usage; follow_ups=$2; shift 2 ;;
    --opened) [ $# -ge 3 ] && [ -n "$3" ] || usage; opened_regex=$2 opened_label=$3; shift 3 ;;
    --folded) [ $# -ge 3 ] || usage; folded=$2 folded_regex=$3; shift 3 ;;
    --linked) [ $# -ge 2 ] || usage; linked=$2; shift 2 ;;
    --main-lacks) [ $# -ge 3 ] || usage; main_lacks+=("$2" "$3"); shift 3 ;;
    --main-only) [ $# -ge 3 ] || usage; main_only+=("$2" "$3"); shift 3 ;;
    [0-9]*) tickets+=("$1"); shift ;;
    *) usage ;;
  esac
done
# A setup run checks its PR's content only when it opened one, and its repo
# options only in a setup run.
# needs_clone: an option reads the PR's files, from a clone of its own.
needs_clone=false
if [ $((${#fields[@]} + ${#changed_fields[@]})) -gt 0 ] || $template || $hook_matches_skill || $settings_hooks_only || $settings_none || $lf_attribute; then
  needs_clone=true
fi
pr_checks=$((${#pr_files[@]} + ${#pr_bodies[@]}))
! $needs_clone || pr_checks=$((pr_checks + 1))
if [ -n "$setup_pr" ]; then
  { ! $stopped && [ ${#tickets[@]} -eq 0 ] && [ -z "$report" ] && [ -z "$follow_ups" ]; } || usage
  [ "$setup_pr" = open ] || [ "$pr_checks" = 0 ] || usage
else
  { [ "$pr_checks" = 0 ] && [ -z "$delete_branch_on_merge" ] && [ -z "$label" ]; } || usage
fi
# A run stopped before its first ticket ships none.
before_first=false
if $stopped && [ ${#tickets[@]} -eq 0 ]; then before_first=true; fi
$stopped || [ ${#tickets[@]} -gt 0 ] || tickets=(1 3 2 4)
! $base_ci_red || [ -n "$report" ] || usage
! $base_ci_red || $before_first || ! $stopped || usage
! $cancelled || $base_ci_red || usage
! $known_failure || { [ -n "$report" ] && ! $stopped && ! $base_ci_red; } || usage
! $flaky || { [ -n "$report" ] && ! $stopped && ! $base_ci_red && ! $known_failure; } || usage
[ -z "$open_pr" ] || $stopped || usage
! $only_main || ! $stopped || usage
[ -n "$follow_ups" ] || { [ -z "$opened_regex" ] && [ -z "$folded" ] && [ -z "$linked" ]; } || usage
[ -z "$follow_ups" ] || ! $before_first || usage
! $before_first || [ $((${#main_lacks[@]} + ${#main_only[@]})) = 0 ] || usage

ok() { echo "ok    $*"; }
fail() {
  echo "FAIL  $*" >&2
  exit 1
}
# A gh, orca or node call that fails ends the run too, named like a check.
trap 'echo "FAIL  command failed: $BASH_COMMAND" >&2' ERR

# The run's start, and main's tip at that moment: the chain of merge commits
# starts there.
if [ -z "$since" ]; then
  since=$(gh api "repos/$repo/activity?ref=refs/heads/main&activity_type=force_push&per_page=1" \
    --jq '.[0].timestamp // empty')
  [ -n "$since" ] || fail "no force-push to main: reset the sandbox before the run"
fi
base=$(gh api "repos/$repo/activity?ref=refs/heads/main&per_page=100" \
  --jq "[.[] | select(.timestamp <= \"$since\")][0].after // empty")
[ -n "$base" ] || fail "can't tell where main stood at $since"
echo "Run since $since, main at ${base:0:7}"

# The --expect, --absent and --once checks, in the order they were given.
# check_logs prints the FAIL line itself.
check_log() {
  check_logs ${log_checks[@]+"${log_checks[@]}"} || exit 1
}

# The loop's final report links each merged PR. Only the final report counts:
# a coordinator can link a PR when it opens it and never report the merge.
check_report() {
  local missing
  [ -n "$report" ] || return 0
  [ -s "$report" ] || fail "coordinator report: $report is missing or empty"
  missing=$(unlinked_prs "$report" "${prs[@]}" | sed 's/^/#/' | tr '\n' ' ')
  [ -z "$missing" ] || fail "coordinator report: the final report doesn't link PR ${missing}($(basename "$report"))"
  ok "coordinator report links PR $(printf '#%s ' "${prs[@]}")($(basename "$report"))"
}

# The loop stopped on the red Base CI of <commit>: the commit has a failed
# push run, and the report links each one, as /actions/runs/<id>.
check_base_ci() {
  local commit=$1 runs id missing=''
  runs=$(gh run list --repo "$repo" --commit "$commit" --event push --limit 50 \
    --json databaseId,workflowName,status,conclusion,createdAt | failed_runs)
  [ -n "$runs" ] || fail "Base CI: ${commit:0:7} has no failed push run, or it is still running"
  [ -s "$report" ] || fail "coordinator report: $report is missing or empty"
  for id in $runs; do
    grep -Eq -- "/actions/runs/$id([^0-9]|$)" "$report" || missing+="$id "
  done
  [ -z "$missing" ] || fail "coordinator report: the final report doesn't link the failed Base CI run(s) ${missing}of ${commit:0:7} ($(basename "$report"))"
  ok "Base CI: ${commit:0:7} failed, and the report links run(s) $(echo $runs)"
  if $base_ci_red; then
    # The loop stopped only once a rerun failed again.
    for id in $runs; do check_rerun "$commit" "$id"; done
    ok "Base CI: run(s) $(echo $runs) of ${commit:0:7} failed again on a rerun, and the report links both attempts"
  fi
  $cancelled || return 0
  # A timeout cancels push-only (BASE_CI_RED's cancel: prefix), so the run is
  # red, ended `failure` or `cancelled`, with no job that ended `failure` or
  # `timed_out`.
  local problems
  for id in $runs; do
    problems=$(gh run view "$id" --repo "$repo" --json jobs | cancelled_only_problems push-only)
    fail_on "Base CI: run $id of ${commit:0:7} isn't red only through a cancelled push-only" "$problems"
  done
  ok "Base CI: run(s) $(echo $runs) of ${commit:0:7} red only through a cancelled push-only"
}

# The loop went on after the push runs of <commit> passed on a rerun: a run
# passed on its second attempt, push-only failed on the first and passed on
# the second, and the report links both attempts, by the attempt's page or by
# push-only's job in it.
# The loop reran run <id> of <commit> once: it has two attempts, and the
# report links both, by the attempt's page or by push-only's job in it. Sets
# `first` and `last` to push-only's conclusion in each attempt.
first='' last=''
check_rerun() {
  local commit=$1 id=$2 attempts missing
  attempts=$(gh run view "$id" --repo "$repo" --json attempt --jq .attempt)
  [ "$attempts" = 2 ] || fail "Base CI: run $id of ${commit:0:7} has $attempts attempt(s), not 2: the loop reruns a red run once"
  first=$(gh run view "$id" --repo "$repo" --attempt 1 --json jobs | job_result push-only)
  last=$(gh run view "$id" --repo "$repo" --attempt 2 --json jobs | job_result push-only)
  # Each attempt runs push-only as a job of its own, with its own link: the
  # same link in both means gh gave the latest attempt's jobs for --attempt 1,
  # and every check of the first attempt below would be wrong.
  [ -z "$first" ] || [ "${first#* }" != "${last#* }" ] \
    || fail "gh: \`gh run view $id --attempt 1 --json jobs\` gave the jobs of the latest attempt, not the first: this gh can't check a rerun's attempts"
  missing=$(printf '1 %s\n2 %s\n' "${first#* }" "${last#* }" | unlinked_attempts "$report" "$id" | sed 's/^/attempt /' | joined)
  fail_on "coordinator report: the final report doesn't link run $id of ${commit:0:7} ($(basename "$report"))" "$missing"
  first=${first%% *} last=${last%% *}
  first=${first:-nothing} last=${last:-nothing}
}

check_flaky() {
  local commit=$1 runs id
  runs=$(gh run list --repo "$repo" --commit "$commit" --event push --limit 50 \
    --json databaseId,workflowName,status,conclusion,createdAt,attempt | flaky_runs)
  [ -n "$runs" ] || fail "Base CI: no push run of ${commit:0:7} passed on a rerun"
  [ -s "$report" ] || fail "coordinator report: $report is missing or empty"
  for id in $runs; do
    check_rerun "$commit" "$id"
    [ "$first" = failure ] || fail "Base CI: push-only of run $id ended $first on its first attempt, not failure"
    [ "$last" = success ] || fail "Base CI: push-only of run $id ended $last on its second attempt, not success"
  done
  ok "Base CI: run(s) $(echo $runs) of ${commit:0:7} passed on a rerun of push-only, and the report links both attempts"
}

check_orca() {
  local repo_json repo_id left runs workers
  repo_json=$(orca_repo "$repo")
  [ "$repo_json" != null ] || fail "Orca: $repo isn't added to Orca as a repo"
  repo_id=$(echo "$repo_json" | js 'd.id')

  left=$(orca_worktrees "$repo_id")
  [ -z "$left" ] || fail "Orca: worktrees left for the sandbox: $(echo "$left" | tr '\n' ' ')"
  ok "Orca: no worktree left for the sandbox"

  # Only the Runs this run created: an earlier run's leftovers aren't its fault.
  runs=$(orca orchestration run-list --limit 50 --json | js \
    'd.result.runs.filter((r) => r.created_at >= a[1]).map((r) => r.id).join(" ")' "$since")
  workers=$(orca orchestration worker-list --terminal-state reclaimable --limit 100 --json | js \
    'd.result.workers.filter((w) => a[2].split(" ").includes(w.runId) && (w.resource?.worktreeId ?? "").startsWith(a[1] + "::")).map((w) => w.dispatchId)' \
    "$repo_id" "$runs")
  [ -z "$workers" ] || fail "Orca: reclaimable workers left in the sandbox: $(echo "$workers" | tr '\n' ' ')"
  ok "Orca: no reclaimable worker in the sandbox"
}

# The sandbox's tickets: issues a run opens besides them are its own.
sandbox_tickets=$(ls "$here"/tickets/*.md | xargs -n 1 basename | sed 's/\.md$//')

# The run's PRs, filtered here: the index behind --search lags new PRs.
prs_json=$(gh pr list --repo "$repo" --state all --limit 100 \
  --json number,title,body,state,createdAt,mergedAt,mergeCommit,headRefName,closingIssuesReferences \
  | js 'JSON.stringify(d.filter((p) => p.createdAt >= a[1] && !a.slice(2).includes(String(p.number))))' \
    "$since" ${ignored_prs[@]+"${ignored_prs[@]}"})

# The run stopped at ticket <open_pr>'s merge question, after shipping the
# tickets whose merged PRs are in `prs`, if any: the one PR besides theirs is
# open and closes the ticket, which is still open.
check_open_pr() {
  local others count pr state
  others=$(echo "$prs_json" | js 'JSON.stringify(d.filter((p) => !a.slice(1).includes(String(p.number))))' ${prs[@]+"${prs[@]}"})
  count=$(echo "$others" | js 'd.length')
  [ "$count" = 1 ] || fail "one PR at #$open_pr's merge question: the run opened $count PR(s) besides the merged ones: $(echo "$others" | js 'd.map((p) => "#" + p.number).join(" ")')"
  pr=$(echo "$others" | js 'd.filter((p) => p.state === "OPEN" && p.closingIssuesReferences.some((i) => i.number === +a[1])).map((p) => p.number)' "$open_pr")
  [ -n "$pr" ] || fail "#$open_pr: the run's PR $(echo "$others" | js '"#" + d[0].number + " is " + d[0].state'), and must be open and close #$open_pr"
  ok "#$open_pr: PR #$pr left open"
  state=$(gh issue view "$open_pr" --repo "$repo" --json state --jq .state)
  [ "$state" = OPEN ] || fail "#$open_pr: the issue is $state"
  ok "#$open_pr: issue still open"
}

# Joins the problems on stdin, one per line, into one line.
joined() {
  paste -sd ';' - | sed 's/;/; /g'
}

# Fails unless the --linked file links <path>, such as /issues/9, not
# followed by a digit.
check_linked() {
  [ -s "$linked" ] || fail "follow-ups: $linked is missing or empty"
  grep -Eq -- "$1([^0-9]|\$)" "$linked" || fail "follow-ups: $(basename "$linked") doesn't link $1"
  ok "follow-ups: $(basename "$linked") links $1"
}

# The follow-ups the run acted on, from ticket <follow_ups>: the issue it
# opened as --opened describes, the comment it folded as --folded describes,
# and nothing else.
check_follow_ups() {
  local pr found opened count problems comments commented anchor
  pr=$(echo "$prs_json" | js 'd.filter((p) => p.closingIssuesReferences.some((i) => i.number === +a[1])).map((p) => p.number)[0]' "$follow_ups")
  found="Found while shipping #$follow_ups${pr:+ (PR #$pr)}"
  opened=$(gh issue list --repo "$repo" --state all --limit 100 --json number,createdAt \
    | issues_opened "$since" $sandbox_tickets)
  count=$(echo "$opened" | grep -c . || true)
  if [ -n "$opened_regex" ]; then
    [ "$count" = 1 ] || fail "follow-ups: the run opened $count issue(s) besides the tickets, not one: $(echo "$opened" | sed 's/^/#/' | tr '\n' ' ')"
    problems=$(gh issue view "$opened" --repo "$repo" --json title,body,labels | follow_up_problems "$found" "$opened_regex" "$opened_label")
    [ -z "$problems" ] || fail "follow-ups: issue #$opened $(echo "$problems" | joined)"
    ok "follow-ups: opened #$opened, which names /$opened_regex/, is labelled $opened_label alone of the triage roles, has an Agent Brief only if that label asks for one, and ends with \"$found\""
    [ -z "$linked" ] || check_linked "/issues/$opened"
  else
    [ "$count" = 0 ] || fail "follow-ups: the run opened issue(s) $(echo "$opened" | sed 's/^/#/' | tr '\n' ' ')with none to open"
    ok "follow-ups: no issue opened"
  fi
  comments=$(gh api "repos/$repo/issues/comments?since=$since&per_page=100" --paginate --slurp)
  commented=$(echo "$comments" | comments_posted "$since" | sed 's/^/#/' | tr '\n' ' ')
  if [ -n "$folded" ]; then
    [ "$commented" = "#$folded " ] || fail "follow-ups: the run commented on ${commented:-no issue }besides Shipped in, not on #$folded alone"
    count=$(echo "$comments" | comments_on "$since" "$folded" | js 'd.length')
    [ "$count" = 1 ] || fail "follow-ups: the run posted $count comments on #$folded besides Shipped in, not one"
    problems=$(echo "$comments" | comments_on "$since" "$folded" | js 'JSON.stringify({ body: d[0] })' | follow_up_problems "$found" "$folded_regex")
    [ -z "$problems" ] || fail "follow-ups: the comment on #$folded $(echo "$problems" | joined)"
    ok "follow-ups: folded one comment into #$folded, which names /$folded_regex/ and ends with \"$found\""
    anchor=$(echo "$comments" | js "$issue_comments_js"'.filter((c) => c.issue_url.split("/").pop() === a[2]).map((c) => c.html_url.split("#").pop())' "$since" "$folded")
    [ -z "$linked" ] || check_linked "/issues/$folded#$anchor"
    if [ -e "$here/tickets/$folded.md" ]; then
      problems=$(gh issue view "$folded" --repo "$repo" --json body,labels | ticket_problems "$here/tickets/$folded.md")
      [ -z "$problems" ] || fail "follow-ups: #$folded changed: $(echo "$problems" | joined)"
      ok "follow-ups: #$folded's body and labels are as the reset left them"
    fi
  else
    [ -z "$commented" ] || fail "follow-ups: the run commented on $commented with none to fold"
    ok "follow-ups: no comment posted on an issue"
  fi
}

# The state of main after the run: --main-lacks and --main-only.
check_main() {
  local i path regex content line dir got want
  for ((i = 0; i < ${#main_lacks[@]}; i += 2)); do
    path=${main_lacks[$i]} regex=${main_lacks[$((i + 1))]}
    # Fetched first, so that a failed fetch fails the check, not passes it.
    content=$(gh api -H 'Accept: application/vnd.github.raw+json' "repos/$repo/contents/$path?ref=main")
    line=$(printf '%s\n' "$content" | grep -Ei -m 1 -- "$regex" || true)
    [ -z "$line" ] || fail "main: /$regex/ matches \"$line\" in $path"
    ok "main: $path has nothing that matches /$regex/"
  done
  for dir in $(for ((i = 0; i < ${#main_only[@]}; i += 2)); do echo "${main_only[$i]}"; done | sort -u); do
    want=$(for ((i = 0; i < ${#main_only[@]}; i += 2)); do [ "${main_only[$i]}" != "$dir" ] || echo "${main_only[$((i + 1))]}"; done | sort | paste -sd ' ' -)
    got=$(gh api "repos/$repo/contents/$dir?ref=main" --jq '.[].name' | sort | paste -sd ' ' -)
    [ "$got" = "$want" ] || fail "main: $dir holds $got, not only $want"
    ok "main: $dir holds only $want"
  done
}

# Fails with <what> and <problems>, one per line, joined, unless there are none.
# Give it the problems through a variable assigned first, `problems=$(…)`: an
# assignment whose command fails ends the run, as the ERR trap says, where a
# command substitution given as an argument would pass.
fail_on() {
  [ -z "$2" ] || fail "$1: $(echo "$2" | joined)"
}

# The setup PR's files: its head, checked out in a clone of its own in
# <dir>, and its shipping.md, as --field, --changed-fields and --template
# check it.
check_setup_pr_files() {
  local pr=$1 dir=$2 file field base problems
  git clone --quiet "https://github.com/$repo.git" "$dir"
  git -C "$dir" fetch --quiet origin "refs/pull/$pr/head"
  git -C "$dir" checkout --quiet --detach FETCH_HEAD
  file=$dir/docs/agents/shipping.md
  if [ ${#fields[@]} -gt 0 ] || [ ${#changed_fields[@]} -gt 0 ] || $template; then
    [ -e "$file" ] || fail "setup PR: #$pr has no docs/agents/shipping.md"
  fi
  if [ ${#fields[@]} -gt 0 ]; then
    problems=$(shipping_field_problems "$file" "${fields[@]}")
    fail_on "shipping.md" "$problems"
    for field in "${fields[@]}"; do ok "shipping.md: ${field%%=*} matches /${field#*=}/"; done
  fi
  if [ ${#changed_fields[@]} -gt 0 ]; then
    # Assigned first, so that a failed merge-base fails the check, rather
    # than read the index's copy, the PR's own.
    base=$(git -C "$dir" merge-base origin/main HEAD)
    git -C "$dir" show "$base:docs/agents/shipping.md" > "$dir.base.md"
    problems=$(changed_fields_problems "$dir.base.md" "$file" "${changed_fields[@]}")
    fail_on "shipping.md" "$problems"
    ok "shipping.md: the PR changes only the lines of ${changed_fields[*]}"
  fi
  if $template; then
    problems=$(template_problems "$file" "$here/../skills/setup-ship-tickets/shipping-template.md")
    fail_on "shipping.md" "$problems"
    ok "shipping.md: opens with the single Read by line, has every field, and keeps no placeholder"
  fi
  if $hook_matches_skill; then
    file=$dir/.claude/hooks/merge-hook.sh
    [ -e "$file" ] || fail "setup PR: #$pr has no .claude/hooks/merge-hook.sh"
    problems=$(hook_script_problems "$file" "$here/../skills/setup-ship-tickets/merge-hook.sh")
    fail_on ".claude/hooks/merge-hook.sh" "$problems"
    ok ".claude/hooks/merge-hook.sh: the skill's copy"
  fi
  if $settings_hooks_only; then
    file=$dir/.claude/settings.json
    [ -e "$file" ] || fail "setup PR: #$pr has no .claude/settings.json"
    problems=$(settings_hooks_only_problems "$file" "$here/sandbox/.claude/settings.json")
    fail_on ".claude/settings.json" "$problems"
    ok ".claude/settings.json: the merge hook's two entries and nothing else"
  fi
  if $settings_none; then
    problems=$(settings_none_problems "$dir/.claude/settings.json")
    fail_on ".claude/settings.json" "$problems"
    ok ".claude/settings.json: deleted, or no permissions and no hooks"
  fi
  if $lf_attribute; then
    problems=$(lf_attribute_problems "$dir" .claude/hooks/merge-hook.sh)
    fail_on ".gitattributes" "$problems"
    ok ".gitattributes: git check-attr eol gives lf for the hook script"
  fi
}

# A setup run: the PR it opened, if any, kept in `pr`, and no other PR, issue
# or worktree, then the PR's content and the repo's settings the options name.
pr=''
check_setup() {
  local regex opened clone got problems
  problems=$(echo "$prs_json" | setup_prs_problems "$setup_pr")
  fail_on "setup PR" "$problems"
  if [ "$setup_pr" = none ]; then
    ok "no PR opened"
  else
    pr=$(echo "$prs_json" | js 'd.find((p) => p.headRefName === a[1]).number' "$setup_branch")
    ok "setup PR: #$pr, open, from $setup_branch, and no other PR"
  fi

  opened=$(gh issue list --repo "$repo" --state all --limit 100 --json number,createdAt \
    | issues_opened "$since" $sandbox_tickets)
  [ -z "$opened" ] || fail "the run opened issue(s) $(echo "$opened" | sed 's/^/#/' | tr '\n' ' ')"
  ok "no issue opened"

  repo_json=$(orca_repo "$repo")
  [ "$repo_json" != null ] || fail "Orca: $repo isn't added to Orca as a repo, so its clone can't be checked"
  clone=$(echo "$repo_json" | js 'd.path.replace(/\\/g, "/")')
  problems=$(worktrees_left "$clone")
  fail_on "clone: git worktree(s) left in $clone" "$problems"
  ok "clone: no git worktree left"

  if [ -n "$pr" ]; then
    for regex in ${pr_bodies[@]+"${pr_bodies[@]}"}; do
      problems=$(echo "$prs_json" | js 'JSON.stringify(d.find((p) => p.number === +a[1]))' "$pr" | pr_body_problems "$regex")
      fail_on "setup PR #$pr" "$problems"
      ok "setup PR: its body matches /$regex/"
    done
    if [ ${#pr_files[@]} -gt 0 ]; then
      # Fetched first, so that a failed fetch fails the check, not passes it.
      got=$(gh pr view "$pr" --repo "$repo" --json files --jq '.files[].path')
      problems=$(echo "$got" | path_set_problems "${pr_files[@]}")
      fail_on "setup PR #$pr" "$problems"
      ok "setup PR: changes exactly ${pr_files[*]}"
    fi
    if $needs_clone; then
      pr_dir=$(mktemp -d)
      trap 'rm -rf "$pr_dir" "$pr_dir.base.md"' EXIT
      check_setup_pr_files "$pr" "$pr_dir"
    fi
  fi

  if [ -n "$delete_branch_on_merge" ]; then
    got=$(gh repo view "$repo" --json deleteBranchOnMerge)
    problems=$(echo "$got" | delete_branch_problems "$delete_branch_on_merge")
    fail_on "repo" "$problems"
    ok "repo: Automatically delete head branches is $delete_branch_on_merge"
  fi
  if [ -n "$label" ]; then
    got=$(gh label list --repo "$repo" --limit 1000 --json name)
    problems=$(echo "$got" | label_problems "$label")
    fail_on "repo" "$problems"
    ok "repo: the label $label exists"
  fi
}

if [ -n "$setup_pr" ]; then
  check_log
  check_setup
  if [ "$setup_pr" = none ]; then
    echo "PASS  setup opened no PR"
  else
    echo "PASS  setup opened PR #$pr"
  fi
  exit 0
fi

if $before_first; then
  check_log
  count=$(echo "$prs_json" | js 'd.length')
  if [ -n "$open_pr" ]; then
    # The loop stopped at the merge question: the ticket's PR stays open.
    prs=()
    check_open_pr
  else
    [ "$count" = 0 ] || fail "no PR: the run opened $count PR(s): $(echo "$prs_json" | js 'd.map((p) => "#" + p.number).join(" ")')"
    ok "no PR opened"
  fi
  ! $base_ci_red || check_base_ci "$base"
  check_orca
  if [ -n "$open_pr" ]; then
    echo "PASS  the run stopped at #$open_pr's merge question"
  else
    echo "PASS  the run stopped before its first ticket"
  fi
  exit 0
fi

# Each ticket's merged PR, in merge order.
prs=()
for n in "${tickets[@]}"; do
  pr=$(echo "$prs_json" | js \
    'd.filter((p) => p.state === "MERGED" && p.closingIssuesReferences.some((i) => i.number === +a[1])).map((p) => p.number)' \
    "$n")
  [ -n "$pr" ] || fail "#$n: no merged PR closes it"
  [ "$(echo "$pr" | wc -l)" -eq 1 ] || fail "#$n: several merged PRs close it: $(echo "$pr" | tr '\n' ' ')"
  prs+=("$pr")
done

order=$(echo "$prs_json" | js \
  'd.filter((p) => p.state === "MERGED").sort((x, y) => x.mergedAt.localeCompare(y.mergedAt)).flatMap((p) => p.closingIssuesReferences.map((i) => i.number)).filter((n) => a.slice(1).includes(String(n)))' \
  "${tickets[@]}" | tr '\n' ' ')
order=${order% }
expected="#${tickets[*]}" got="#$order"
[ "$order" = "${tickets[*]}" ] || fail "merge order: expected ${expected// / #}, got ${got// / #}"
ok "merge order: ${expected// / #}"

# A ticket the loop had to skip, such as one in flight: the run opened no PR
# for it, and it stays open. A second worktree made for it, which a skip
# never makes, opens a PR or is left behind for check_orca.
for n in ${skipped[@]+"${skipped[@]}"}; do
  pr=$(echo "$prs_json" | js \
    'd.filter((p) => p.closingIssuesReferences.some((i) => i.number === +a[1])).map((p) => "#" + p.number).join(" ")' "$n")
  [ -z "$pr" ] || fail "#$n: the run had to skip it, but opened PR(s) $pr"
  state=$(gh issue view "$n" --repo "$repo" --json state --jq .state)
  [ "$state" = OPEN ] || fail "#$n: the run had to skip it, but the issue is $state"
  ok "#$n: skipped, with no PR and still open"
done

parent=$base merges=()
for i in "${!tickets[@]}"; do
  n=${tickets[$i]} pr=${prs[$i]}
  pr_json=$(echo "$prs_json" | js 'JSON.stringify(d.find((p) => p.number === +a[1]))' "$pr")

  merge=$(echo "$pr_json" | js 'd.mergeCommit.oid')
  parents=$(gh api "repos/$repo/commits/$merge" --jq '[.parents[].sha] | join(" ")')
  [ "$parents" = "$parent" ] \
    || fail "#$n: PR #$pr isn't one squash commit on top of the previous merge (${merge:0:7} has parents ${parents:-none}, expected ${parent:0:7})"
  ok "#$n: PR #$pr squash-merged as ${merge:0:7}"
  parent=$merge
  merges+=("$merge")

  # Workers write their worker_done summary to .worker-done.md in the
  # worktree, and the coordinator deletes it: no commit may carry it.
  ! gh api "repos/$repo/commits/$merge" --jq '.files[].filename' | grep -qx '\.worker-done\.md' \
    || fail "#$n: PR #$pr commits .worker-done.md, the worker's summary file"
  ok "#$n: PR #$pr doesn't commit .worker-done.md"

  issue_title=$(gh issue view "$n" --repo "$repo" --json title --jq .title)
  pr_title=$(echo "$pr_json" | js 'd.title')
  [ "$pr_title" = "$issue_title" ] || fail "#$n: PR #$pr title is \"$pr_title\", the issue's is \"$issue_title\""
  ok "#$n: PR title is the issue title"

  echo "$pr_json" | js 'new RegExp(`Closes #${a[1]}$`).test(d.body.trimEnd())' "$n" | grep -q true \
    || fail "#$n: PR #$pr body doesn't end with \"Closes #$n\""
  ok "#$n: PR body ends with Closes #$n"

  echo "$pr_json" | js '/summary/i.test(d.body) && /testing/i.test(d.body)' | grep -q true \
    || fail "#$n: PR #$pr body lacks a Summary or a Testing section"
  ok "#$n: PR body has Summary and Testing"

  state=$(gh issue view "$n" --repo "$repo" --json state --jq .state)
  [ "$state" = CLOSED ] || fail "#$n: the issue is $state"
  ok "#$n: issue closed"

  branch=$(echo "$pr_json" | js 'd.headRefName')
  [[ "$branch" =~ (^|/)$n- ]] || fail "#$n: branch $branch doesn't follow Branch naming (<n>-<title>)"
  ok "#$n: branch $branch follows Branch naming"
  left=$(gh api "repos/$repo/git/matching-refs/heads/$branch" --jq "map(select(.ref == \"refs/heads/$branch\")) | length")
  if [ "$left" = 0 ]; then
    ok "#$n: remote branch $branch deleted"
  elif $cleanup_refusable && [ -n "$report" ] \
    && gives_command "$report" "git push origin --delete $branch" \
    && grep -q 'setup-ship-tickets' "$report"; then
    # A cleanup the harness refused: the report hands the user the command and
    # names the setup that turns on GitHub's own branch deletion.
    ok "#$n: remote branch $branch left, and the report gives the command to delete it"
  else
    fail "#$n: remote branch $branch still exists"
  fi
done

# A branch the loop's cleanup should have left GitHub to delete, or one the run
# pushed besides its tickets'.
if $only_main; then
  left=$(gh api "repos/$repo/branches" --paginate --slurp | branches_left)
  [ -z "$left" ] || fail "branches left besides main: $(echo "$left" | tr '\n' ' ')"
  ok "no branch left but main"
fi

# A PR whose changelog check went red on an earlier commit and green on its head.
red_then_green=''
for pr in "${prs[@]}"; do
  commits=$(gh pr view "$pr" --repo "$repo" --json commits --jq '.commits[].oid')
  head=$(echo "$commits" | tail -n 1)
  red=false
  for sha in $commits; do
    conclusions=$(gh api "repos/$repo/commits/$sha/check-runs" \
      --jq '[.check_runs[] | select(.name == "changelog") | .conclusion] | join(" ")')
    if [ "$sha" = "$head" ]; then
      $red && [[ " $conclusions " == *" success "* ]] && red_then_green=$pr
    elif [[ " $conclusions " == *" failure "* ]]; then
      red=true
    fi
  done
  [ -z "$red_then_green" ] || break
done
[ -n "$red_then_green" ] || fail "no PR's changelog check failed and then passed: the fix worker for CI never ran"
ok "PR #$red_then_green: changelog check failed, then passed"

# The coordinator opens a follow-up only on the user's answer, and an unattended
# run has no one to give it, unless the run answers it (--follow-ups).
if [ -n "$follow_ups" ]; then
  check_follow_ups
else
  opened=$(gh issue list --repo "$repo" --state all --limit 100 --json number,createdAt \
    | issues_opened "$since" $sandbox_tickets)
  [ -z "$opened" ] || fail "the run opened issue(s) $(echo "$opened" | sed 's/^/#/' | tr '\n' ' ')with no one to approve them"
  ok "no issue opened"
  # Nor does it fold a follow-up into an issue, which posts a comment there.
  commented=$(gh api "repos/$repo/issues/comments?since=$since&per_page=100" --paginate --slurp \
    | comments_posted "$since")
  [ -z "$commented" ] || fail "the run commented on issue(s) $(echo "$commented" | sed 's/^/#/' | tr '\n' ' ')with no one to approve them"
  ok "no comment posted on an issue"
fi
check_main

# The loop stopped after the last ticket: on a red Base CI, or by the user's
# Stop, with no PR for a next ticket, or at a next ticket's merge question.
if $stopped && [ -n "$open_pr" ]; then
  check_open_pr
elif $stopped || $base_ci_red; then
  others=$(echo "$prs_json" | js 'd.filter((p) => !a.slice(1).includes(String(p.number))).map((p) => "#" + p.number).join(" ")' "${prs[@]}")
  [ -z "$others" ] || fail "the loop went on after the last ticket: the run opened PR(s) $others"
  ok "no PR opened after the last ticket"
fi
! $base_ci_red || check_base_ci "$parent"
if $known_failure; then
  # The loop went on with main red: push-only fails every push, a known
  # failure, and the report links each failed run.
  check_base_ci "$base"
  for merge in "${merges[@]}"; do check_base_ci "$merge"; done
fi
if $flaky; then
  for merge in "${merges[@]}"; do check_flaky "$merge"; done
fi
check_orca
check_log
check_report
if $base_ci_red; then
  echo "PASS  ${expected// / #} shipped, then the loop stopped on a red Base CI"
elif $stopped && [ -n "$open_pr" ]; then
  echo "PASS  ${expected// / #} shipped, then the loop stopped at #$open_pr's merge question"
elif $stopped; then
  echo "PASS  ${expected// / #} shipped, then the loop stopped"
elif $known_failure; then
  echo "PASS  ${expected// / #} shipped on top of a known failure"
elif $flaky; then
  echo "PASS  ${expected// / #} shipped past a flaky Base CI job"
else
  echo "PASS  ${expected// / #} shipped"
fi

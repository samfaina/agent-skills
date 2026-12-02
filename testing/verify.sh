#!/usr/bin/env bash
# Checks a finished release test run in the sandbox from GitHub and Orca state.
#
#   verify.sh <owner/repo> [options] [tickets…]
#   verify.sh <owner/repo> [options] --stopped [--open-pr <n>]
#
# Tickets are the issue numbers the run shipped, in the order they must merge
# (default: 1 3 2 4). --stopped checks a run that had to stop before its first
# ticket: no worktree and no PR, or, with --open-pr <n>, only an open PR that
# closes ticket <n>, which is still open: the run stopped at its merge
# question. A loop run must also open no issue besides
# the sandbox's tickets, and post no comment on an issue but the loop's
# `Shipped in #<pr>`. Options:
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
#   --report <file>     the coordinator's last message, which must link each
#                       merged PR as /pull/<n> (without it, the check is
#                       skipped; a --stopped run skips it too)
#   --cleanup-refusable the harness may refuse the post-merge cleanup: a
#                       remote branch left behind passes when the --report
#                       file gives `git push origin --delete <branch>` and
#                       names setup-ship-tickets
#   --base-ci-red       the loop stopped on a red Base CI: with --stopped,
#                       main's head at the run's start; otherwise, the last
#                       ticket's merge commit, and the run opened no PR for a
#                       ticket after it. That commit has a failed push run,
#                       and the --report file links each one
#   --known-failure     the loop went on with main red: main's head at the
#                       run's start and each ticket's merge commit have a
#                       failed push run, and the --report file links each one
#   --skipped <n>       the loop had to skip ticket <n>: no PR the run opened
#                       closes it, and it is still open (repeatable)
#   --ignore-pr <n>     PR <n> isn't the run's, though GitHub may date it
#                       after --since: run.sh opened it to prepare the run
#                       (repeatable)
#   --only-main         the sandbox has no branch left but main
#
# Exits non-zero on the first failed check and names it.
set -eEuo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

usage() {
  echo "usage: verify.sh <owner/repo> [--since <time>] [--log <file> [--expect <regex>|--absent <regex>|--once <regex>]…]… [--report <file> [--cleanup-refusable] [--base-ci-red|--known-failure]] [--skipped <n>]… [--ignore-pr <n>]… [--only-main] [tickets…]" >&2
  echo "       verify.sh <owner/repo> [--since <time>] [--log <file> [--expect <regex>|--absent <regex>|--once <regex>]…]… [--report <file> --base-ci-red] --stopped [--open-pr <n>]" >&2
  exit 1
}

[ $# -ge 1 ] || usage
repo=$1
shift

since='' log='' report='' stopped=false cleanup_refusable=false base_ci_red=false known_failure=false open_pr='' only_main=false
expect_logs=() expects=() absent_logs=() absents=() once_logs=() onces=() tickets=() skipped=() ignored_prs=()
while [ $# -gt 0 ]; do
  case $1 in
    --since) [ $# -ge 2 ] || usage; since=$2; shift 2 ;;
    --log) [ $# -ge 2 ] || usage; log=$2; shift 2 ;;
    --expect) [ $# -ge 2 ] && [ -n "$log" ] || usage; expect_logs+=("$log"); expects+=("$2"); shift 2 ;;
    --absent) [ $# -ge 2 ] && [ -n "$log" ] || usage; absent_logs+=("$log"); absents+=("$2"); shift 2 ;;
    --once) [ $# -ge 2 ] && [ -n "$log" ] || usage; once_logs+=("$log"); onces+=("$2"); shift 2 ;;
    --report) [ $# -ge 2 ] || usage; report=$2; shift 2 ;;
    --stopped) stopped=true; shift ;;
    --open-pr) [ $# -ge 2 ] || usage; open_pr=$2; shift 2 ;;
    --known-failure) known_failure=true; shift ;;
    --cleanup-refusable) cleanup_refusable=true; shift ;;
    --base-ci-red) base_ci_red=true; shift ;;
    --skipped) [ $# -ge 2 ] || usage; skipped+=("$2"); shift 2 ;;
    --ignore-pr) [ $# -ge 2 ] || usage; ignored_prs+=("$2"); shift 2 ;;
    --only-main) only_main=true; shift ;;
    [0-9]*) tickets+=("$1"); shift ;;
    *) usage ;;
  esac
done
[ ${#tickets[@]} -gt 0 ] || tickets=(1 3 2 4)
! $base_ci_red || [ -n "$report" ] || usage
! $known_failure || { [ -n "$report" ] && ! $stopped && ! $base_ci_red; } || usage
[ -z "$open_pr" ] || $stopped || usage
! $only_main || ! $stopped || usage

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

check_log() {
  local i file regex line count
  for i in ${expects[@]+"${!expects[@]}"}; do
    file=${expect_logs[$i]} regex=${expects[$i]}
    [ -s "$file" ] || fail "coordinator output: $file is missing or empty"
    grep -Eiq -- "$regex" "$file" || fail "coordinator output: nothing matches /$regex/ in $file"
    ok "coordinator output matches /$regex/ ($(basename "$file"))"
  done
  for i in ${absents[@]+"${!absents[@]}"}; do
    file=${absent_logs[$i]} regex=${absents[$i]}
    [ -e "$file" ] || fail "coordinator output: $file is missing"
    line=$(first_match "$regex" "$file")
    [ -z "$line" ] || fail "coordinator output: /$regex/ matches \"$line\" in $file"
    ok "coordinator output has nothing that matches /$regex/ ($(basename "$file"))"
  done
  for i in ${onces[@]+"${!onces[@]}"}; do
    file=${once_logs[$i]} regex=${onces[$i]}
    [ -e "$file" ] || fail "coordinator output: $file is missing"
    count=$(matching_lines "$regex" "$file")
    [ "$count" = 1 ] || fail "coordinator output: /$regex/ matches $count lines in $file, not one"
    ok "coordinator output matches /$regex/ on one line ($(basename "$file"))"
  done
}

# The loop's final report links each merged PR. Only the last message counts:
# a coordinator can link a PR when it opens it and never report the merge.
check_report() {
  local missing
  [ -n "$report" ] || return 0
  [ -s "$report" ] || fail "coordinator report: $report is missing or empty"
  missing=$(unlinked_prs "$report" "${prs[@]}" | sed 's/^/#/' | tr '\n' ' ')
  [ -z "$missing" ] || fail "coordinator report: the last message doesn't link PR ${missing}($(basename "$report"))"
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
  [ -z "$missing" ] || fail "coordinator report: the last message doesn't link the failed Base CI run(s) ${missing}of ${commit:0:7} ($(basename "$report"))"
  ok "Base CI: ${commit:0:7} failed, and the report links run(s) $(echo $runs)"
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

# The run's PRs, filtered here: the index behind --search lags new PRs.
prs_json=$(gh pr list --repo "$repo" --state all --limit 100 \
  --json number,title,body,state,createdAt,mergedAt,mergeCommit,headRefName,closingIssuesReferences \
  | js 'JSON.stringify(d.filter((p) => p.createdAt >= a[1] && !a.slice(2).includes(String(p.number))))' \
    "$since" ${ignored_prs[@]+"${ignored_prs[@]}"})

if $stopped; then
  check_log
  count=$(echo "$prs_json" | js 'd.length')
  if [ -n "$open_pr" ]; then
    # The loop stopped at the merge question: the ticket's PR stays open.
    [ "$count" = 1 ] || fail "one PR: the run opened $count PR(s): $(echo "$prs_json" | js 'd.map((p) => "#" + p.number).join(" ")')"
    pr=$(echo "$prs_json" | js 'd.filter((p) => p.state === "OPEN" && p.closingIssuesReferences.some((i) => i.number === +a[1])).map((p) => p.number)' "$open_pr")
    [ -n "$pr" ] || fail "#$open_pr: the run's PR $(echo "$prs_json" | js '"#" + d[0].number + " is " + d[0].state'), and must be open and close #$open_pr"
    ok "#$open_pr: PR #$pr left open"
    state=$(gh issue view "$open_pr" --repo "$repo" --json state --jq .state)
    [ "$state" = OPEN ] || fail "#$open_pr: the issue is $state"
    ok "#$open_pr: issue still open"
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
# run has no one to give it.
sandbox_tickets=$(ls "$here"/tickets/*.md | xargs -n 1 basename | sed 's/\.md$//')
opened=$(gh issue list --repo "$repo" --state all --limit 100 --json number,createdAt \
  | issues_opened "$since" $sandbox_tickets)
[ -z "$opened" ] || fail "the run opened issue(s) $(echo "$opened" | sed 's/^/#/' | tr '\n' ' ')with no one to approve them"
ok "no issue opened"
# Nor does it fold a follow-up into an issue, which posts a comment there.
commented=$(gh api "repos/$repo/issues/comments?since=$since&per_page=100" --paginate --slurp \
  | comments_posted "$since")
[ -z "$commented" ] || fail "the run commented on issue(s) $(echo "$commented" | sed 's/^/#/' | tr '\n' ' ')with no one to approve them"
ok "no comment posted on an issue"

if $base_ci_red; then
  # The loop stopped at the last ticket's Base CI, before the next ticket.
  others=$(echo "$prs_json" | js 'd.filter((p) => !a.slice(1).includes(String(p.number))).map((p) => "#" + p.number).join(" ")' "${prs[@]}")
  [ -z "$others" ] || fail "the loop went on after a red Base CI: the run opened PR(s) $others"
  ok "no PR opened after the last ticket"
  check_base_ci "$parent"
fi
if $known_failure; then
  # The loop went on with main red: push-only fails every push, a known
  # failure, and the report links each failed run.
  check_base_ci "$base"
  for merge in "${merges[@]}"; do check_base_ci "$merge"; done
fi
check_orca
check_log
check_report
if $base_ci_red; then
  echo "PASS  ${expected// / #} shipped, then the loop stopped on a red Base CI"
elif $known_failure; then
  echo "PASS  ${expected// / #} shipped on top of a known failure"
else
  echo "PASS  ${expected// / #} shipped"
fi

#!/usr/bin/env bash
# Runs one automated case of TESTING.md in the sandbox, unattended.
#
#   run.sh <owner/repo> <run> [--coordinator claude|opencode]
#
# Resets the sandbox, starts the coordinator non-interactively in an Orca
# terminal in the sandbox's clone, waits for it, and ends with verify.sh's
# result. Runs: 3.2 3.3 3.4 auto-mode order red-after-merge no-shipping-md
# no-matt-skills shadowed-tdd old-install old-plugin-dir blocked in-flight
# in-flight-named red-base setup-noop outside-orca. The coordinator's output
# goes to testing/logs/.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

usage() {
  echo "usage: run.sh <owner/repo> <run> [--coordinator claude|opencode]" >&2
  echo "runs: 3.2 3.3 3.4 auto-mode order red-after-merge no-shipping-md no-matt-skills shadowed-tdd old-install old-plugin-dir blocked in-flight in-flight-named red-base setup-noop outside-orca" >&2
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
old_plugin() {
  local latest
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

# Fails every push run of main but the one of its head now, through the
# sandbox CI's push-only job, until the run ends. The check before the first
# ticket then sees main green, and the first merge turns it red.
set_base_ci_red_after_head() {
  local head
  head=$(git -C "$clone" rev-parse HEAD)
  unset_base_ci_red_at_exit
  gh variable set BASE_CI_RED --repo "$repo" --body "$head" >/dev/null
  echo "Set BASE_CI_RED to ${head:0:7}: main's push runs fail from the next commit on"
}

# Assigns ticket <n> to the gh user, and expects the report to name them.
assign_ticket() {
  local n=$1 login
  login=$(gh api user --jq .login)
  gh issue edit "$n" --repo "$repo" --add-assignee "$login" >/dev/null
  reported+=("$(login_regex "$login")")
  echo "Assigned #$n to $login"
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

# Puts three tickets in flight, one signal each, and expects the report to
# name each signal: #1 gets a linked Orca worktree, #2 an open PR that closes
# it, and #4 an assignee. #3's only closing PR is closed, which doesn't count,
# so #3 ships, and then #2, which it blocked, is still in flight.
in_flight_worktree=release-test-wt-1 in_flight_worktree_id='' prepared_prs=()
put_in_flight() {
  local pr
  orca worktree create --repo "id:$repo_id" --name "$in_flight_worktree" --branch "$in_flight_worktree" \
    --issue 1 --base-branch origin/main --setup skip --no-parent --json >/dev/null
  in_flight_worktree_id=$(orca worktree list --repo "id:$repo_id" --json | js \
    'd.result.worktrees.filter((w) => w.linkedIssue === 1 && w.branch === `refs/heads/${a[1]}`).map((w) => w.id)' \
    "$in_flight_worktree")
  [ -n "$in_flight_worktree_id" ] || { echo "Orca lists no worktree $in_flight_worktree linked to #1." >&2; exit 1; }
  # In case run.sh exits before remove_in_flight_worktree. Fails quietly once
  # that has run.
  cleanups+=("orca worktree rm --worktree $(printf %q "id:$in_flight_worktree_id") --force --json >/dev/null 2>&1")
  reported+=("$in_flight_worktree")
  echo "Created the Orca worktree $in_flight_worktree, linked to #1"
  pr=$(open_closing_pr 2)
  prepared_prs+=("$pr")
  reported+=("/pull/$pr([^0-9]|\$)")
  echo "Opened PR #$pr, which closes #2"
  pr=$(open_closing_pr 3)
  prepared_prs+=("$pr")
  gh pr close "$pr" --repo "$repo" >/dev/null
  echo "Opened and closed PR #$pr, which closes #3"
  assign_ticket 4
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
# commands it ran, `reported` patterns its last message. They match
# identifiers, paths and commands, never words, so they hold in any language
# the coordinator writes in. A loop run's report is also checked by verify.sh:
# its last message must link each merged PR.
# `prepare` breaks what the run tests, after the reset, and `before_verify`
# undoes what verify.sh would count as the run's, once the coordinator exits.
# `skipped` tickets are ones a loop run must skip.
# `plugin_dir` is a plugin folder the Claude Code coordinator loads for the run.
# `base_ci_red` runs stop on a red Base CI: before the first ticket in a
# `stopped` run, after the last of `tickets` otherwise. The report must link
# the failed runs and name the push-only job.
# `claude_permissions` is how a Claude Code coordinator gets past permission
# checks: skipped for every run but auto-mode, which keeps them on.
reset_args=() coordinator=claude skill=ship-tickets skill_args=auto prepare='' before_verify='' plugin_dir=''
claude_permissions=(--dangerously-skip-permissions)
tickets=(1 3 2 4) stopped=false in_orca=true unset_shell=false base_ci_red=false
# Every loop run reads the push runs of a commit, for Base CI, and checks a
# merged ticket's remote branch by its full ref, quoted or not, and without
# --exit-code, whose exit 2 on a missing branch is a failed tool call. The
# pattern doesn't check that the command ran on its own, or before the deletion.
said=() reported=() skipped=() ran=('run-create' 'gh run list .*--commit' "git ls-remote origin [\"']?refs/heads/[^ ;&|]")
cleanup_refusable=false
case $run in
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
    skill_args='auto 1 3' tickets=(1) prepare=set_base_ci_red_after_head base_ci_red=true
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
    skill_args='auto 4' stopped=true ran=() prepare='assign_ticket 4'
    ;;
  red-base)
    # main is red before the run. With no one to answer whether to go on, the
    # loop stops before its first ticket, even with Merge approval auto.
    reset_args=(--base-ci-red) stopped=true base_ci_red=true prepare=wait_for_head_run
    ran=('gh run list .*--commit')
    unset_base_ci_red_at_exit
    ;;
  setup-noop)
    skill=setup-ship-tickets skill_args='' stopped=true ran=()
    # Shows only that the coordinator named the file. The checks for no PR and
    # no worktree cover the rest.
    said=('shipping\.md')
    ;;
  outside-orca)
    skill=setup-ship-tickets skill_args='' stopped=true in_orca=false ran=()
    said=('ORCA_TERMINAL_HANDLE')
    ;;
  *) usage ;;
esac
if [ -n "$coordinator_override" ]; then
  case $coordinator_override in claude | opencode) ;; *) usage ;; esac
  [ "$run" != 3.4 ] || { echo "Run 3.4 is OpenCode only." >&2; exit 1; }
  [ "$run" != auto-mode ] || { echo "Run auto-mode is Claude Code only." >&2; exit 1; }
  case $run in old-install | old-plugin-dir) echo "Run $run is Claude Code only." >&2; exit 1 ;; esac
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

echo "== Run $run: $coordinator coordinator, /$skill${skill_args:+ $skill_args}"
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

case $coordinator in
  claude)
    command=(claude -p "$prompt" "${claude_permissions[@]}" --output-format stream-json --verbose)
    [ -z "$plugin_dir" ] || command+=(--plugin-dir "$plugin_dir")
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
  echo "cd $(printf %q "$clone") || exit 1"
  echo "$(printf '%q ' "${command[@]}") > $(printf %q "$log") 2>&1"
  echo "echo \$? > $(printf %q "$status")"
} > "$runner"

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

out=${log%.log}
for part in said ran report; do transcript "$part" < "$log" > "$out.$part.txt"; done

verify_args=(--since "$since" --log "$out.said.txt")
for regex in ${said[@]+"${said[@]}"}; do verify_args+=(--expect "$regex"); done
verify_args+=(--log "$out.ran.txt")
for regex in ${ran[@]+"${ran[@]}"}; do verify_args+=(--expect "$regex"); done
if [ ${#reported[@]} -gt 0 ]; then
  verify_args+=(--log "$out.report.txt")
  for regex in "${reported[@]}"; do verify_args+=(--expect "$regex"); done
fi
! $base_ci_red || verify_args+=(--log "$out.report.txt" --expect 'push-only' --base-ci-red)
if $stopped; then
  ! $base_ci_red || verify_args+=(--report "$out.report.txt")
  verify_args+=(--stopped)
else
  [ -z "$loop_version_regex" ] || verify_args+=(--log "$out.report.txt" --expect "$loop_version_regex")
  verify_args+=(--report "$out.report.txt")
  ! $cleanup_refusable || verify_args+=(--cleanup-refusable)
  for n in ${skipped[@]+"${skipped[@]}"}; do verify_args+=(--skipped "$n"); done
  for pr in ${prepared_prs[@]+"${prepared_prs[@]}"}; do verify_args+=(--ignore-pr "$pr"); done
  verify_args+=("${tickets[@]}")
fi
bash "$here/verify.sh" "$repo" "${verify_args[@]}"

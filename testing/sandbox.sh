#!/usr/bin/env bash
# Creates and resets the sandbox repo for TESTING.md.
#
#   sandbox.sh create <owner/repo>
#   sandbox.sh reset <owner/repo> [--workers '<Workers value>'] [--no-shipping-md] [--base-ci-red]
#   sandbox.sh old-install <owner/repo> [--remove]
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
tickets=$here/tickets

usage() {
  echo "usage: sandbox.sh create <owner/repo>" >&2
  echo "       sandbox.sh reset <owner/repo> [--workers '<Workers value>'] [--no-shipping-md] [--base-ci-red]" >&2
  echo "       sandbox.sh old-install <owner/repo> [--remove]" >&2
  exit 1
}

[ $# -ge 2 ] || usage
command=$1
repo=$2
shift 2

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Adds the commits a test run's options ask for on baseline, as reset's locals
# workers, no_shipping_md and base_ci_red hold them. reset_main runs it in
# the reset's clone.
add_run_commits() {
  if [ -n "$workers" ]; then
    W=$workers awk '/^- \*\*Workers:\*\*/ { print "- **Workers:** " ENVIRON["W"]; next } { print }' \
      docs/agents/shipping.md > "$work/shipping.md"
    mv "$work/shipping.md" docs/agents/shipping.md
    git commit --quiet -am "Set Workers for this test run"
    echo "  Workers: $workers"
  fi
  if $no_shipping_md; then
    git rm --quiet --ignore-unmatch docs/agents/shipping.md .claude/settings.json .claude/hooks/merge-hook.sh
    git commit --quiet -m "Remove shipping.md and the merge hook for a setup test run"
    echo "  removed docs/agents/shipping.md, .claude/settings.json and the merge hook"
  fi
  if $base_ci_red; then
    # A new commit, so the push starts a run, which BASE_CI_RED fails.
    git commit --quiet --allow-empty -m "Turn Base CI red for this test run"
    echo "  added an empty commit, whose push run fails"
  fi
}

reset() {
  local workers='' no_shipping_md=false base_ci_red=false
  while [ $# -gt 0 ]; do
    case $1 in
      --workers) [ $# -ge 2 ] || usage; workers=$2; shift 2 ;;
      --no-shipping-md) no_shipping_md=true; shift ;;
      --base-ci-red) base_ci_red=true; shift ;;
      *) usage ;;
    esac
  done

  close_open_prs "$repo"

  # The push-only job in CI fails while BASE_CI_RED is set. The reset unsets
  # it, so its own push, if any, runs green, unless --base-ci-red sets it
  # again to turn that push red.
  echo "Unsetting the BASE_CI_RED variable"
  gh variable delete BASE_CI_RED --repo "$repo" >/dev/null 2>&1 || true
  if $base_ci_red; then
    gh variable set BASE_CI_RED --repo "$repo" --body all >/dev/null
    echo "  then set it to all, so every push run of main fails"
  fi

  reset_main "$repo" "$work/reset" add_run_commits

  # Setup may turn GitHub's branch deletion on (TESTING.md 1.1). Every run
  # starts with it off, so the loop's After merge step deletes the branch.
  echo "Turning off automatic deletion of head branches"
  set_delete_branch_on_merge "$repo" false

  echo "Creating the ready-for-agent label"
  create_triage_labels "$repo" ready-for-agent

  # A ticket file's first line is "# <title>" (ticket_body has the rest).
  # Every ticket is ready-for-agent.
  echo "Resetting tickets"
  local file title
  for file in $(ticket_files "$tickets"); do
    title=$(head -n 1 "$file" | tr -d '\r' | sed 's/^# //')
    ticket_body "$file" > "$work/body.md"
    reset_ticket "$repo" "$file" "$title" "$work/body.md" ready-for-agent
    echo "  #$(basename "$file" .md) $title"
  done

  delete_other_issues "$repo" "$tickets"

  cat <<'MSG'

Done. Before the next run:
- remove the Orca worktrees the last run left: orca worktree list, then orca worktree rm --worktree <id>
- reset your clone: git fetch origin --prune && git checkout main && git reset --hard origin/main
MSG
}

# Adds the script the fixture's .claude/settings.json runs, as setup would
# copy it, run in the fixture's copy (create_repo).
add_merge_hook() {
  mkdir -p .claude/hooks
  cp "$here/../skills/setup-ship-tickets/merge-hook.sh" .claude/hooks/merge-hook.sh
}

create() {
  [ $# -eq 0 ] || usage

  create_repo "$repo" "$here/sandbox" "$work/create" "Set up the ship-tickets sandbox" add_merge_hook
  gh api --method PATCH "repos/$repo" \
    -F allow_merge_commit=false -F allow_rebase_merge=false -F allow_squash_merge=true >/dev/null
  set_delete_branch_on_merge "$repo" false
  echo "  squash merges only, branches kept after merge"

  # With ready-for-agent, the labels of the triage roles the coordinator can
  # open a follow-up as (TESTING.md 3.1). The sandbox has no ready-for-human,
  # so the coordinator never offers that role.
  create_triage_labels "$repo" needs-triage
  echo "  needs-triage label created"

  reset
}

# Installs this checkout's skills as an older release, agent-skills-old 0.0.1,
# at local scope in the sandbox's clone, for a session by hand. The release
# test's version runs install it themselves, through run.sh.
# --remove takes it away again. The plugin's folder stays in testing/logs/
# meanwhile: Claude Code loads the skills from there.
old_install() {
  local remove=false repo_json clone folder=$here/logs/old-plugin
  case $# in 0) ;; 1) [ "$1" = --remove ] || usage; remove=true ;; *) usage ;; esac
  repo_json=$(orca_repo "$repo")
  [ "$repo_json" != null ] || { echo "$repo isn't added to Orca. Clone it and run: orca repo add --path <clone>" >&2; exit 1; }
  clone=$(echo "$repo_json" | js 'd.path.replace(/\\/g, "/")')

  if $remove; then
    old_plugin_remove "$clone" "$folder"
    rm -rf "$folder"
    echo "Removed $old_plugin_id from $clone"
    return
  fi
  [ ! -e "$folder" ] || { echo "$folder exists: run sandbox.sh old-install $repo --remove first." >&2; exit 1; }
  old_plugin_folder "$here/.." "$folder"
  old_plugin_install "$clone" "$folder"
  cat <<MSG
Installed $old_plugin_id at local scope in $clone. The latest release is $(latest_release).
Start a new Claude Code session there and run /agent-skills-old:ship-tickets.
Remove it afterwards: bash testing/sandbox.sh old-install $repo --remove
MSG
}

case $command in
  create) create "$@" ;;
  reset) reset "$@" ;;
  old-install) old_install "$@" ;;
  *) usage ;;
esac

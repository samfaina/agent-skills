#!/usr/bin/env bash
# Creates and resets the sandbox repo for TESTING.md.
#
#   sandbox.sh create <owner/repo>
#   sandbox.sh reset <owner/repo> [--workers '<Workers value>'] [--no-shipping-md] [--base-ci-red]
#   sandbox.sh old-install <owner/repo> [--remove]
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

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

  echo "Closing open PRs"
  for pr in $(gh pr list --repo "$repo" --state open --json number --jq '.[].number'); do
    gh pr close "$pr" --repo "$repo" --comment "Closed by sandbox reset." >/dev/null 2>&1
    echo "  closed #$pr"
  done

  # The push-only job in CI fails while BASE_CI_RED is set. The reset unsets
  # it, so its own push, if any, runs green, unless --base-ci-red sets it
  # again to turn that push red.
  echo "Unsetting the BASE_CI_RED variable"
  gh variable delete BASE_CI_RED --repo "$repo" >/dev/null 2>&1 || true
  if $base_ci_red; then
    gh variable set BASE_CI_RED --repo "$repo" --body all >/dev/null
    echo "  then set it to all, so every push run of main fails"
  fi

  echo "Resetting main to the baseline tag"
  rm -rf "$work/reset"
  git clone --quiet "https://github.com/$repo.git" "$work/reset"
  (
    cd "$work/reset"
    git checkout --quiet -B main baseline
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
    git push --quiet --force origin main

    echo "Deleting branches other than main"
    for branch in $(gh api "repos/$repo/branches" --paginate --jq '.[].name'); do
      if [ "$branch" != main ]; then
        git push --quiet origin --delete "$branch"
        echo "  deleted $branch"
      fi
    done
  )

  # Setup may turn GitHub's branch deletion on (TESTING.md 1.1). Every run
  # starts with it off, so the loop's After merge step deletes the branch.
  echo "Turning off automatic deletion of head branches"
  set_delete_branch_on_merge "$repo" false

  echo "Creating the ready-for-agent label"
  gh label create ready-for-agent --repo "$repo" --force --color 0e8a16 \
    --description "Fully specified, ready for an AFK agent" >/dev/null

  echo "Resetting tickets"
  for file in $(ls "$here"/tickets/*.md | sort -V); do
    local n title login
    n=$(basename "$file" .md)
    title=$(head -n 1 "$file" | tr -d '\r' | sed 's/^# //')
    tail -n +3 "$file" | tr -d '\r' > "$work/body.md"

    if gh issue view "$n" --repo "$repo" --json number >/dev/null 2>&1; then
      gh issue edit "$n" --repo "$repo" --title "$title" --body-file "$work/body.md" >/dev/null
      if [ "$(gh issue view "$n" --repo "$repo" --json state --jq .state)" = CLOSED ]; then
        gh issue reopen "$n" --repo "$repo" >/dev/null 2>&1
      fi
      for id in $(gh api "repos/$repo/issues/$n/comments" --paginate --jq '.[].id'); do
        gh api --method DELETE "repos/$repo/issues/comments/$id" >/dev/null
      done
    else
      local url
      url=$(gh issue create --repo "$repo" --title "$title" --body-file "$work/body.md")
      if [ "${url##*/}" != "$n" ]; then
        echo "Created $url, but tickets/$n.md expects issue #$n." >&2
        exit 1
      fi
    fi

    # The in-flight runs assign a ticket.
    for login in $(gh issue view "$n" --repo "$repo" --json assignees --jq '.assignees[].login'); do
      gh issue edit "$n" --repo "$repo" --remove-assignee "$login" >/dev/null
    done
    for label in $(gh issue view "$n" --repo "$repo" --json labels --jq '.labels[].name'); do
      if [ "$label" != ready-for-agent ]; then
        gh issue edit "$n" --repo "$repo" --remove-label "$label" >/dev/null
      fi
    done
    gh issue edit "$n" --repo "$repo" --add-label ready-for-agent >/dev/null
    echo "  #$n $title"
  done

  # The follow-ups a run opens would turn up in the next run's same-code
  # search (TESTING.md 3.1), closed ones too, for 14 days. gh issue list
  # returns no PRs, so the PRs stay.
  echo "Deleting issues other than the tickets"
  local issues
  issues=$(gh issue list --repo "$repo" --state all --limit 100000 --json number --jq '.[].number')
  for n in $issues; do
    [ ! -e "$here/tickets/$n.md" ] || continue
    if ! gh issue delete "$n" --repo "$repo" --yes >/dev/null; then
      echo "Couldn't delete issue #$n. gh needs admin access to $repo." >&2
      exit 1
    fi
    echo "  deleted #$n"
  done

  cat <<'MSG'

Done. Before the next run:
- remove the Orca worktrees the last run left: orca worktree list, then orca worktree rm --worktree <id>
- reset your clone: git fetch origin --prune && git checkout main && git reset --hard origin/main
MSG
}

create() {
  [ $# -eq 0 ] || usage

  echo "Creating $repo"
  cp -r "$here/sandbox" "$work/create"
  # The script the fixture's .claude/settings.json runs, as setup would copy it.
  mkdir -p "$work/create/.claude/hooks"
  cp "$here/../skills/setup-ship-tickets/merge-hook.sh" "$work/create/.claude/hooks/merge-hook.sh"
  (
    cd "$work/create"
    git init --quiet -b main
    git add -A
    git commit --quiet -m "Set up the ship-tickets sandbox"
    git tag baseline
    gh repo create "$repo" --private --source . --push >/dev/null
    git push --quiet origin baseline
  )
  gh api --method PATCH "repos/$repo" \
    -F allow_merge_commit=false -F allow_rebase_merge=false -F allow_squash_merge=true >/dev/null
  set_delete_branch_on_merge "$repo" false
  echo "  squash merges only, branches kept after merge"

  # With ready-for-agent, the labels of the triage roles the coordinator can
  # open a follow-up as (TESTING.md 3.1). The sandbox has no ready-for-human,
  # so the coordinator never offers that role.
  gh label create needs-triage --repo "$repo" --force --color d4c5f9 \
    --description "Maintainer needs to evaluate this issue" >/dev/null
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

#!/usr/bin/env bash
# Creates and resets the route sandbox for TESTING.md case 4.1: the repo
# route-tickets runs against, with the tickets in testing/route-tickets/.
#
#   route-sandbox.sh create <owner/repo>
#   route-sandbox.sh reset <owner/repo>
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
tickets=$here/route-tickets

usage() {
  echo "usage: route-sandbox.sh create <owner/repo>" >&2
  echo "       route-sandbox.sh reset <owner/repo>" >&2
  exit 1
}

[ $# -eq 2 ] || usage
command=$1
repo=$2

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The ticket files, in issue order: <n>.md is issue #n.
ticket_files() {
  ls "$tickets"/[0-9]*.md | sort -V
}

# A ticket file's first line is "# <title>", its second "Label: <label>",
# empty for none, and its body starts on the fourth.
ticket_title() { head -n 1 "$1" | tr -d '\r' | sed 's/^# //'; }
ticket_label() { sed -n '2p' "$1" | tr -d '\r' | sed 's/^Label: *//'; }
ticket_body() { tail -n +4 "$1" | tr -d '\r'; }

# The issue a "Part of #<n>" line of a ticket's body names, if any.
ticket_parent() { ticket_body "$1" | sed -n 's/^Part of #\([0-9][0-9]*\)$/\1/p' | head -n 1; }

reset() {
  echo "Closing open PRs"
  for pr in $(gh pr list --repo "$repo" --state open --json number --jq '.[].number'); do
    gh pr close "$pr" --repo "$repo" --comment "Closed by sandbox reset." >/dev/null 2>&1
    echo "  closed #$pr"
  done

  echo "Resetting main to the baseline tag"
  git clone --quiet "https://github.com/$repo.git" "$work/reset"
  (
    cd "$work/reset"
    git checkout --quiet -B main baseline
    git push --quiet --force origin main
    echo "Deleting branches other than main"
    for branch in $(gh api "repos/$repo/branches" --paginate --jq '.[].name'); do
      if [ "$branch" != main ]; then
        git push --quiet origin --delete "$branch"
        echo "  deleted $branch"
      fi
    done
  )

  echo "Creating the triage labels"
  gh label create ready-for-agent --repo "$repo" --force --color 0e8a16 \
    --description "Fully specified, ready for an AFK agent" >/dev/null
  gh label create ready-for-human --repo "$repo" --force --color 1d76db \
    --description "Requires human implementation" >/dev/null
  gh label create needs-triage --repo "$repo" --force --color d4c5f9 \
    --description "Maintainer needs to evaluate this issue" >/dev/null

  echo "Resetting tickets"
  local file n title label body=$work/body.md url login stale_label
  for file in $(ticket_files); do
    n=$(basename "$file" .md)
    title=$(ticket_title "$file")
    label=$(ticket_label "$file")
    ticket_body "$file" > "$body"

    if gh issue view "$n" --repo "$repo" --json number >/dev/null 2>&1; then
      gh issue edit "$n" --repo "$repo" --title "$title" --body-file "$body" --remove-milestone >/dev/null
      if [ "$(gh issue view "$n" --repo "$repo" --json state --jq .state)" = CLOSED ]; then
        gh issue reopen "$n" --repo "$repo" >/dev/null 2>&1
      fi
      for id in $(gh api "repos/$repo/issues/$n/comments" --paginate --jq '.[].id'); do
        gh api --method DELETE "repos/$repo/issues/comments/$id" >/dev/null
      done
    else
      url=$(gh issue create --repo "$repo" --title "$title" --body-file "$body")
      if [ "${url##*/}" != "$n" ]; then
        echo "Created $url, but route-tickets/$n.md expects issue #$n." >&2
        exit 1
      fi
    fi

    # An assignee puts a ticket in flight.
    for login in $(gh issue view "$n" --repo "$repo" --json assignees --jq '.assignees[].login'); do
      gh issue edit "$n" --repo "$repo" --remove-assignee "$login" >/dev/null
    done
    for stale_label in $(gh issue view "$n" --repo "$repo" --json labels --jq '.labels[].name'); do
      [ "$stale_label" = "$label" ] || gh issue edit "$n" --repo "$repo" --remove-label "$stale_label" >/dev/null
    done
    [ -z "$label" ] || gh issue edit "$n" --repo "$repo" --add-label "$label" >/dev/null
    echo "  #$n $title${label:+ ($label)}"
  done

  # route-tickets reads the tracker's own links too, so the tickets get only
  # the ones their files give: a "Part of #<n>" line makes the ticket a
  # sub-issue of #n, as a spec broken into tickets has them, and no ticket has
  # a dependency outside its body's "Blocked by:" line.
  echo "Resetting sub-issues and dependencies"
  local parent child child_id blocker_id
  for file in $(ticket_files); do
    n=$(basename "$file" .md)
    gh api "repos/$repo/issues/$n/sub_issues" --paginate --jq '.[] | "\(.number) \(.id)"' |
      while read -r child child_id; do
        [ -e "$tickets/$child.md" ] && [ "$(ticket_parent "$tickets/$child.md")" = "$n" ] && continue
        gh api --method DELETE "repos/$repo/issues/$n/sub_issue" -F "sub_issue_id=$child_id" >/dev/null
        echo "  removed #$child from the sub-issues of #$n"
      done
    for blocker_id in $(gh api "repos/$repo/issues/$n/dependencies/blocked_by" --paginate --jq '.[].id'); do
      gh api --method DELETE "repos/$repo/issues/$n/dependencies/blocked_by/$blocker_id" >/dev/null
      echo "  removed a dependency of #$n"
    done
  done
  for file in $(ticket_files); do
    n=$(basename "$file" .md)
    parent=$(ticket_parent "$file")
    [ -n "$parent" ] || continue
    if ! gh api "repos/$repo/issues/$parent/sub_issues" --paginate --jq '.[].number' | grep -qx "$n"; then
      child_id=$(gh api "repos/$repo/issues/$n" --jq .id)
      gh api --method POST "repos/$repo/issues/$parent/sub_issues" -F "sub_issue_id=$child_id" -F replace_parent=true >/dev/null
    fi
    echo "  #$n is a sub-issue of #$parent"
  done

  echo "Deleting issues other than the tickets"
  local issues
  issues=$(gh issue list --repo "$repo" --state all --limit 100000 --json number --jq '.[].number')
  for n in $issues; do
    [ ! -e "$tickets/$n.md" ] || continue
    if ! gh issue delete "$n" --repo "$repo" --yes >/dev/null; then
      echo "Couldn't delete issue #$n. gh needs admin access to $repo." >&2
      exit 1
    fi
    echo "  deleted #$n"
  done

  cat <<'MSG'

Done. Before the next run, reset your clone: git fetch origin --prune && git checkout main && git reset --hard origin/main
MSG
}

create() {
  echo "Creating $repo"
  cp -r "$here/route-sandbox" "$work/create"
  (
    cd "$work/create"
    git init --quiet -b main
    git add -A
    git commit --quiet -m "Set up the route-tickets sandbox"
    git tag baseline
    gh repo create "$repo" --private --source . --push >/dev/null
    git push --quiet origin baseline
  )
  reset
}

case $command in
  create) create ;;
  reset) reset ;;
  *) usage ;;
esac

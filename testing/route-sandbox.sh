#!/usr/bin/env bash
# Creates and resets the route sandbox for TESTING.md case 4.1: the repo
# route-tickets runs against, with the tickets in testing/route-tickets/.
#
#   route-sandbox.sh create <owner/repo>
#   route-sandbox.sh reset <owner/repo>
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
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

# A ticket file's first line is "# <title>", its second "Label: <label>",
# empty for none, and its body starts on the fourth.
route_ticket_title() { head -n 1 "$1" | tr -d '\r' | sed 's/^# //'; }
route_ticket_label() { sed -n '2p' "$1" | tr -d '\r' | sed 's/^Label: *//'; }
route_ticket_body() { tail -n +4 "$1" | tr -d '\r'; }

# The issue a "Part of #<n>" line of a ticket's body names, if any.
route_ticket_parent() { route_ticket_body "$1" | sed -n 's/^Part of #\([0-9][0-9]*\)$/\1/p' | head -n 1; }

reset() {
  close_open_prs "$repo"
  reset_main "$repo" "$work/reset"

  echo "Creating the triage labels"
  create_triage_labels "$repo" ready-for-agent ready-for-human needs-triage

  echo "Resetting tickets"
  local file title label body=$work/body.md
  for file in $(ticket_files "$tickets"); do
    title=$(route_ticket_title "$file")
    label=$(route_ticket_label "$file")
    route_ticket_body "$file" > "$body"
    reset_ticket "$repo" "$file" "$title" "$body" "$label"
    echo "  #$(basename "$file" .md) $title${label:+ ($label)}"
  done

  # route-tickets reads the tracker's own links too, so the tickets get only
  # the ones their files give: a "Part of #<n>" line makes the ticket a
  # sub-issue of #n, as a spec broken into tickets has them, and no ticket has
  # a dependency outside its body's "Blocked by:" line.
  echo "Resetting sub-issues and dependencies"
  local n parent child child_id blocker_id
  for file in $(ticket_files "$tickets"); do
    n=$(basename "$file" .md)
    gh api "repos/$repo/issues/$n/sub_issues" --paginate --jq '.[] | "\(.number) \(.id)"' |
      while read -r child child_id; do
        [ -e "$tickets/$child.md" ] && [ "$(route_ticket_parent "$tickets/$child.md")" = "$n" ] && continue
        gh api --method DELETE "repos/$repo/issues/$n/sub_issue" -F "sub_issue_id=$child_id" >/dev/null
        echo "  removed #$child from the sub-issues of #$n"
      done
    for blocker_id in $(gh api "repos/$repo/issues/$n/dependencies/blocked_by" --paginate --jq '.[].id'); do
      gh api --method DELETE "repos/$repo/issues/$n/dependencies/blocked_by/$blocker_id" >/dev/null
      echo "  removed a dependency of #$n"
    done
  done
  for file in $(ticket_files "$tickets"); do
    n=$(basename "$file" .md)
    parent=$(route_ticket_parent "$file")
    [ -n "$parent" ] || continue
    if ! gh api "repos/$repo/issues/$parent/sub_issues" --paginate --jq '.[].number' | grep -qx "$n"; then
      child_id=$(gh api "repos/$repo/issues/$n" --jq .id)
      gh api --method POST "repos/$repo/issues/$parent/sub_issues" -F "sub_issue_id=$child_id" -F replace_parent=true >/dev/null
    fi
    echo "  #$n is a sub-issue of #$parent"
  done

  delete_other_issues "$repo" "$tickets"

  cat <<'MSG'

Done. Before the next run, reset your clone: git fetch origin --prune && git checkout main && git reset --hard origin/main
MSG
}

create() {
  create_repo "$repo" "$here/route-sandbox" "$work/create" "Set up the route-tickets sandbox"
  reset
}

case $command in
  create) create ;;
  reset) reset ;;
  *) usage ;;
esac

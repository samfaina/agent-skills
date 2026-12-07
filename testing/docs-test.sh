#!/usr/bin/env bash
# Checks that every block a reader can copy from the docs holds at most one
# slash command. Claude Code takes one command per message: pasting two runs
# the first with the second as part of its argument, so
# `/plugin marketplace add` fails with "is not a valid GitHub owner/repo
# shorthand". Covers the fenced blocks in README.md and docs/, and the copy
# buttons' <code> blocks on the landing page. Also checks that every
# `npx skills add` of these skills in README.md and docs/ names the release
# tag the marketplace serves, so a release PR that moves the marketplace
# can't leave one behind. The ADRs are history and keep the commands they
# describe. No network.
#
#   docs-test.sh
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
. "$here/lib.sh"
cd "$root"

files=(README.md $(git ls-files 'docs/*.md'))

awk '
  FNR == 1 { inblock = 0 }
  function close_block() {
    if (count > 1) { printf "FAIL  %s:%d: %d slash commands in one copyable block\n", FILENAME, start, count; bad++ }
    inblock = 0
  }
  /^```/ {
    if (inblock) close_block(); else { inblock = 1; start = FNR; count = 0 }
    next
  }
  /class="install"><code>/ {
    inblock = 2; start = FNR; count = 0
    sub(/.*class="install"><code>/, "")
  }
  inblock {
    line = $0
    ended = (inblock == 2 && line ~ /<\/code>/)
    sub(/<\/code>.*/, "", line)
    if (line ~ /^\//) count++
    if (ended) close_block()
  }
  END { exit bad > 0 }
' "${files[@]}" >&2
status=$?

if [ $status -eq 0 ]; then
  echo "ok    one slash command per copyable block"
fi

# Every `npx skills add` of these skills installs the latest release: the tag
# the marketplace serves the plugin from. Without the tag it installs main,
# which holds work no release test has run yet.
release=$(marketplace_release < .claude-plugin/marketplace.json)
ref=v$release
unpinned=$(grep -noE 'npx skills add samfaina/agent-skills[^ `<)]*' "${files[@]}" | grep -v '^docs/adr/' \
  | awk -v want="agent-skills#$ref" 'substr($0, length($0) - length(want) + 1) != want')
if [ -z "$release" ]; then
  echo "FAIL  .claude-plugin/marketplace.json serves the plugin from no release tag" >&2
  status=1
elif [ -n "$unpinned" ]; then
  echo "$unpinned" | sed "s/^/FAIL  not pinned to $ref, the marketplace's tag: /" >&2
  status=1
else
  echo "ok    every npx skills add names the marketplace's tag, $ref"
fi
exit $status

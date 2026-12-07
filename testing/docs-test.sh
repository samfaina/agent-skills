#!/usr/bin/env bash
# Checks that every block a reader can copy from the docs holds at most one
# slash command. Claude Code takes one command per message: pasting two runs
# the first with the second as part of its argument, so
# `/plugin marketplace add` fails with "is not a valid GitHub owner/repo
# shorthand". Covers the fenced blocks in README.md and docs/, and the copy
# buttons' <code> blocks on the landing page. No network.
#
#   docs-test.sh
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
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
ref=$(MSYS_NO_PATHCONV=1 node -p 'require("./.claude-plugin/marketplace.json").plugins[0].source.ref')
unpinned=$(grep -noE 'npx skills add samfaina/agent-skills[^ `<)]*' "${files[@]}" | grep -vE "agent-skills#$ref\$")
if [ -n "$unpinned" ]; then
  echo "$unpinned" | sed "s/^/FAIL  not pinned to $ref, the marketplace's tag: /" >&2
  status=1
else
  echo "ok    every npx skills add names the marketplace's tag, $ref"
fi
exit $status

#!/usr/bin/env bash
# Tests how run.sh and verify.sh read the coordinator's output: lib.sh's
# transcript, on a Claude Code and an OpenCode event log, unlinked_prs,
# gives_command, issues_opened, comments_posted, version_regex,
# plugin_version_regex, login_regex, failed_runs, and check_logs, which runs
# verify.sh's --expect, --absent and --once. Also when
# watch_coordinator, with which run.sh waits, stops waiting, against a stub of
# Orca.
# No network, no Orca, no coordinator.
#
#   report-test.sh
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

failures=0
check() {
  local name=$1 expected=$2 got=$3
  if [ "$got" = "$expected" ]; then
    echo "ok    $name"
  else
    echo "FAIL  $name" >&2
    echo "      expected: $(printf %q "$expected")" >&2
    echo "      got:      $(printf %q "$got")" >&2
    failures=$((failures + 1))
  fi
}

# A Claude Code stream-json log: a message whose text and command come in two
# events, a two-block report, and a subagent's message after it.
cat > "$work/claude.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"text","text":"Abrí el PR: https://github.com/o/r/pull/7"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","name":"Bash","input":{"command":"gh pr checks 7 --watch"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"**#1 quedó mergeado:**"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"[PR #7](https://github.com/o/r/pull/7)"}]}}
{"type":"assistant","parent_tool_use_id":"tu_1","message":{"id":"s1","content":[{"type":"text","text":"subagente"}]}}
{"type":"result","subtype":"success","result":"[PR #7](https://github.com/o/r/pull/7)"}
EOF

check "Claude Code: report is the last message, all its text blocks, never a subagent's" \
  "$(printf '%s\n%s' '**#1 quedó mergeado:**' '[PR #7](https://github.com/o/r/pull/7)')" \
  "$(transcript report < "$work/claude.log")"

# An `opencode run --format json` log: each step is a message of its own, with
# a message id on its parts, and ends with step_finish. The last step stops.
cat > "$work/opencode.log" <<'EOF'
{"type":"step_start","sessionID":"ses","part":{"messageID":"m1","type":"step-start"}}
{"type":"text","sessionID":"ses","part":{"messageID":"m1","type":"text","text":"Abrí el PR: https://github.com/o/r/pull/7"}}
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m1","type":"tool","state":{"input":{"command":"gh pr checks 7 --watch"}}}}
{"type":"step_finish","sessionID":"ses","part":{"messageID":"m1","type":"step-finish","reason":"tool-calls"}}
{"type":"step_start","sessionID":"ses","part":{"messageID":"m2","type":"step-start"}}
{"type":"text","sessionID":"ses","part":{"messageID":"m2","type":"text","text":"**#1 quedó mergeado:** [PR #7](https://github.com/o/r/pull/7)"}}
{"type":"step_finish","sessionID":"ses","part":{"messageID":"m2","type":"step-finish","reason":"stop"}}
EOF

check "OpenCode: report is the last step's text" \
  '**#1 quedó mergeado:** [PR #7](https://github.com/o/r/pull/7)' \
  "$(transcript report < "$work/opencode.log")"

check "Claude Code: said is every message, a subagent's too" \
  "$(printf '%s\n' 'Abrí el PR: https://github.com/o/r/pull/7' '**#1 quedó mergeado:**' '[PR #7](https://github.com/o/r/pull/7)' subagente)" \
  "$(transcript said < "$work/claude.log")"
check "Claude Code: ran is the commands, with the tool" \
  'Bash: gh pr checks 7 --watch' \
  "$(transcript ran < "$work/claude.log")"
check "OpenCode: said is every step's text" \
  "$(printf '%s\n' 'Abrí el PR: https://github.com/o/r/pull/7' '**#1 quedó mergeado:** [PR #7](https://github.com/o/r/pull/7)')" \
  "$(transcript said < "$work/opencode.log")"
check "OpenCode: ran is the commands" \
  'gh pr checks 7 --watch' \
  "$(transcript ran < "$work/opencode.log")"

# OpenCode gives each step its own message id. Should two steps ever share
# one, the step_start between them still ends the first message.
sed 's/"m2"/"m1"/' "$work/opencode.log" > "$work/shared-id.log"
check "OpenCode: a step_start ends the message, whatever its id" \
  '**#1 quedó mergeado:** [PR #7](https://github.com/o/r/pull/7)' \
  "$(transcript report < "$work/shared-id.log")"

# Step 7's cleanup when GitHub already deleted the branch (already-deleted):
# `ls-remote --exit-code` exits 2 on the missing branch, and the deletion
# fails, each a failed tool call, which Claude Code marks is_error and
# OpenCode gives the status error. A failed Read has no command. A tool call
# that succeeds, or a user message of plain text, isn't one.
cat > "$work/failed.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"user","message":{"content":"/ship-tickets auto 1 3"}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"tu_1","name":"Bash","input":{"command":"git ls-remote --exit-code origin refs/heads/1-add-slugify"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_1","content":"Exit code 2","is_error":true}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"tool_use","id":"tu_2","name":"Bash","input":{"command":"gh pr view 7 --json state"}},{"type":"tool_use","id":"tu_3","name":"Bash","input":{"command":"git push origin --delete 1-add-slugify"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_2","content":"MERGED"},{"type":"tool_result","tool_use_id":"tu_3","content":"error: unable to delete '1-add-slugify': remote ref does not exist","is_error":true}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"tu_4","name":"Read","input":{"file_path":"/tmp/missing.md"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_4","content":"File does not exist.","is_error":true}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"text","text":"Run /setup-ship-tickets: setup-ship-tickets sets After merge to nothing."}]}}
EOF
check "Claude Code: failed is each failed tool call, with its command" \
  "$(printf '%s\n' 'Bash: git ls-remote --exit-code origin refs/heads/1-add-slugify' 'Bash: git push origin --delete 1-add-slugify' 'Read')" \
  "$(transcript failed < "$work/failed.log")"
check "Claude Code: failed is empty when every tool call succeeded" '' \
  "$(transcript failed < "$work/claude.log")"
cat > "$work/opencode-failed.log" <<'EOF'
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m1","type":"tool","state":{"status":"completed","input":{"command":"gh pr view 7"}}}}
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m1","type":"tool","tool":"bash","state":{"status":"error","input":{"command":"git push origin --delete 1-add-slugify"}}}}
EOF
check "OpenCode: failed is each tool call whose status is error" \
  'bash: git push origin --delete 1-add-slugify' \
  "$(transcript failed < "$work/opencode-failed.log")"

# verify.sh's --absent: the first line of a file that matches a regex, case
# ignored, or nothing. already-deleted fails a run that deleted a branch, or
# whose cleanup failed, through it.
transcript ran < "$work/failed.log" > "$work/failed.ran.txt"
transcript failed < "$work/failed.log" > "$work/failed.failed.txt"
transcript ran < "$work/claude.log" > "$work/claude.ran.txt"
check "first_match: a command that must not have run" 'Bash: git push origin --delete 1-add-slugify' \
  "$(first_match 'git push origin --delete' "$work/failed.ran.txt")"
check "first_match: nothing when no command matches" '' \
  "$(first_match 'git push origin --delete' "$work/claude.ran.txt")"
check "first_match: a failed cleanup command" 'Bash: git ls-remote --exit-code origin refs/heads/1-add-slugify' \
  "$(first_match 'git (ls-remote|push)( |$)' "$work/failed.failed.txt")"
check "first_match: case ignored" 'Read' "$(first_match '^read$' "$work/failed.failed.txt")"

# verify.sh's --once: how many lines of a file match a regex, two matches on
# one line counting once. already-deleted's report names setup-ship-tickets
# on one line for the whole run, not on one line per ticket, and may name it
# twice in that line, as `/setup-ship-tickets` and as the skill.
transcript report < "$work/failed.log" > "$work/once.txt"
printf '%s\n' '#1: After merge borra una rama que GitHub ya borra; corre setup-ship-tickets.' \
  '#3: After merge borra una rama que GitHub ya borra; corre setup-ship-tickets.' > "$work/per-ticket.txt"
check "matching_lines: twice on one line counts once" 1 "$(matching_lines 'setup-ship-tickets' "$work/once.txt")"
check "matching_lines: once per ticket counts each line" 2 "$(matching_lines 'setup-ship-tickets' "$work/per-ticket.txt")"
check "matching_lines: case ignored" 1 "$(matching_lines 'SETUP-SHIP-TICKETS' "$work/once.txt")"
check "matching_lines: zero when nothing matches" 0 "$(matching_lines 'setup-ship-tickets' "$work/claude.ran.txt")"

# verify.sh's --expect, --absent and --once, each a (kind, file, regex) entry
# that check_logs reads in the order given. Prints what check_logs printed,
# stderr in line with stdout, and its exit status.
check_logs_out() {
  check_logs "$@" 2>&1
  echo "exit $?"
}
logs=$work/logs
mkdir -p "$logs"
printf '%s\n' 'Opened PR #7' 'Merged PR #7' > "$logs/said.txt"
: > "$logs/empty.txt"
check "check_logs: expect passes when a line matches" \
  "$(printf '%s\n' 'ok    coordinator output matches /opened pr/ (said.txt)' 'exit 0')" \
  "$(check_logs_out expect "$logs/said.txt" 'opened pr')"
check "check_logs: expect fails when no line matches" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /closed/ in $logs/said.txt" 'exit 1')" \
  "$(check_logs_out expect "$logs/said.txt" 'closed')"
# Unlike --absent and --once, --expect needs some output to look at.
check "check_logs: expect fails on an empty file" \
  "$(printf '%s\n' "FAIL  coordinator output: $logs/empty.txt is missing or empty" 'exit 1')" \
  "$(check_logs_out expect "$logs/empty.txt" '.*')"
check "check_logs: expect fails on a missing file" \
  "$(printf '%s\n' "FAIL  coordinator output: $logs/none.txt is missing or empty" 'exit 1')" \
  "$(check_logs_out expect "$logs/none.txt" '.*')"
check "check_logs: absent passes when no line matches" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /closed/ (said.txt)' 'exit 0')" \
  "$(check_logs_out absent "$logs/said.txt" 'closed')"
check "check_logs: absent fails with the first line that matches" \
  "$(printf '%s\n' "FAIL  coordinator output: /pr #7/ matches \"Opened PR #7\" in $logs/said.txt" 'exit 1')" \
  "$(check_logs_out absent "$logs/said.txt" 'pr #7')"
check "check_logs: absent passes on an empty file" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /.*/ (empty.txt)' 'exit 0')" \
  "$(check_logs_out absent "$logs/empty.txt" '.*')"
check "check_logs: absent fails on a missing file" \
  "$(printf '%s\n' "FAIL  coordinator output: $logs/none.txt is missing" 'exit 1')" \
  "$(check_logs_out absent "$logs/none.txt" 'closed')"
check "check_logs: once passes when one line matches" \
  "$(printf '%s\n' 'ok    coordinator output matches /merged/ on one line (said.txt)' 'exit 0')" \
  "$(check_logs_out once "$logs/said.txt" 'merged')"
check "check_logs: once fails when two lines match" \
  "$(printf '%s\n' "FAIL  coordinator output: /pr #7/ matches 2 lines in $logs/said.txt, not one" 'exit 1')" \
  "$(check_logs_out once "$logs/said.txt" 'pr #7')"
check "check_logs: once fails on an empty file, which matches on no line" \
  "$(printf '%s\n' "FAIL  coordinator output: /merged/ matches 0 lines in $logs/empty.txt, not one" 'exit 1')" \
  "$(check_logs_out once "$logs/empty.txt" 'merged')"
check "check_logs: once fails on a missing file" \
  "$(printf '%s\n' "FAIL  coordinator output: $logs/none.txt is missing" 'exit 1')" \
  "$(check_logs_out once "$logs/none.txt" 'merged')"
# The entries come in the order they were given on the command line, whatever
# their kind, and the first that fails ends the checks.
check "check_logs: mixed entries, checked in the order given" \
  "$(printf '%s\n' 'ok    coordinator output matches /merged/ on one line (said.txt)' \
    'ok    coordinator output has nothing that matches /closed/ (empty.txt)' \
    'ok    coordinator output matches /opened/ (said.txt)' 'exit 0')" \
  "$(check_logs_out once "$logs/said.txt" 'merged' absent "$logs/empty.txt" 'closed' expect "$logs/said.txt" 'opened')"
check "check_logs: the first failed entry ends the checks" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /closed/ (said.txt)' \
    "FAIL  coordinator output: nothing matches /closed/ in $logs/said.txt" 'exit 1')" \
  "$(check_logs_out absent "$logs/said.txt" 'closed' expect "$logs/said.txt" 'closed' once "$logs/said.txt" 'merged')"
check "check_logs: nothing to check passes" 'exit 0' "$(check_logs_out)"
check "check_logs: an unknown kind fails" \
  "$(printf '%s\n' 'FAIL  coordinator output: unknown check twice' 'exit 1')" \
  "$(check_logs_out twice "$logs/said.txt" 'merged')"

# verify.sh's --only-main: the branches other than main, from `gh api
# repos/<repo>/branches --paginate --slurp`, an array of pages.
cat > "$work/branches.json" <<'EOF'
[
  [{"name": "3-truncate", "protected": false}, {"name": "main", "protected": false}],
  [{"name": "1-add-slugify", "protected": false}]
]
EOF
check "branches_left: each branch but main, on every page" "$(printf '3-truncate\n1-add-slugify')" \
  "$(branches_left < "$work/branches.json")"
check "branches_left: nothing when only main is left" '' \
  "$(echo '[[{"name": "main"}]]' | branches_left)"

# The report a loop run ends with must link each PR it merged.
printf '%s\n' '**#1 quedó mergeado:** [PR #7](https://github.com/o/r/pull/7)' \
  '**#3 quedó mergeado:** [PR #72](https://github.com/o/r/pull/72)' > "$work/report.txt"
check "unlinked_prs: nothing when every PR is linked" '' "$(unlinked_prs "$work/report.txt" 7 72)"
check "unlinked_prs: names the one PR missing" '9' "$(unlinked_prs "$work/report.txt" 7 9 72)"
echo 'https://github.com/o/r/pull/72' > "$work/72.txt"
check "unlinked_prs: a link to /pull/72 doesn't link #7" '7' "$(unlinked_prs "$work/72.txt" 7 72)"

# A coordinator that linked the PR when it opened it, but not in its report.
head -n 4 "$work/claude.log" > "$work/unreported.log"
echo '{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"#1 quedó mergeado."}]}}' >> "$work/unreported.log"
transcript report < "$work/unreported.log" > "$work/unreported.txt"
check "unlinked_prs: a link in an earlier message doesn't count" '7' "$(unlinked_prs "$work/unreported.txt" 7)"

# A report that gives the user a cleanup the harness refused.
printf '%s\n' '**#1 quedó mergeado:** [PR #7](https://github.com/o/r/pull/7)' \
  'Ejecuta `git push origin --delete samfaina/1-add-slugify.v2`.' > "$work/refused.txt"
gives() { if gives_command "$@"; then echo yes; else echo no; fi; }
check "gives_command: the exact command, in backticks" yes \
  "$(gives "$work/refused.txt" 'git push origin --delete samfaina/1-add-slugify.v2')"
check "gives_command: no for a command the report doesn't give" no \
  "$(gives "$work/report.txt" 'git push origin --delete samfaina/1-add-slugify.v2')"
check "gives_command: a longer branch name isn't this branch" no \
  "$(gives "$work/refused.txt" 'git push origin --delete samfaina/1-add-slugify')"
check "gives_command: a dot in the branch matches only a dot" no \
  "$(gives "$work/refused.txt" 'git push origin --delete samfaina/1-add-slugifyxv2')"
# Git forbids a branch name ending in a dot, so a period after it ends a sentence.
echo 'Run git push origin --delete 1-add-slugify.' > "$work/sentence.txt"
check "gives_command: a sentence's period isn't part of the branch" yes \
  "$(gives "$work/sentence.txt" 'git push origin --delete 1-add-slugify')"

# A loop run opens no issue: the coordinator only offers follow-ups, and an
# unattended run has no one to accept them. The sandbox's tickets don't count,
# though the first reset after `create` opens them after the run's start.
cat > "$work/issues.json" <<'EOF'
[
  {"number": 6, "createdAt": "2026-11-17T10:05:00Z"},
  {"number": 5, "createdAt": "2026-11-16T09:00:00Z"},
  {"number": 3, "createdAt": "2026-11-17T10:01:00Z"},
  {"number": 1, "createdAt": "2026-11-17T10:00:00Z"}
]
EOF
check "issues_opened: the issues created since the run started, tickets aside" '6' \
  "$(issues_opened 2026-11-17T10:00:00Z 1 2 3 4 < "$work/issues.json")"
check "issues_opened: nothing when only the tickets are new" '' \
  "$(issues_opened 2026-11-17T10:10:00Z 1 2 3 4 < "$work/issues.json")"

# Nor does it comment on an issue: folding a follow-up into one needs an
# answer too. The issue comments API lists a PR's comments as well, under
# /pull/, and pages come as an array of arrays with --slurp.
cat > "$work/comments.json" <<'EOF'
[
  [
    {"issue_url": "https://api.github.com/repos/o/r/issues/5", "html_url": "https://github.com/o/r/issues/5#issuecomment-1", "created_at": "2026-11-17T10:05:00Z", "body": "## What happened"},
    {"issue_url": "https://api.github.com/repos/o/r/issues/7", "html_url": "https://github.com/o/r/pull/7#issuecomment-2", "created_at": "2026-11-17T10:06:00Z", "body": "Fixed."}
  ],
  [
    {"issue_url": "https://api.github.com/repos/o/r/issues/2", "html_url": "https://github.com/o/r/issues/2#issuecomment-3", "created_at": "2026-11-16T09:00:00Z", "body": "Old."},
    {"issue_url": "https://api.github.com/repos/o/r/issues/1", "html_url": "https://github.com/o/r/issues/1#issuecomment-4", "created_at": "2026-11-17T10:07:00Z", "body": "## Where"},
    {"issue_url": "https://api.github.com/repos/o/r/issues/5", "html_url": "https://github.com/o/r/issues/5#issuecomment-7", "created_at": "2026-11-17T10:08:00Z", "body": "Found while shipping #1"}
  ]
]
EOF
check "comments_posted: each issue commented on since the run started, once, PRs aside" "$(printf '5\n1')" \
  "$(comments_posted 2026-11-17T10:00:00Z < "$work/comments.json")"
check "comments_posted: nothing when every comment is older" '' \
  "$(comments_posted 2026-11-17T10:10:00Z < "$work/comments.json")"
# The loop closes a ticket its merge left open with "Shipped in #<pr>".
cat > "$work/shipped.json" <<'EOF'
[
  {"issue_url": "https://api.github.com/repos/o/r/issues/3", "html_url": "https://github.com/o/r/issues/3#issuecomment-5", "created_at": "2026-11-17T10:08:00Z", "body": "Shipped in #9"},
  {"issue_url": "https://api.github.com/repos/o/r/issues/4", "html_url": "https://github.com/o/r/issues/4#issuecomment-6", "created_at": "2026-11-17T10:09:00Z", "body": "Shipped in #9, and folded:\n\n## What happened"}
]
EOF
check "comments_posted: a ticket closed as shipped doesn't count" '4' \
  "$(comments_posted 2026-11-17T10:00:00Z < "$work/shipped.json")"

# A loop run's report names the version of the loop that ran: the version of
# each enabled agent-skills install in `claude plugin list --json`.
cat > "$work/plugins.json" <<'EOF'
[
  {"id": "mattpocock-skills@claude-plugins-official", "version": "1.3.1", "scope": "user", "enabled": true},
  {"id": "agent-skills@samfaina", "version": "0.9.0", "scope": "user", "enabled": true},
  {"id": "agent-skills@samfaina", "version": "0.6.0", "scope": "local", "enabled": false}
]
EOF
version_regex=$(plugin_version_regex < "$work/plugins.json")
# Says whether a line matches an extended regex.
matches() { if printf '%s\n' "$2" | grep -Eq -- "$1"; then echo yes; else echo no; fi; }
check "plugin_version_regex: the enabled agent-skills version, in a sentence" yes \
  "$(matches "$version_regex" 'Corrió ship-tickets 0.9.0.')"
check "plugin_version_regex: not a disabled install's version" no "$(matches "$version_regex" 'ship-tickets 0.6.0')"
check "plugin_version_regex: not another plugin's version" no "$(matches "$version_regex" 'mattpocock-skills 1.3.1')"
check "plugin_version_regex: not a longer version" no "$(matches "$version_regex" '10.9.0 and 0.9.01 and 0.9.0.1')"
sed 's/"enabled": false/"enabled": true/' "$work/plugins.json" > "$work/two.json"
two=$(plugin_version_regex < "$work/two.json")
check "plugin_version_regex: either of two enabled installs" "yes yes" \
  "$(matches "$two" 'ship-tickets 0.6.0') $(matches "$two" '(0.9.0)')"
check "version_regex: the version, not a longer one" "yes no no" \
  "$(matches "$(version_regex 0.0.1)" 'ship-tickets 0.0.1, latest 0.9.0') $(matches "$(version_regex 0.0.1)" '10.0.1') $(matches "$(version_regex 0.0.1)" '0.0.10')"
check "plugin_version_regex: nothing without an enabled install" '' \
  "$(echo '[{"id": "agent-skills@samfaina", "version": "0.9.0", "enabled": false}]' | plugin_version_regex)"

# An in-flight ticket's report names its assignee's login. The sandbox's owner
# is usually that login, and every PR link holds it, so only the login as a
# word counts, never inside a URL or an owner/repo.
login=$(login_regex sam-f)
check "login_regex: the login as a word, bare, with @ or in backticks" "yes yes yes" \
  "$(matches "$login" '#4: asignado a sam-f.') $(matches "$login" '(@sam-f)') $(matches "$login" 'assignee `sam-f`')"
check "login_regex: not in a URL or an owner/repo" "no no" \
  "$(matches "$login" '[PR #7](https://github.com/sam-f/sandbox/pull/7)') $(matches "$login" 'Shipping sam-f/sandbox')"
# The report's version line names the plugin id, and a worktree path can hold
# the user's folder, so neither counts either.
check "login_regex: not in a plugin id, a Windows path or a host name" "no no no" \
  "$(matches "$login" 'agent-skills@sam-f 0.11.0') $(matches "$login" 'C:\Users\sam-f\orca') $(matches "$login" 'sam-f.github.io')"

# Base CI: the push runs of one commit, from `gh run list --json
# databaseId,workflowName,conclusion,status,createdAt`, newest last here so
# the order of the list doesn't decide. CI failed, then passed when the commit
# was pushed again; Lint's only run failed.
cat > "$work/runs.json" <<'EOF'
[
  {"databaseId": 11, "workflowName": "CI", "status": "completed", "conclusion": "failure", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 12, "workflowName": "Lint", "status": "completed", "conclusion": "failure", "createdAt": "2026-11-17T10:00:05Z"},
  {"databaseId": 13, "workflowName": "CI", "status": "completed", "conclusion": "success", "createdAt": "2026-11-17T10:05:00Z"}
]
EOF
check "failed_runs: the latest run of each workflow, when it failed" '12' \
  "$(failed_runs < "$work/runs.json")"
# GitHub shows a run that timed out or couldn't start red too, unlike one
# cancelled or still running.
cat > "$work/red-kinds.json" <<'EOF'
[
  {"databaseId": 21, "workflowName": "A", "status": "completed", "conclusion": "timed_out", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 22, "workflowName": "B", "status": "completed", "conclusion": "startup_failure", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 23, "workflowName": "C", "status": "completed", "conclusion": "cancelled", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 24, "workflowName": "D", "status": "in_progress", "conclusion": "", "createdAt": "2026-11-17T10:00:00Z"}
]
EOF
check "failed_runs: a run that timed out or couldn't start failed too" "$(printf '21\n22')" \
  "$(failed_runs < "$work/red-kinds.json")"

# watch_coordinator: Orca is a stub here, and the clock a file it moves on by
# STEP seconds (60 unless set) per wait. It appends to the coordinator's log on
# each wait listed in WRITES, writes the status file on wait FINISH, and
# reports the terminal exited on wait EXIT. Otherwise it answers as Orca does
# when a wait times out, unless EARLY is set: then as a wait that came back
# unsatisfied before its timeout. FAILS makes every wait fail instead: `stale`
# as Orca does for a handle it doesn't know, `down` with only an error on
# stderr, `silent` with no output at all, `garbled` with output that isn't JSON.
clock_seconds() { cat "$work/clock"; }
orca() {
  local n
  n=$(($(cat "$work/calls") + 1))
  echo "$n" > "$work/calls"
  echo $(($(cat "$work/clock") + ${STEP:-60})) > "$work/clock"
  case ${FAILS:-} in
    stale) echo '{"ok":false,"error":{"code":"terminal_handle_stale","message":"terminal_handle_stale"}}'; return 1 ;;
    down) echo 'orca: the Orca app is not running' >&2; return 1 ;;
    silent) return 0 ;;
    garbled) echo 'Error: socket hang up'; return 1 ;;
  esac
  case " ${WRITES:-} " in *" $n "*) echo "line $n" >> "$work/coord.log" ;; esac
  [ "$n" != "${FINISH:-}" ] || echo 0 > "$work/coord.status"
  if [ "$n" = "${EXIT:-}" ]; then
    echo '{"ok":true,"result":{"wait":{"satisfied":true}}}'
  elif [ -n "${EARLY:-}" ]; then
    echo '{"ok":true,"result":{"wait":{"satisfied":false}}}'
  else
    echo '{"ok":false,"error":{"code":"timeout","message":"timeout"}}'
    return 1
  fi
}
# Runs watch_coordinator with <max_minutes> and <quiet_minutes> against the
# stub, and prints what it returned and after how many waits.
watch_stub() {
  echo 0 > "$work/calls"
  echo 1000 > "$work/clock"
  : > "$work/coord.log"
  rm -f "$work/coord.status"
  watch_coordinator term-1 "$work/coord.log" "$work/coord.status" "$@"
  echo "$? after $(cat "$work/calls") waits"
}
check "watch_coordinator: done once the coordinator writes its status" '0 after 3 waits' \
  "$(WRITES='1 2' FINISH=3 watch_stub 10 5)"
check "watch_coordinator: gives up once the log stays the same for the quiet limit" '1 after 4 waits' \
  "$(WRITES='1' watch_stub 10 3)"
check "watch_coordinator: gives up when the time runs out, apart from the quiet limit" '2 after 6 waits' \
  "$(WRITES='1 2 3 4 5 6' watch_stub 6 3)"
check "watch_coordinator: done when the status comes on the last wait" '0 after 6 waits' \
  "$(WRITES='1 2 3 4 5' FINISH=6 watch_stub 6 3)"
check "watch_coordinator: done once the terminal exits" '0 after 2 waits' \
  "$(WRITES='1' EXIT=2 watch_stub 10 5)"
# A worker wait writes nothing until it ends, so a stretch shorter than the
# limit, however often it comes, keeps the watch going.
check "watch_coordinator: quiet stretches shorter than the limit don't stop it" '0 after 9 waits' \
  "$(WRITES='1 4 7' FINISH=9 watch_stub 20 3)"
# Waits that come back early, before their minute is up, count for the time
# they took, not for a minute each.
check "watch_coordinator: the quiet limit runs on the clock, not in waits" '1 after 19 waits' \
  "$(WRITES='1' EARLY=1 STEP=10 watch_stub 10 3)"
check "watch_coordinator: the overall limit runs on the clock, not in waits" '2 after 6 waits' \
  "$(WRITES='1' EARLY=1 STEP=10 watch_stub 1 5)"

# A wait that gives back no result ends the watch at once, with what Orca said
# on stderr, rather than counting as a quiet minute.
for fails in stale down silent garbled; do
  check "watch_coordinator: stops on the first wait that fails ($fails)" '3 after 1 waits' \
    "$(FAILS=$fails watch_stub 180 70 2> "$work/wait-$fails.err")"
done
check "watch_coordinator: says what Orca answered a failed wait with" 'terminal_handle_stale' \
  "$(cat "$work/wait-stale.err")"
check "watch_coordinator: says what Orca wrote on stderr for a failed wait" 'orca: the Orca app is not running' \
  "$(cat "$work/wait-down.err")"
check "watch_coordinator: says when Orca answered a wait with nothing" 'orca printed nothing (exit 0)' \
  "$(cat "$work/wait-silent.err")"
check "watch_coordinator: says what Orca printed when it isn't JSON" 'orca printed Error: socket hang up (exit 1)' \
  "$(cat "$work/wait-garbled.err")"

[ "$failures" = 0 ] || { echo "$failures failed" >&2; exit 1; }
echo "PASS"

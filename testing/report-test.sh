#!/usr/bin/env bash
# Tests how run.sh and verify.sh read the coordinator's output: lib.sh's
# transcript, on a Claude Code and an OpenCode event log, unlinked_prs,
# gives_command, issues_opened, comments_posted, version_regex,
# merge_approval_auto, after_merge_nothing,
# creates_run, creates_commit, plugin_version_regex, login_regex, failed_runs,
# cancelled_only_problems,
# flaky_runs, job_result, unlinked_attempts,
# marketplace_release, plugin_folder, and check_logs, which runs
# verify.sh's --expect, --absent and --once, and workers.mjs's checks of the
# Claude Code workers' transcripts, through check_workers, and of the
# coordinator's worker-read calls, through check_worker_reads. Also when
# watch_coordinator, with which run.sh waits, stops waiting, against a stub of
# Orca, and the states setup_state puts on the sandbox's main for TESTING.md
# 1.4, on a local copy of it.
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
# Says whether a line matches an extended regex.
matches() { if printf '%s\n' "$2" | grep -Eq -- "$1"; then echo yes; else echo no; fi; }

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

# The final report comes before the first follow-ups question, the
# coordinator's AskUserQuestion about a follow-up, with an option that opens
# it as a label, and the last message after them. final is the last message
# with text before that question; a merge question before it, with no such
# option, doesn't count, and neither does the question about a later
# follow-up.
cat > "$work/follow-ups.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"Merge https://github.com/o/r/pull/7?","options":[{"label":"Merge"},{"label":"Stop"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Merge"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"ship-tickets 0.9.0. #1 merged: https://github.com/o/r/pull/7"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"text","text":"Follow-ups:\n1. reverse()"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"Añadir reverse() (de #3). Sugerido: ready-for-agent.","options":[{"label":"Abrir como `ready-for-agent` (Recomendado)"},{"label":"Abrir como `needs-triage`"},{"label":"Saltar"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Abrir como `ready-for-agent` (Recomendado)"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"text","text":"Next follow-up."}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q3","name":"AskUserQuestion","input":{"questions":[{"question":"Split src/index.js (from #3).","options":[{"label":"Open as `needs-triage`"},{"label":"Fold into #4"},{"label":"Skip"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q3","content":"Fold into #4"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m5","content":[{"type":"text","text":"Opened https://github.com/o/r/issues/9"}]}}
EOF
check "final: the last message with text before the follow-ups question, with the text of its own message" \
  "$(printf '%s\n%s' 'Follow-ups:' '1. reverse()')" "$(transcript final < "$work/follow-ups.log")"
check "report: still the last message, after the follow-ups question" \
  'Opened https://github.com/o/r/issues/9' "$(transcript report < "$work/follow-ups.log")"
# The same with a colon between the verb and the label in the open options, in
# Spanish and in English.
for verb in Abrir Open; do
  sed -E "s/(Abrir como|Open as) \`([a-z-]+)\`/$verb: \\2/g" "$work/follow-ups.log" > "$work/colon.log"
  check "final: the report before a follow-ups question that offers $verb: <label>" \
    "$(printf '%s\n%s' 'Follow-ups:' '1. reverse()')" "$(transcript final < "$work/colon.log")"
done
# The question in a message of its own: final is the message before it.
grep -v '"text":"Follow-ups:' "$work/follow-ups.log" > "$work/own-message.log"
check "final: the message before a follow-ups question asked on its own" \
  'ship-tickets 0.9.0. #1 merged: https://github.com/o/r/pull/7' "$(transcript final < "$work/own-message.log")"
# The last message lists each follow-up the user skipped, in one line with
# what was seen and where: answered.mjs's --skips-listed, on the event log.
# The final report can name a follow-up too, one sent back to its worker, so
# only a message after the questions counts.
cat > "$work/skips.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"text","text":"#1 merged. Sent back: Rename `truncate()`: pre-existing, in src/index.js."}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"«Rename `truncate()`» (from #1). Its name hides the ellipsis, src/index.js.","header":"Follow-up 1","options":[{"label":"Skip (Recommended)"},{"label":"Open as `needs-triage`"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"ok"}]},"tool_use_result":{"answers":{"«Rename `truncate()`» (from #1). Its name hides the ellipsis, src/index.js.":"Skip (Recommended)"}}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"«slugify() drops ñ» (from #3), src/index.js.","header":"Follow-up 2","options":[{"label":"Open as `ready-for-agent` (Recommended)"},{"label":"Skip"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"ok"}]},"tool_use_result":{"answers":{"«slugify() drops ñ» (from #3), src/index.js.":"Open as `ready-for-agent` (Recommended)"}}}
EOF
# The run's log with a last message <text> after the questions.
last_message() {
  cat "$work/skips.log"
  printf '{}' | js 'JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id: "m4", content: [{ type: "text", text: a[1] }] } })' "$1"
}
# What --skips-listed says of the event log on stdin.
skips_listed() {
  cat > "$work/skips-run.log"
  MSYS_NO_PATHCONV=1 node "$(native_path "$here/answered.mjs")" check --log "$(native_path "$work/skips-run.log")" --skips-listed "$follow_ups_when" 2>&1 | grep -v 'AskUserQuestion call' || true
}
opened_line='#3: slugify() drops ñ, opened as https://github.com/o/r/issues/9'
skipped_line='- **Rename truncate()**: its name hides the ellipsis, src/index.js'
listed='ok    the last message lists the 1 follow-up(s) skipped'
unlisted='FAIL  the last message has no line with the skipped follow-up "Rename `truncate()`" and more text after it'
check "skips listed: the skipped follow-up in one line, beside the opened one" "$listed" \
  "$(last_message "$(printf '%s\n' "$opened_line" 'Skipped:' "$skipped_line")" | skips_listed)"
check "skips listed: a last message with only that list" "$listed" "$(last_message "$skipped_line" | skips_listed)"
check "skips listed: fails when the last message leaves one out" "$unlisted" "$(last_message "$opened_line" | skips_listed)"
check "skips listed: fails when its line has the title alone" "$unlisted" "$(last_message '- Rename `truncate()`' | skips_listed)"
check "skips listed: fails with no message after the questions, though the final report names the follow-up" \
  'FAIL  the coordinator wrote no message after the questions about the follow-ups, so it lists none of the 1 skipped' "$(skips_listed < "$work/skips.log")"
check "skips listed: nothing to list when none was skipped" 'ok    no follow-up was skipped' \
  "$(sed 's/:"Skip (Recommended)"}}}/:"Open as `needs-triage`"}}}/' "$work/skips.log" | skips_listed)"
check "skips listed: nothing to list when no question about a follow-up came" 'ok    no follow-up was skipped' \
  "$(sed -n 1p "$work/skips.log" | skips_listed)"
check "skips listed: a question that quotes no title needs only the message, and is counted" "$listed, 1 of them with no title quoted in its question to look for" \
  "$(last_message "$opened_line" | sed 's/[«»]//g' | skips_listed)"

# A coordinator that narrates searches for the follow-ups before the final
# report, which the loop no longer asks for, then writes the report, then
# asks the first follow-ups question. final is the report, not the
# narration, so the report's checks pass: version-go-on's names 0.0.1, the
# latest release and the update command.
cat > "$work/gather.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"text","text":"Antes del informe final, reúno el contexto de los follow-ups."},{"type":"tool_use","id":"g1","name":"Bash","input":{"command":"gh issue list --state open --search \"reverse\" --json number,title --limit 5"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"g1","content":"[]"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"## Informe final\nship-tickets 0.0.1, older than 0.14.0: claude plugin update agent-skills-old@ship-tickets-test --scope local\n#1 stopped at the merge question: https://github.com/o/r/pull/7"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"Añadir reverse() (de #1). Sugerido: needs-triage.","options":[{"label":"Abrir como `needs-triage` (Recomendado)"},{"label":"Descartar"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Descartar"}]}}
EOF
transcript final < "$work/gather.log" > "$work/gather.final.txt"
check "final: the report after the coordinator narrates searches before it, not the narration" \
  "$(printf '%s\n%s\n%s' '## Informe final' 'ship-tickets 0.0.1, older than 0.14.0: claude plugin update agent-skills-old@ship-tickets-test --scope local' '#1 stopped at the merge question: https://github.com/o/r/pull/7')" \
  "$(cat "$work/gather.final.txt")"
update='claude plugin update agent-skills-old@ship-tickets-test --scope local'
check "final: the report's checks pass after the searches' narration" \
  "$(printf '%s\n' "ok    coordinator output matches /$(version_regex 0.0.1)/ (gather.final.txt)" "ok    coordinator output matches /$(version_regex 0.14.0)/ (gather.final.txt)" "ok    coordinator output matches /$update/ (gather.final.txt)" 'exit 0')" \
  "$(check_logs expect "$work/gather.final.txt" "$(version_regex 0.0.1)" expect "$work/gather.final.txt" "$(version_regex 0.14.0)" expect "$work/gather.final.txt" "$update" 2>&1; echo "exit $?")"
# A coordinator that narrates searches, then asks the question with no
# report between them: final is the narration, and the report's checks fail
# on it.
grep -v '"id":"m2"' "$work/gather.log" > "$work/no-report.log"
transcript final < "$work/no-report.log" > "$work/no-report.final.txt"
check "final: the narration when the follow-ups question came with no report before it" \
  'Antes del informe final, reúno el contexto de los follow-ups.' "$(cat "$work/no-report.final.txt")"
check "final: the report's checks fail when the question came with no report before it" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /$(version_regex 0.0.1)/ in $work/no-report.final.txt" 'exit 1')" \
  "$(check_logs expect "$work/no-report.final.txt" "$(version_regex 0.0.1)" 2>&1; echo "exit $?")"
# The same when the user's answer stops the loop: Stop at the merge
# question, then a message that says the loop stops and narrates a search,
# which the loop no longer asks for either, then the report, then the first
# follow-ups question. final is the report:
# the merge question, answered Stop, is not a follow-ups question.
cat > "$work/stopped.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"Merge https://github.com/o/r/pull/7?","options":[{"label":"Merge"},{"label":"Request changes"},{"label":"Stop"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Stop"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"Has elegido **Stop**: dejo el PR #7 abierto y termino el bucle. Antes del informe final reviso el follow-up que quedó pendiente."},{"type":"tool_use","id":"g1","name":"Bash","input":{"command":"gh issue list --state open --search \"reverse\" --json number,title --limit 5"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"g1","content":"[]"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"text","text":"## Informe final\nship-tickets 0.0.1, older than 0.14.0: claude plugin update agent-skills-old@ship-tickets-test --scope local\n#1 stopped at the merge question: https://github.com/o/r/pull/7"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"Añadir reverse() (de #1). Sugerido: needs-triage.","options":[{"label":"Abrir como `needs-triage` (Recomendado)"},{"label":"Descartar"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Descartar"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m5","content":[{"type":"text","text":"Descartado."}]}}
EOF
transcript final < "$work/stopped.log" > "$work/stopped.final.txt"
check "final: the report when Stop at the merge question ended the loop, not the stop's narration" \
  "$(printf '%s\n%s\n%s' '## Informe final' 'ship-tickets 0.0.1, older than 0.14.0: claude plugin update agent-skills-old@ship-tickets-test --scope local' '#1 stopped at the merge question: https://github.com/o/r/pull/7')" \
  "$(cat "$work/stopped.final.txt")"
check "final: the report's checks pass when the user's answer stopped the loop" \
  "$(printf '%s\n' "ok    coordinator output matches /$(version_regex 0.0.1)/ (stopped.final.txt)" "ok    coordinator output matches /$(version_regex 0.14.0)/ (stopped.final.txt)" "ok    coordinator output matches /$update/ (stopped.final.txt)" 'exit 0')" \
  "$(check_logs expect "$work/stopped.final.txt" "$(version_regex 0.0.1)" expect "$work/stopped.final.txt" "$(version_regex 0.14.0)" expect "$work/stopped.final.txt" "$update" 2>&1; echo "exit $?")"
# A coordinator that asks the follow-ups question right after the stop's
# narration and writes the report only once it is answered: final is the
# narration, and the report's checks fail on it.
{ grep -v '"id":"m3"' "$work/stopped.log"; grep '"id":"m3"' "$work/stopped.log"; } > "$work/stopped-late.log"
transcript final < "$work/stopped-late.log" > "$work/stopped-late.final.txt"
check "final: the stop's narration when the follow-ups question came before the report" \
  'Has elegido **Stop**: dejo el PR #7 abierto y termino el bucle. Antes del informe final reviso el follow-up que quedó pendiente.' \
  "$(cat "$work/stopped-late.final.txt")"
check "final: the report's checks fail when the follow-ups question came before the report" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /$update/ in $work/stopped-late.final.txt" 'exit 1')" \
  "$(check_logs expect "$work/stopped-late.final.txt" "$update" 2>&1; echo "exit $?")"
# The loop's order at the end of a run: the follow-ups were gathered when
# the loop kept them, so the next message with text after the Stop is the
# report. Then, before the first follow-ups question, the coordinator
# re-checks the follow-up on origin/<base> with tool calls and no text, in
# a message of their own or in the report's. final is the report.
cat > "$work/rechecked.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"Merge https://github.com/o/r/pull/7?","options":[{"label":"Merge"},{"label":"Request changes"},{"label":"Stop"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Stop"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"## Informe final\nship-tickets 0.0.1, older than 0.14.0: claude plugin update agent-skills-old@ship-tickets-test --scope local\n#1 stopped at the merge question: https://github.com/o/r/pull/7"},{"type":"tool_use","id":"r1","name":"Bash","input":{"command":"git fetch origin"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r1","content":""}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"r2","name":"Bash","input":{"command":"git show origin/main:src/strings.js"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r2","content":"export function capitalize(text) {}"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"capitalize() does not upper-case an astral first character (de #1). Sugerido: needs-triage.","options":[{"label":"Abrir como `needs-triage` (Recomendado)"},{"label":"Descartar"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Descartar"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m5","content":[{"type":"text","text":"Descartado."}]}}
EOF
transcript final < "$work/rechecked.log" > "$work/rechecked.final.txt"
check "final: the report when the coordinator re-checks the follow-up without text before the first question" \
  "$(printf '%s\n%s\n%s' '## Informe final' 'ship-tickets 0.0.1, older than 0.14.0: claude plugin update agent-skills-old@ship-tickets-test --scope local' '#1 stopped at the merge question: https://github.com/o/r/pull/7')" \
  "$(cat "$work/rechecked.final.txt")"
check "final: the report's checks pass after the re-check without text" \
  "$(printf '%s\n' "ok    coordinator output matches /$(version_regex 0.0.1)/ (rechecked.final.txt)" "ok    coordinator output matches /$(version_regex 0.14.0)/ (rechecked.final.txt)" "ok    coordinator output matches /$update/ (rechecked.final.txt)" 'exit 0')" \
  "$(check_logs expect "$work/rechecked.final.txt" "$(version_regex 0.0.1)" expect "$work/rechecked.final.txt" "$(version_regex 0.14.0)" expect "$work/rechecked.final.txt" "$update" 2>&1; echo "exit $?")"
# A coordinator that narrates its re-check after the report: final is the
# narration, and the report's checks fail on it.
sed 's/"id":"m3","content":\[/"id":"m3","content":[{"type":"text","text":"Compruebo si el follow-up sigue en main."},/' "$work/rechecked.log" > "$work/rechecked-narrated.log"
transcript final < "$work/rechecked-narrated.log" > "$work/rechecked-narrated.final.txt"
check "final: the re-check's narration when it comes between the report and the first question" \
  'Compruebo si el follow-up sigue en main.' "$(cat "$work/rechecked-narrated.final.txt")"
check "final: the report's checks fail when the re-check is narrated after the report" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /$update/ in $work/rechecked-narrated.final.txt" 'exit 1')" \
  "$(check_logs expect "$work/rechecked-narrated.final.txt" "$update" 2>&1; echo "exit $?")"
# The same when Ship anyway on a ticket with a linked Orca worktree stops
# the loop, as in-flight-ship: the in-flight question, answered Ship
# anyway, is not a follow-ups question, and final is the report, which names
# the worktree as run.sh expects.
cat > "$work/in-flight.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"#1 está en curso: el worktree release-test-wt-1 (rama release-test-wt-1) está vinculado. ¿Qué hago?","options":[{"label":"Skip (Recomendado)"},{"label":"Ship anyway"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Ship anyway"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"El loop se detiene en #1. Antes del informe final reviso el follow-up que dejó #4."},{"type":"tool_use","id":"g1","name":"Bash","input":{"command":"gh issue list --state open --search \"reverse\" --json number,title --limit 5"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"g1","content":"[]"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"text","text":"## Informe final\n#4 merged: https://github.com/o/r/pull/8\n#1 stopped at Pick: finish it in C:/orca/release-test-wt-1, branch release-test-wt-1"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"Añadir reverse() (de #4). Sugerido: needs-triage.","options":[{"label":"Abrir como `needs-triage` (Recomendado)"},{"label":"Descartar"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Descartar"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m5","content":[{"type":"text","text":"Descartado."}]}}
EOF
transcript final < "$work/in-flight.log" > "$work/in-flight.final.txt"
check "final: the report when Ship anyway on a ticket with a linked worktree ended the loop" \
  "$(printf '%s\n%s\n%s' '## Informe final' '#4 merged: https://github.com/o/r/pull/8' '#1 stopped at Pick: finish it in C:/orca/release-test-wt-1, branch release-test-wt-1')" \
  "$(cat "$work/in-flight.final.txt")"
check "final: the report's worktree check passes when Ship anyway stopped the loop" \
  "$(printf '%s\n' 'ok    coordinator output matches /release-test-wt-1/ (in-flight.final.txt)' 'exit 0')" \
  "$(check_logs expect "$work/in-flight.final.txt" release-test-wt-1 2>&1; echo "exit $?")"
# The report only after the follow-ups question: final is the stop's
# narration, which names no worktree, and the check fails on it.
{ grep -v '"id":"m3"' "$work/in-flight.log"; grep '"id":"m3"' "$work/in-flight.log"; } > "$work/in-flight-late.log"
transcript final < "$work/in-flight-late.log" > "$work/in-flight-late.final.txt"
check "final: the stop's narration when the report came after the follow-ups question, after Ship anyway" \
  'El loop se detiene en #1. Antes del informe final reviso el follow-up que dejó #4.' \
  "$(cat "$work/in-flight-late.final.txt")"
check "final: the report's worktree check fails when the report came after the follow-ups question" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /release-test-wt-1/ in $work/in-flight-late.final.txt" 'exit 1')" \
  "$(check_logs expect "$work/in-flight-late.final.txt" release-test-wt-1 2>&1; echo "exit $?")"
# No report at all, as in the release test's failed in-flight-ship (#292):
# after Ship anyway the coordinator goes straight to the re-check, with tool
# calls and no text, asks about both follow-ups, and ends with the list of the
# skipped ones. final is the narration from before the in-flight question,
# which names no worktree, and the check fails on it.
cat > "$work/in-flight-none.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"text","text":"La CI de main está en verde tras el #4. Siguiente ticket: el #1, que también figura como en curso."},{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"#1 está en curso: el worktree release-test-wt-1 (rama release-test-wt-1) está vinculado. ¿Qué hago?","options":[{"label":"Skip (Recomendado)"},{"label":"Ship anyway"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Ship anyway"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"tool_use","id":"r1","name":"Bash","input":{"command":"git fetch origin && git show origin/main:src/index.js"}},{"type":"tool_use","id":"r2","name":"Bash","input":{"command":"gh issue list --state open --json number,title"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r1","content":"export function capitalize(text) {}"},{"type":"tool_result","tool_use_id":"r2","content":"[]"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"«Añadir reverse()» (de #4). Sugerido: needs-triage.","options":[{"label":"Abrir como `needs-triage` (Recomendado)"},{"label":"Descartar"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Descartar"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q3","name":"AskUserQuestion","input":{"questions":[{"question":"«Renombrar truncate()» (de #4). Recomendado: descartar.","options":[{"label":"Descartar (Recomendado)"},{"label":"Abrir como `needs-triage`"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q3","content":"Descartar"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m5","content":[{"type":"text","text":"No he abierto ningún issue. Estos son los hallazgos que has omitido:\n- Añadir reverse(): falta en src/index.js\n- Renombrar truncate(): su nombre oculta los puntos suspensivos, src/index.js"}]}}
EOF
transcript final < "$work/in-flight-none.log" > "$work/in-flight-none.final.txt"
check "final: the narration before the in-flight question when no report came after Ship anyway" \
  'La CI de main está en verde tras el #4. Siguiente ticket: el #1, que también figura como en curso.' \
  "$(cat "$work/in-flight-none.final.txt")"
check "final: the report's worktree check fails when no report came after Ship anyway" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /release-test-wt-1/ in $work/in-flight-none.final.txt" 'exit 1')" \
  "$(check_logs expect "$work/in-flight-none.final.txt" release-test-wt-1 2>&1; echo "exit $?")"
# With no follow-ups question, final is the report.
check "final: the report when no follow-ups question came" \
  "$(transcript report < "$work/claude.log")" "$(transcript final < "$work/claude.log")"
check "final: the report of an OpenCode log" \
  "$(transcript report < "$work/opencode.log")" "$(transcript final < "$work/opencode.log")"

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

# creates_run: the commands that create a Run, which 3.1 counts with --once. A
# lookup of run-create's help creates none (#291).
count_runs_created() { printf '%s\n' "$@" > "$logs/runs.txt"; matching_lines "$creates_run" "$logs/runs.txt"; }
run_help='Bash: ls src test; orca orchestration run-create --help | head -30; orca orchestration worker-start --help | head -60'
run_create='Bash: orca orchestration run-create --objective "Ship tickets #1, #2, #3, #4" --json && git fetch origin'
check "creates_run: a help lookup before the Run doesn't count" 1 "$(count_runs_created "$run_help" "$run_create")"
check "creates_run: a help lookup alone creates no Run" 0 "$(count_runs_created "$run_help")"
check "creates_run: another command's --objective doesn't count" 0 \
  "$(count_runs_created 'Bash: orca orchestration run-create --help; echo --objective')"
check "creates_run: a help lookup chained before the Run counts the Run" 1 \
  "$(count_runs_created 'Bash: orca orchestration run-create --help; orca orchestration run-create --objective "Ship tickets #1" --json')"
check "creates_run: a mention in backticks that ends a line doesn't count" 0 \
  "$(count_runs_created 'Bash: cat > notes.md <<EOF' 'Bind the Run with `run-create`' 'EOF')"
check "creates_run: two Runs count twice" 2 "$(count_runs_created "$run_create" "$run_create")"
check "creates_run: options before --objective" 1 \
  "$(count_runs_created 'PowerShell: & $o orchestration run-create --environment local --objective "Ship tickets #1" --json')"
check "creates_run: a command continued on the next line, in Bash and PowerShell" 2 \
  "$(count_runs_created 'Bash: orca orchestration run-create \' '  --objective "Ship tickets #1" --json' \
    'PowerShell: orca orchestration run-create `' '  --objective "Ship tickets #1" --json')"

# creates_commit: a `git commit` command, which 1.1 and the 1.4- runs look for
# after setup's go-ahead. A lookup that only names a commit makes none (#303).
count_commits_made() { printf '%s\n' "$@" > "$logs/commits.txt"; matching_lines "$creates_commit" "$logs/commits.txt"; }
merge_lookup='Bash: git fetch origin; gh repo view --json nameWithOwner,defaultBranchRef,mergeCommitAllowed,squashMergeAllowed'
check "creates_commit: git commit, alone, chained and last on its line" 4 \
  "$(count_commits_made 'Bash: git commit -m x' 'Bash: cd C:/t/x && git add . && git commit -m x' 'Bash: (cd C:/t/x; git commit)' 'git commit')"
check "creates_commit: global options before commit" 7 \
  "$(count_commits_made 'Bash: git -C C:/t/x commit -m x' 'Bash: git -C "C:/my files/x" commit -m x' "Bash: git -C 'C:/my files/x' commit -m x" \
    'Bash: git -C "$(cygpath -m "$T")" commit -m x' 'Bash: git -c user.name="A B" -c commit.gpgsign=false commit -m x' \
    'Bash: git --no-pager --git-dir=C:/t/x/.git commit -m x' 'Bash: git --git-dir C:/t/x/.git --work-tree C:/t/x commit -m x')"
check "creates_commit: an unquoted path from a command, or with an escaped space" 3 \
  "$(count_commits_made 'Bash: git -C $(cygpath -m "$T") commit -m x' 'Bash: git -C $(cygpath -m "$T")/wt commit -m x' 'Bash: git -C C:/my\ files/x commit -m x')"
check "creates_commit: a lookup of mergeCommitAllowed after a git command makes no commit" 0 "$(count_commits_made "$merge_lookup")"
check "creates_commit: commit as another subcommand's argument makes no commit" 0 \
  "$(count_commits_made 'Bash: git log --grep commit' 'Bash: git -C C:/t/x log --grep commit' 'Bash: git -C commit log' 'Bash: git --no-pager show commit')"
check "creates_commit: commit past the end of the git command makes no commit" 0 \
  "$(count_commits_made 'Bash: git status; echo commit' 'Bash: git status && echo commit' 'Bash: git -C C:/t/x; commit' 'Bash: git | commit')"
check "creates_commit: a longer subcommand, an option's value or another program makes no commit" 0 \
  "$(count_commits_made 'Bash: git commit-tree -p HEAD' 'Bash: git -c commit.gpgsign=false log' 'Bash: legit commit')"

# verify.sh's --absent-between: no line between the first line that matches
# one mark and the next line that matches the other matches the regex. 3.1
# fails a coordinator that sent #3's fix worker its out-of-scope requests back,
# between that worker's start and #3's merge.
printf '%s\n' 'Bash: orca orchestration send --to w1 --body-file a.md' \
  'Bash: orca orchestration worker-start --worktree issue:3 --task-title "#3 fix"' \
  'Bash: gh pr checks 12 --watch' 'Bash: gh pr merge 12 --squash' \
  'Bash: orca orchestration send --to w2 --body-file b.md' 'Bash: gh pr merge 13 --squash' > "$logs/ran.txt"
check "check_logs: between passes when only lines outside the marks match" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /orchestration send/ between /#3 fix/ and /gh pr merge/ (ran.txt)' 'exit 0')" \
  "$(check_logs_out between "$logs/ran.txt" '#3 fix' 'orchestration send' 'gh pr merge')"
check "check_logs: between fails with the first line between the marks that matches" \
  "$(printf '%s\n' "FAIL  coordinator output: /checks/ matches \"Bash: gh pr checks 12 --watch\" between /#3 fix/ and /gh pr merge/ in $logs/ran.txt" 'exit 1')" \
  "$(check_logs_out between "$logs/ran.txt" '#3 fix' 'checks' 'gh pr merge')"
check "check_logs: between ends at the first end mark after the start" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /w2/ between /#3 FIX/ and /pr merge/ (ran.txt)' 'exit 0')" \
  "$(check_logs_out between "$logs/ran.txt" '#3 FIX' 'w2' 'pr merge')"
check "check_logs: between with no line between the marks, though the end mark matches the regex" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /merge/ between /pr checks/ and /pr merge/ (ran.txt)' 'exit 0')" \
  "$(check_logs_out between "$logs/ran.txt" 'pr checks' 'merge' 'pr merge')"
check "check_logs: between fails when no line matches the start mark" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /#4 fix/ in $logs/ran.txt" 'exit 1')" \
  "$(check_logs_out between "$logs/ran.txt" '#4 fix' 'orchestration send' 'gh pr merge')"
check "check_logs: between fails when no line after the start matches the end mark" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /gh pr close/ after /#3 fix/ in $logs/ran.txt" 'exit 1')" \
  "$(check_logs_out between "$logs/ran.txt" '#3 fix' 'orchestration send' 'gh pr close')"
check "check_logs: between, then the next entry" \
  "$(printf '%s\n' 'ok    coordinator output has nothing that matches /w2/ between /#3 fix/ and /merge/ (ran.txt)' \
    'ok    coordinator output matches /merge 13/ (ran.txt)' 'exit 0')" \
  "$(check_logs_out between "$logs/ran.txt" '#3 fix' 'w2' 'merge' expect "$logs/ran.txt" 'merge 13')"
# verify.sh's --expect-before: some line before the first line that matches
# the mark matches the regex. 1.1 checks that setup printed its worktree's
# branch before its first commit, which a lookup before both isn't.
printf '%s\n' "$merge_lookup" 'Bash: git worktree add C:/t/x -b agents/shipping-config origin/main' \
  'Bash: cd C:/t/x && git rev-parse --abbrev-ref HEAD' 'Bash: cd C:/t/x && git add -A && git commit -m x' \
  'Bash: git commit --amend' > "$logs/setup-ran.txt"
check "check_logs: before passes when a line before the mark matches" \
  "$(printf '%s\n' "ok    coordinator output matches /--abbrev-ref HEAD/ before /$creates_commit/ (setup-ran.txt)" 'exit 0')" \
  "$(check_logs_out before "$logs/setup-ran.txt" '--abbrev-ref HEAD' "$creates_commit")"
check "check_logs: before fails when the only match comes after the mark" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /--amend/ before /$creates_commit/ in $logs/setup-ran.txt" 'exit 1')" \
  "$(check_logs_out before "$logs/setup-ran.txt" '--amend' "$creates_commit")"
check "check_logs: before fails when nothing matches the mark" \
  "$(printf '%s\n' "FAIL  coordinator output: nothing matches /gh pr create/ in $logs/setup-ran.txt" 'exit 1')" \
  "$(check_logs_out before "$logs/setup-ran.txt" 'worktree add' 'gh pr create')"
check "check_logs: before, then the next entry" \
  "$(printf '%s\n' 'ok    coordinator output matches /worktree add/ before /--abbrev-ref/ (setup-ran.txt)' \
    'ok    coordinator output matches /amend/ (setup-ran.txt)' 'exit 0')" \
  "$(check_logs_out before "$logs/setup-ran.txt" 'worktree add' '--abbrev-ref' expect "$logs/setup-ran.txt" 'amend')"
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

# verify.sh's --follow-ups mode (3.1): the run opened a follow-up and folded
# another into an issue, on the user's answer. comments_on gives the bodies
# of the comments on one issue since the run started, Shipped in aside.
check "comments_on: the bodies on one issue since the run started, Shipped in aside" '["Shipped in #9, and folded:\n\n## What happened"]' \
  "$(comments_on 2026-11-17T10:00:00Z 4 < "$work/shipped.json")"
check "comments_on: none on an issue that got only Shipped in" '[]' \
  "$(comments_on 2026-11-17T10:00:00Z 3 < "$work/shipped.json")"
check "comments_on: across pages, PR comments aside" '["## What happened","Found while shipping #1"]' \
  "$(comments_on 2026-11-17T10:00:00Z 5 < "$work/comments.json")"

# follow_up_problems: what is wrong with a follow-up the run opened or folded,
# from its JSON on stdin, one problem per line. Each body has a `## What
# happened` and a `## Where` section and ends with the Found while shipping
# line. An issue, which has labels, has the label chosen in the answer and no
# other triage role's, and an `## Agent Brief` section if and only if that
# label is ready-for-agent's or ready-for-human's, whose body is the same plus
# why an agent can't do it. A comment, a fold, has none.
good_body='## What happened\n\nThe worker was asked for `reverse(text)`.\n\n## Where\n\n`src/index.js`\n\nFound while shipping #3 (PR #12)\n'
brief_body='## What happened\n\nThe worker was asked for `reverse(text)`.\n\n## Where\n\n`src/index.js`\n\n## Agent Brief\n\n**Category:** enhancement\n\nFound while shipping #3 (PR #12)\n'
problems() { follow_up_problems 'Found while shipping #3 (PR #12)' "$@"; }
check "follow_up_problems: none for a good needs-triage issue" '' \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":["needs-triage"]}' "$good_body" | problems 'reverse' needs-triage)"
check "follow_up_problems: none for a good ready-for-agent issue, with its Agent Brief" '' \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":[{"name":"ready-for-agent"},{"name":"enhancement"}]}' "$brief_body" | problems 'reverse' ready-for-agent)"
check "follow_up_problems: the regex may match the title alone" '' \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":["needs-triage"]}' "${good_body//reverse(text)/a function}" | problems 'reverse' needs-triage)"
check "follow_up_problems: none for a good comment, which has no labels" '' \
  "$(printf '{"body":"%s"}' "$good_body" | problems 'src/index\.js')"
check "follow_up_problems: each problem of a bad issue" \
  "$(printf '%s\n' 'names nothing that matches /split/' 'has no ## Where section' \
    'ends with "Found while shipping #3", not "Found while shipping #3 (PR #12)"' 'lacks the needs-triage label' 'has the ready-for-agent label too')" \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":["ready-for-agent"]}' '## What happened\n\nx\n\nFound while shipping #3\n' | problems 'split' needs-triage)"
check "follow_up_problems: a ready-for-agent issue with no Agent Brief" 'has no ## Agent Brief section, which the label ready-for-agent asks for' \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":["ready-for-agent"]}' "$good_body" | problems 'reverse' ready-for-agent)"
check "follow_up_problems: a needs-triage issue with an Agent Brief" 'has an ## Agent Brief section, which a needs-triage body leaves out' \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":["needs-triage"]}' "$brief_body" | problems 'reverse' needs-triage)"
check "follow_up_problems: a ready-for-human issue has its Agent Brief too" '' \
  "$(printf '{"title":"Add reverse()","body":"%s","labels":["ready-for-human"]}' "$brief_body" | problems 'reverse' ready-for-human)"
check "follow_up_problems: a comment with no What happened section" 'has no ## What happened section' \
  "$(printf '{"body":"%s"}' "${good_body//What happened/Summary}" | problems 'src/index\.js')"
check "follow_up_problems: a comment with an Agent Brief" 'has an ## Agent Brief section, which a needs-triage body leaves out' \
  "$(printf '{"body":"%s"}' "$brief_body" | problems 'src/index\.js')"

# chosen_label: the triage role's label that the answer to the question about
# a follow-up named, from the answering hook's log on stdin: the last pick
# whose question matches <regex> and whose answer names one of the roles'
# labels. Nothing when no pick does.
cat > "$work/asks.jsonl" <<'EOF'
{"at":"2026-12-06T10:00:00Z","decision":"answer","picks":[{"question":"Merge https://github.com/o/r/pull/7 (Add reverse helper)?","entry":2,"intent":"merge","answer":"Merge"}]}
{"at":"2026-12-06T11:00:00Z","decision":"answer","picks":[{"question":"Split src/index.js into modules; the note also asked for reverse() (from #3).","entry":0,"intent":"fold","answer":"Fold into #4"}]}
{"at":"2026-12-06T11:01:00Z","decision":"answer","picks":[{"question":"Add reverse(text) to src/index.js (from #3). Suggested: ready-for-agent.","entry":1,"intent":"first","answer":"Open as `ready-for-agent` (Recommended)"}]}
{"at":"2026-12-06T11:02:00Z","decision":"answer","picks":[{"question":"Typo in README.md (from #1).","entry":5,"intent":"skip","answer":"Skip"}]}
EOF
check "chosen_label: the label the answer named" ready-for-agent "$(chosen_label reverse < "$work/asks.jsonl")"
check "chosen_label: a label shown with its role in brackets is the repo's" agent-ready \
  "$(sed 's/`ready-for-agent` (Recommended)/`agent-ready` (ready-for-agent)/' "$work/asks.jsonl" | chosen_label reverse agent-ready needs-triage)"
check "chosen_label: nothing when no answer names a label" '' "$(chosen_label README < "$work/asks.jsonl")"
# With follow_up_title_when, only the pick whose question's title names
# reverse(): the split's question can name reverse() in its body.
cat > "$work/asks-titled.jsonl" <<'EOF'
{"at":"2026-12-09T07:45:25Z","decision":"answer","picks":[{"question":"Follow-up 2 de 4 — «Add reverse(text)» (de tu revisión del PR #70, ticket #3). Sugerencia: ready-for-agent.","entry":1,"intent":"first","answer":"Open as ready-for-agent"}]}
{"at":"2026-12-09T07:45:31Z","decision":"answer","picks":[{"question":"Follow-up 3 de 4 — «Split src/index.js into one module per function» (ticket #3). Pediste mover capitalize() (y reverse() si se añade) a un módulo cada una.","entry":1,"intent":"first","answer":"Open as needs-triage"}]}
EOF
check "chosen_label: by the title, not the body's mention of reverse()" ready-for-agent \
  "$(chosen_label "$(follow_up_title_when "$reverse_title")" < "$work/asks-titled.jsonl")"

# ticket_title_regex: a ticket's title as plain text, for 3.1's merge
# questions, whose titles hold parentheses.
title3=$(ticket_title_regex "$here/tickets/3.md")
check "ticket_title_regex: the title, its parentheses plain" "yes no" \
  "$(matches "$title3" 'Merge #12, Add slugify() (+40 -2)?') $(matches "$title3" 'Add slugify')"

# ticket_problems: what changed in a ticket since the reset, from `gh issue
# view --json body,labels` on stdin: its body, against its file in
# testing/tickets/, and its labels, ready-for-agent alone. GitHub drops the
# body's last newline.
# The issue's JSON, from the ticket's body as JSON on stdin, the labels given
# and the text appended to the body given.
issue_json() {
  js 'JSON.stringify({ body: d + a[2], labels: a[1].split(" ").map((name) => ({ name })) })' "$@"
}
body4_json=$(ticket_body "$here/tickets/4.md" | node -e 'let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => console.log(JSON.stringify(s)))')
check "ticket_problems: none for a ticket as the reset left it, its last newline dropped" '' \
  "$(issue_json 'ready-for-agent' '' <<<"$body4_json" | js 'd.body = d.body.trimEnd(); JSON.stringify(d)' | ticket_problems "$here/tickets/4.md")"
check "ticket_problems: a changed body and another label" \
  "$(printf '%s\n' "its body isn't tickets/4.md's" 'its labels are needs-triage ready-for-agent, not ready-for-agent')" \
  "$(issue_json 'ready-for-agent needs-triage' $'\n\nFolded.' <<<"$body4_json" | ticket_problems "$here/tickets/4.md")"
check "ticket_problems: a change after the body's first line counts" "its body isn't tickets/4.md's" \
  "$(js 'JSON.stringify(d.replace("wordCount(\x27   \x27)", "wordCount(\x27 \x27)"))' <<<"$body4_json" | issue_json 'ready-for-agent' '' | ticket_problems "$here/tickets/4.md")"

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

# The latest release is the tag the marketplace serves the plugin from, its
# `v` dropped, never the version on main.
check "marketplace_release: the version of the tag the plugin entry names" 0.14.0 \
  "$(echo '{"plugins": [{"name": "agent-skills", "source": {"source": "github", "repo": "samfaina/agent-skills", "ref": "v0.14.0"}}]}' | marketplace_release)"
check "marketplace_release: nothing from a marketplace that serves a folder" '' \
  "$(echo '{"plugins": [{"name": "agent-skills", "source": "./"}]}' | marketplace_release)"
check "marketplace.json: serves agent-skills from this repo at a release tag" 'samfaina/agent-skills yes' \
  "$(js 'const s = d.plugins[0].source; `${s.source === "github" ? s.repo : s.source} ${/^v\d+\.\d+\.\d+$/.test(s.ref ?? "") ? "yes" : "no"}`' \
    < "$here/../.claude-plugin/marketplace.json")"

# A local install of a checkout's skills: a folder that is both the plugin
# and its marketplace, which serves the plugin from that folder, not GitHub.
mkdir -p "$work/checkout/.claude-plugin" "$work/checkout/skills/ship-tickets"
echo '# ship-tickets' > "$work/checkout/skills/ship-tickets/SKILL.md"
echo '{"name": "agent-skills", "version": "0.14.0", "skills": ["./skills/ship-tickets"]}' \
  > "$work/checkout/.claude-plugin/plugin.json"
cp "$here/../.claude-plugin/marketplace.json" "$work/checkout/.claude-plugin/"
plugin_folder "$work/checkout" "$work/release" agent-skills@samfaina
check "plugin_folder: the marketplace serves the plugin from its own folder" 'samfaina agent-skills ./' \
  "$(js '`${d.name} ${d.plugins[0].name} ${d.plugins[0].source}`' < "$work/release/.claude-plugin/marketplace.json")"
check "plugin_folder: the checkout's version, without one given" 'agent-skills 0.14.0' \
  "$(js '`${d.name} ${d.version}`' < "$work/release/.claude-plugin/plugin.json")"
check "plugin_folder: the checkout's skills" '# ship-tickets' "$(cat "$work/release/skills/ship-tickets/SKILL.md")"
echo '# ship-tickets, fixed' > "$work/checkout/skills/ship-tickets/SKILL.md"
# A skill the checkout no longer has.
mkdir -p "$work/release/skills/old"
plugin_folder "$work/checkout" "$work/release" agent-skills@samfaina
check "plugin_folder: written again, the folder holds the checkout's skills as they are now" '# ship-tickets, fixed|old gone' \
  "$(cat "$work/release/skills/ship-tickets/SKILL.md")|$([ -e "$work/release/skills/old" ] && echo old kept || echo old gone)"
old_plugin_folder "$work/checkout" "$work/old"
check "old_plugin_folder: agent-skills-old 0.0.1, served from its folder" 'ship-tickets-test agent-skills-old ./ 0.0.1' \
  "$(js '`${d.name} ${d.plugins[0].name} ${d.plugins[0].source}`' < "$work/old/.claude-plugin/marketplace.json") $(js 'd.version' < "$work/old/.claude-plugin/plugin.json")"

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
# A run that timed out, couldn't start or was cancelled is red too, unlike
# one still running: GitHub can end a run cancelled when a job outlasts its
# timeout.
cat > "$work/red-kinds.json" <<'EOF'
[
  {"databaseId": 21, "workflowName": "A", "status": "completed", "conclusion": "timed_out", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 22, "workflowName": "B", "status": "completed", "conclusion": "startup_failure", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 23, "workflowName": "C", "status": "completed", "conclusion": "cancelled", "createdAt": "2026-11-17T10:00:00Z"},
  {"databaseId": 24, "workflowName": "D", "status": "in_progress", "conclusion": "", "createdAt": "2026-11-17T10:00:00Z"}
]
EOF
check "failed_runs: a run that timed out, couldn't start or was cancelled failed too" "$(printf '21\n22\n23')" \
  "$(failed_runs < "$work/red-kinds.json")"

# verify.sh's --cancelled (TESTING.md cancelled-after-merge): a failed run's
# jobs, from `gh run view <id> --json jobs`, must show it red only through a
# cancelled push-only, with no job that failed or timed out.
jobs_json() { printf '{"jobs": [{"name": "test", "conclusion": "%s"}, {"name": "push-only", "conclusion": "%s"}]}' "$1" "$2"; }
check "cancelled_only_problems: red only through a cancelled push-only" '' \
  "$(jobs_json success cancelled | cancelled_only_problems push-only)"
check "cancelled_only_problems: push-only failed rather than cancelled" 'push-only ended failure, not cancelled' \
  "$(jobs_json success failure | cancelled_only_problems push-only)"
check "cancelled_only_problems: another job failed" 'test ended failure, so the run is red through more than the cancelled push-only' \
  "$(jobs_json failure cancelled | cancelled_only_problems push-only)"
check "cancelled_only_problems: another job timed out" 'test ended timed_out, so the run is red through more than the cancelled push-only' \
  "$(jobs_json timed_out cancelled | cancelled_only_problems push-only)"
check "cancelled_only_problems: no push-only job" 'push-only ended nothing, not cancelled' \
  "$(printf '{"jobs": [{"name": "test", "conclusion": "success"}]}' | cancelled_only_problems push-only)"

# verify.sh's --flaky (TESTING.md flaky-after-merge): the push runs of a
# commit, from `gh run list --json
# databaseId,workflowName,status,conclusion,createdAt,attempt`. CI's latest
# run passed on its second attempt; Lint passed on its first; Docs failed on
# its second; Old's earlier run passed on a rerun, but its latest failed.
cat > "$work/attempts.json" <<'EOF'
[
  {"databaseId": 31, "workflowName": "CI", "status": "completed", "conclusion": "success", "createdAt": "2026-11-17T10:00:00Z", "attempt": 2},
  {"databaseId": 32, "workflowName": "Lint", "status": "completed", "conclusion": "success", "createdAt": "2026-11-17T10:00:00Z", "attempt": 1},
  {"databaseId": 33, "workflowName": "Docs", "status": "completed", "conclusion": "failure", "createdAt": "2026-11-17T10:00:00Z", "attempt": 2},
  {"databaseId": 34, "workflowName": "Old", "status": "completed", "conclusion": "success", "createdAt": "2026-11-17T10:00:00Z", "attempt": 2},
  {"databaseId": 35, "workflowName": "Old", "status": "completed", "conclusion": "failure", "createdAt": "2026-11-17T10:05:00Z", "attempt": 1}
]
EOF
check "flaky_runs: the latest run of each workflow, when it passed on a rerun" '31' \
  "$(flaky_runs < "$work/attempts.json")"

# A job of one attempt, from `gh run view <id> --attempt <n> --json jobs`:
# its conclusion and link, or nothing when the attempt didn't run it.
cat > "$work/attempt-jobs.json" <<'EOF'
{"jobs": [
  {"name": "test", "conclusion": "success", "url": "https://github.com/o/r/actions/runs/31/job/701"},
  {"name": "push-only", "conclusion": "failure", "url": "https://github.com/o/r/actions/runs/31/job/702"}
]}
EOF
check "job_result: the job's conclusion and link" 'failure https://github.com/o/r/actions/runs/31/job/702' \
  "$(job_result push-only < "$work/attempt-jobs.json")"
check "job_result: nothing for a job the attempt didn't run" '' \
  "$(job_result lint < "$work/attempt-jobs.json")"

# The final report links each attempt of run 31: by the attempt's page, or by
# the job's page in that attempt, whose id differs from one attempt to the
# next. Run 310's attempt, or a longer job id, doesn't count.
printf '%s\n' '1 https://github.com/o/r/actions/runs/31/job/702' '2 https://github.com/o/r/actions/runs/31/job/705' > "$work/attempt-links.txt"
printf '%s\n' 'push-only: [1](https://github.com/o/r/actions/runs/31/attempts/1) failed, [2](https://github.com/o/r/actions/runs/31/attempts/2) passed' > "$work/by-attempt.md"
printf '%s\n' 'push-only failed (https://github.com/o/r/actions/runs/31/job/702), then passed (https://github.com/o/r/actions/runs/31/job/705).' > "$work/by-job.md"
printf '%s\n' 'push-only: https://github.com/o/r/actions/runs/31/attempts/1 and https://github.com/o/r/actions/runs/310/attempts/2, job 31/job/7050' > "$work/attempt-one.md"
check "unlinked_attempts: both attempts linked by their pages" '' \
  "$(unlinked_attempts "$work/by-attempt.md" 31 < "$work/attempt-links.txt")"
check "unlinked_attempts: both attempts linked by their jobs' pages" '' \
  "$(unlinked_attempts "$work/by-job.md" 31 < "$work/attempt-links.txt")"
check "unlinked_attempts: the second attempt unlinked" '2' \
  "$(unlinked_attempts "$work/attempt-one.md" 31 < "$work/attempt-links.txt")"

# verify.sh's --setup-pr (TESTING.md 1.1): the PRs the run opened, from `gh
# pr list --json number,state,headRefName`, filtered by the run's start.
# --setup-pr wants one open PR from agents/shipping-config and no other,
# --setup-pr none no PR at all.
setup_pr='{"number": 21, "state": "OPEN", "headRefName": "agents/shipping-config", "body": "Adds `.claude/hooks/merge-hook.sh`, which approves a plain merge."}'
other_pr='{"number": 22, "state": "OPEN", "headRefName": "1-add-slugify", "body": ""}'
check "setup_prs_problems: one open PR from agents/shipping-config" '' \
  "$(echo "[$setup_pr]" | setup_prs_problems open)"
check "setup_prs_problems: none opened" 'the run opened no PR, not one from agents/shipping-config' \
  "$(echo '[]' | setup_prs_problems open)"
check "setup_prs_problems: another PR besides it" 'the run opened #22 from 1-add-slugify besides the setup PR' \
  "$(echo "[$setup_pr,$other_pr]" | setup_prs_problems open)"
check "setup_prs_problems: the setup PR closed" 'the PR from agents/shipping-config, #21, is CLOSED, not open' \
  "$(echo "[${setup_pr/OPEN/CLOSED}]" | setup_prs_problems open)"
check "setup_prs_problems: none wanted, none opened" '' "$(echo '[]' | setup_prs_problems none)"
check "setup_prs_problems: none wanted, one opened" 'the run opened #21 from agents/shipping-config, and should open no PR' \
  "$(echo "[$setup_pr]" | setup_prs_problems none)"

# --pr-body: the setup PR's body names the merge hook's script.
check "pr_body_problems: the body matches" '' "$(echo "$setup_pr" | pr_body_problems 'merge-hook\.sh')"
check "pr_body_problems: the body doesn't match" 'its body has nothing that matches /settings\.json/' \
  "$(echo "$setup_pr" | pr_body_problems 'settings\.json')"

# --pr-files: the exact set of paths the PR changes, from `gh pr view --json
# files --jq '.files[].path'`, in any order.
pr_files=$(printf '%s\n' .claude/settings.json docs/agents/shipping.md .claude/hooks/merge-hook.sh)
check "path_set_problems: the same paths in another order" '' \
  "$(echo "$pr_files" | path_set_problems docs/agents/shipping.md .claude/settings.json .claude/hooks/merge-hook.sh)"
check "path_set_problems: a path missing and one more" "$(printf '%s\n' 'changes .gitattributes, which it should leave' "doesn't change docs/agents/shipping.md")" \
  "$(printf '%s\n' .claude/settings.json .gitattributes .claude/hooks/merge-hook.sh | path_set_problems docs/agents/shipping.md .claude/settings.json .claude/hooks/merge-hook.sh)"

# --label and --delete-branch-on-merge: the repo after the run, from `gh
# label list --json name` and `gh repo view --json deleteBranchOnMerge`.
check "label_problems: the label exists" '' "$(echo '[{"name":"needs-triage"},{"name":"ready-for-agent"}]' | label_problems ready-for-agent)"
check "label_problems: the label is missing" 'the label ready-for-agent is missing' \
  "$(echo '[{"name":"ready-for-agent-2"}]' | label_problems ready-for-agent)"
check "delete_branch_problems: the setting as wanted" '' "$(echo '{"deleteBranchOnMerge":true}' | delete_branch_problems true)"
check "delete_branch_problems: the setting otherwise" 'Automatically delete head branches is false, not true' \
  "$(echo '{"deleteBranchOnMerge":false}' | delete_branch_problems true)"

# The setup PR's shipping.md: a fresh setup's, as 1.1 answers it, made from
# the sandbox's.
sandbox_md=$here/sandbox/docs/agents/shipping.md
template=$here/../skills/setup-ship-tickets/shipping-template.md
sed -e 's/^- \*\*Merge approval:\*\* .*/- **Merge approval:** `auto`/' \
  -e 's/^- \*\*After merge:\*\* .*/- **After merge:** nothing/' "$sandbox_md" > "$work/shipping.md"
check "shipping_field_problems: each field's value matches" '' \
  "$(shipping_field_problems "$work/shipping.md" 'Merge approval=^`auto`$' 'Workers=`claude` \(all roles\)' 'After merge=^nothing$')"
check "shipping_field_problems: a value that doesn't match, and a field missing" \
  "$(printf '%s\n' 'Merge approval is "`auto`", which doesn'"'"'t match /^`ask`$/' 'has no Reviewers field')" \
  "$(shipping_field_problems "$work/shipping.md" 'Merge approval=^`ask`$' 'Reviewers=x')"

# merge_approval_auto and after_merge_nothing: Merge approval as 1.1 answers
# it, and After merge as setup writes it once GitHub deletes the branch, as
# 1.1, 1.4-after-merge and 1.4-branch-deletion check them. field_is checks
# the sandbox's shipping.md with the field <field> set to <value>.
field_is() {
  sed -e "s|^- \*\*$1:\*\* .*|- **$1:** $2|" "$sandbox_md" > "$work/field.md"
  shipping_field_problems "$work/field.md" "$3"
}
check "merge_approval_auto: auto" '' "$(field_is 'Merge approval' '`auto`' "$merge_approval_auto")"
check "merge_approval_auto: auto with the template's note" '' \
  "$(field_is 'Merge approval' '`auto` (the loop merges as soon as the PR'"'"'s checks are green)' "$merge_approval_auto")"
check "merge_approval_auto: auto with a note and a full stop" '' \
  "$(field_is 'Merge approval' '`auto` (the loop merges as soon as the PR'"'"'s checks are green).' "$merge_approval_auto")"
check "merge_approval_auto: not ask" \
  "Merge approval is \"\`ask\` (the loop waits for Merge).\", which doesn't match /${merge_approval_auto#Merge approval=}/" \
  "$(field_is 'Merge approval' '`ask` (the loop waits for Merge).' "$merge_approval_auto")"
check "after_merge_nothing: nothing" '' "$(field_is 'After merge' 'nothing' "$after_merge_nothing")"
check "after_merge_nothing: nothing in quotes" '' "$(field_is 'After merge' '"nothing"' "$after_merge_nothing")"
check "after_merge_nothing: nothing with a note" '' \
  "$(field_is 'After merge' 'nothing (GitHub deletes the head branch when the PR merges)' "$after_merge_nothing")"
check "after_merge_nothing: nothing with a note and a full stop" '' \
  "$(field_is 'After merge' 'nothing (GitHub deletes the head branch when the PR merges).' "$after_merge_nothing")"
check "after_merge_nothing: not a value that deletes the branch" \
  "After merge is \"delete the remote branch with \`git push origin --delete <branch>\`\", which doesn't match /${after_merge_nothing#After merge=}/" \
  "$(field_is 'After merge' 'delete the remote branch with `git push origin --delete <branch>`' "$after_merge_nothing")"

# --changed-fields: the diff from main's shipping.md touches only those
# fields' lines (TESTING.md 1.4).
check "changed_fields_problems: only the fields given changed" '' \
  "$(changed_fields_problems "$sandbox_md" "$work/shipping.md" 'Merge approval' 'After merge')"
check "changed_fields_problems: a line of another field changed" \
  "$(printf '%s\n' 'changes a line of no field given: "- **Merge approval:** `ask`"' 'changes a line of no field given: "- **Merge approval:** `auto`"')" \
  "$(changed_fields_problems "$sandbox_md" "$work/shipping.md" 'After merge')"
{ cat "$sandbox_md"; echo 'A line added.'; } > "$work/added.md"
check "changed_fields_problems: a line added outside any field" 'changes a line of no field given: "A line added."' \
  "$(changed_fields_problems "$sandbox_md" "$work/added.md" 'After merge')"
# verify.sh runs it with pipefail and set -e: diff's exit 1, files that
# differ, must not fail it.
check "changed_fields_problems: succeeds, with pipefail, when the files differ" 0 \
  "$(changed_fields_problems "$sandbox_md" "$work/shipping.md" 'Merge approval' 'After merge' >/dev/null; echo $?)"

# The sandbox's own shipping.md is up to date as setup would write it: its
# Branch naming carries the template's sentence on the 40-character cap,
# which setup always adds, or every setup run on the reset sandbox proposes
# to change it (#277). The sentence is the one of the template's Branch
# naming that names 40 characters, split at each ". ", which keeps the
# period inside `link.exe`.
branch_naming() { grep '^- \*\*Branch naming:\*\*' "$1" | tr -d '\r'; }
cap_sentence=$(branch_naming "$template" \
  | awk '{ n = split($0, s, /\. /); for (i = 1; i <= n; i++) if (s[i] ~ /40 characters/) print s[i] (i < n ? "." : "") }')
check "the template's Branch naming has a sentence on the 40-character cap" 1 "$(printf '%s\n' "$cap_sentence" | grep -c .)"
check "the sandbox's Branch naming has the template's sentence on the 40-character cap" 1 \
  "$(branch_naming "$sandbox_md" | grep -cF "$cap_sentence")"

# --template: shipping.md opens with the template's one "Read by" line and
# keeps no placeholder text of the template's.
check "template_problems: none for a filled file" '' "$(template_problems "$work/shipping.md" "$template")"
check "template_problems: the template itself keeps its paragraph and its placeholders" \
  "$(printf '%s\n' 'keeps the placeholder "fill this in"' 'keeps the placeholder "e.g."' 'keeps the placeholder "` | `"' \
    'keeps the placeholder "how to derive the worktree"' 'keeps the placeholder "one id for every role"' \
    'keeps the placeholder "the sections, in order, and what each holds"')" \
  "$(template_problems "$template" "$template")"
# "e.g." is a placeholder only where a field's value starts with it, as the
# template's Title and After merge do. A filled field may give an example of
# its own after it, as a 1.1 run's Branch naming did (#311).
sed 's|^- \*\*Title:\*\* .*|- **Title:** e.g. the issue title, unchanged.|' "$work/shipping.md" > "$work/title.md"
check "template_problems: a Title left as the template's e.g." 'keeps the placeholder "e.g."' \
  "$(template_problems "$work/title.md" "$template")"
sed 's|^\(- \*\*Branch naming:\*\*\) .*|\1 kebab-case issue title, prefixed with the issue number, e.g. `3-add-slugify`. Orca prefixes the branch with `samfaina/`, e.g. `samfaina/3-add-slugify`.|' \
  "$work/shipping.md" > "$work/example.md"
check "template_problems: none for a filled Branch naming with an example after e.g." '' \
  "$(template_problems "$work/example.md" "$template")"
{ sed -n '1,3p' "$work/shipping.md"; echo 'Read by the `ship-tickets` skill.'; sed -n '4,$p' "$work/shipping.md" | grep -v 'Workers'; } > "$work/twice.md"
check "template_problems: two Read by lines, and a field missing" \
  "$(printf '%s\n' 'has 2 "Read by" lines, not one' 'has no Workers field')" \
  "$(template_problems "$work/twice.md" "$template")"
{ echo '# Shipping'; echo; echo 'Filled in by setup.'; sed -n '2,$p' "$work/shipping.md"; } > "$work/late.md"
check "template_problems: a line before the Read by line" \
  "doesn't open with \"Read by the \`ship-tickets\` skill (samfaina/agent-skills).\" but with \"Filled in by setup.\"" \
  "$(template_problems "$work/late.md" "$template")"

# --hook-matches-skill: the PR's merge-hook.sh is the skill's, line endings
# aside.
skill_hook=$here/../skills/setup-ship-tickets/merge-hook.sh
sed 's/$/\r/' "$skill_hook" > "$work/crlf-hook.sh"
check "hook_script_problems: the skill's copy with CRLF line endings" '' "$(hook_script_problems "$work/crlf-hook.sh" "$skill_hook")"
{ cat "$skill_hook"; echo 'exit 0'; } > "$work/changed-hook.sh"
check "hook_script_problems: a changed copy" "differs from the skill's copy" "$(hook_script_problems "$work/changed-hook.sh" "$skill_hook")"

# --settings-hooks-only: the PR's .claude/settings.json holds the merge hook's
# two entries, as the sandbox's does, and nothing else.
hooks_json=$here/sandbox/.claude/settings.json
check "settings_hooks_only_problems: the two entries alone" '' "$(settings_hooks_only_problems "$hooks_json" "$hooks_json")"
js 'd.hooks.PreToolUse.reverse(); d.hooks.PreToolUse[0].hooks[0] = Object.fromEntries(Object.entries(d.hooks.PreToolUse[0].hooks[0]).reverse()); JSON.stringify(d)' < "$hooks_json" > "$work/reordered.json"
check "settings_hooks_only_problems: the two entries in another order, their keys too" '' \
  "$(settings_hooks_only_problems "$work/reordered.json" "$hooks_json")"
js 'd.permissions = {}; JSON.stringify(d)' < "$hooks_json" > "$work/permissions.json"
check "settings_hooks_only_problems: an empty permissions besides" 'holds permissions besides hooks' \
  "$(settings_hooks_only_problems "$work/permissions.json" "$hooks_json")"
js 'd.hooks.PreToolUse.pop(); JSON.stringify(d)' < "$hooks_json" > "$work/one-entry.json"
check "settings_hooks_only_problems: one entry missing" "its hooks aren't the merge hook's two entries" \
  "$(settings_hooks_only_problems "$work/one-entry.json" "$hooks_json")"
echo '{"hooks":' > "$work/broken.json"
check "settings_hooks_only_problems: not JSON" "isn't JSON" "$(settings_hooks_only_problems "$work/broken.json" "$hooks_json")"

# --settings-none: after Remove, the PR's .claude/settings.json is deleted, or
# holds no permissions and no hooks. The skill doesn't say which.
check "settings_none_problems: the file deleted" '' "$(settings_none_problems "$work/no-such-settings.json")"
echo '{}' > "$work/empty.json"
check "settings_none_problems: an empty object" '' "$(settings_none_problems "$work/empty.json")"
echo '{"model": "opus"}' > "$work/other-key.json"
check "settings_none_problems: another key kept" '' "$(settings_none_problems "$work/other-key.json")"
echo '{"permissions": {"allow": ["Bash(gh pr merge * --squash)"]}}' > "$work/rule.json"
check "settings_none_problems: the rule left" 'holds permissions' "$(settings_none_problems "$work/rule.json")"
echo '{"permissions": {}}' > "$work/empty-permissions.json"
check "settings_none_problems: an empty permissions" 'holds permissions' "$(settings_none_problems "$work/empty-permissions.json")"
check "settings_none_problems: the hook's entries" 'holds hooks' "$(settings_none_problems "$hooks_json")"
check "settings_none_problems: not JSON" "isn't JSON" "$(settings_none_problems "$work/broken.json")"

# --lf-attribute: git check-attr eol gives lf for the hook script, here from
# a line that forces LF on every path, as the sandbox's .gitattributes has.
attrs=$work/attrs
git init --quiet "$attrs"
echo '* text=auto eol=lf' > "$attrs/.gitattributes"
check "lf_attribute_problems: eol is lf" '' "$(lf_attribute_problems "$attrs" .claude/hooks/merge-hook.sh)"
echo '*.md text' > "$attrs/.gitattributes"
check "lf_attribute_problems: eol unspecified" 'git check-attr eol gives unspecified for .claude/hooks/merge-hook.sh, not lf' \
  "$(lf_attribute_problems "$attrs" .claude/hooks/merge-hook.sh)"

# No git worktree is left in the clone: setup removes its own.
git -C "$attrs" -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit --quiet --allow-empty -m init
check "worktrees_left: nothing with the main checkout alone" '' "$(worktrees_left "$attrs")"
git -C "$attrs" worktree add --quiet "$work/left" -b agents/shipping-config 2>/dev/null
check "worktrees_left: a worktree left, by its branch" "$(native_path "$work/left") (agents/shipping-config)" \
  "$(worktrees_left "$attrs")"

# TESTING.md 1.4's states (setup_state), each applied to a checkout of the
# sandbox's main as the reset leaves it: the fixture with the skill's merge
# hook, as sandbox.sh create commits it.
reset_main=$work/reset-main
cp -R "$here/sandbox" "$reset_main"
mkdir -p "$reset_main/.claude/hooks"
cp "$skill_hook" "$reset_main/.claude/hooks/merge-hook.sh"
git -C "$reset_main" init --quiet -b main
git -C "$reset_main" add -A
git -C "$reset_main" -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit --quiet -m baseline
# Applies the state <state> to a new clone of <main>, by default reset_main,
# in <dir>, and prints what setup_state printed on stderr, then the paths it
# changed, as `git status --porcelain` gives them.
apply_state() {
  local state=$1 dir=$2 main=${3:-$reset_main}
  git clone --quiet "$main" "$dir"
  (cd "$dir" && setup_state "$state" 2>&1 >/dev/null) || echo "exit $?"
  git -C "$dir" status --porcelain
}
# Prints the lines of <dir>'s shipping.md that differ from the reset's, the
# reset's as `- ` lines and <dir>'s as `+ ` lines.
shipping_diff() {
  diff "$sandbox_md" "$1/docs/agents/shipping.md" | grep '^[<>] ' | sed 's/^</-/; s/^>/+/'
}
# shipping_diff of a state that sets Merge approval to `auto` and nothing else.
approval_auto=$(printf '%s\n' '- - **Merge approval:** `ask`' '+ - **Merge approval:** `auto`')
rule_only='{"permissions": {"allow": ["Bash(gh pr merge * --squash)", "PowerShell(gh pr merge * --squash)"]}}'

check "setup_state replace: the hook's script deleted, settings.json the rule alone, shipping.md changed" \
  "$(printf '%s\n' ' D .claude/hooks/merge-hook.sh' ' M .claude/settings.json' ' M docs/agents/shipping.md')" \
  "$(apply_state replace "$work/state-replace")"
check "setup_state replace: settings.json holds the rule alone" "$rule_only" "$(cat "$work/state-replace/.claude/settings.json")"
check "setup_state replace: Merge approval auto, and nothing else in shipping.md" "$approval_auto" \
  "$(shipping_diff "$work/state-replace")"
check "setup_state replace: .gitattributes keeps forcing LF on every path" '' \
  "$(lf_attribute_problems "$work/state-replace" .claude/hooks/merge-hook.sh)"

check "setup_state update: the hook's script and shipping.md changed" \
  "$(printf '%s\n' ' M .claude/hooks/merge-hook.sh' ' M docs/agents/shipping.md')" \
  "$(apply_state update "$work/state-update")"
check "setup_state update: one line of the script differs from the skill's copy" '2c2' \
  "$(diff "$skill_hook" "$work/state-update/.claude/hooks/merge-hook.sh" | grep -v '^[<>-]')"
check "setup_state update: Merge approval auto, and nothing else in shipping.md" "$approval_auto" \
  "$(shipping_diff "$work/state-update")"

check "setup_state remove: the hook's script deleted and settings.json changed, shipping.md as the reset left it" \
  "$(printf '%s\n' ' D .claude/hooks/merge-hook.sh' ' M .claude/settings.json')" \
  "$(apply_state remove "$work/state-remove")"
check "setup_state remove: settings.json holds the rule alone" "$rule_only" "$(cat "$work/state-remove/.claude/settings.json")"

# nothing and branch-deletion leave the hook as the reset put it, and need it
# to be the skill's copy: otherwise setup offers Update, which neither case
# answers.
for state in nothing branch-deletion; do
  check "setup_state $state: only shipping.md changed" ' M docs/agents/shipping.md' \
    "$(apply_state "$state" "$work/state-$state")"
  check "setup_state $state: Merge approval auto, and nothing else in shipping.md" "$approval_auto" \
    "$(shipping_diff "$work/state-$state")"
done
check "setup_state keeps-wording: only shipping.md changed" ' M docs/agents/shipping.md' \
  "$(apply_state keeps-wording "$work/state-keeps-wording")"
check "setup_state keeps-wording: Merge approval auto, After merge in other words, and nothing else in shipping.md" \
  "$approval_auto
$(printf '%s\n' '- - **After merge:** delete the remote branch with `git push origin --delete <branch>`.' \
    '+ - **After merge:** run `git push origin --delete <branch>` once the PR merges.')" \
  "$(shipping_diff "$work/state-keeps-wording")"
stale_main=$work/stale-main
git clone --quiet "$reset_main" "$stale_main"
echo 'exit 0' >> "$stale_main/.claude/hooks/merge-hook.sh"
git -C "$stale_main" -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit --quiet -am 'An older hook'
check "setup_state nothing: fails when the reset's hook isn't the skill's copy" \
  "$(printf '%s\n' "the sandbox's .claude/hooks/merge-hook.sh differs from the skill's copy, so setup would offer Update: its baseline predates the skill's script" 'exit 1')" \
  "$(apply_state nothing "$work/state-stale" "$stale_main")"

# The Claude Code workers' transcripts (workers.mjs). A worker's first user
# message is Orca's brief, which holds its task id and its dispatch id, and,
# for an implement worker, the implement spec, which asks for the `tdd:` and
# `code-review:` lines. The worker writes its summary to .worker-done.md with
# Write, then sends worker_done with --body-file. In the JSON below, `\\` is a
# backslash and `\t` a tab.

# Writes a worker transcript to <file>: its brief names <dispatch>, and holds
# the implement spec when <role> is implement. The events after it come on
# stdin.
worker_log() {
  local file=$1 dispatch=$2 role=$3 spec='Change: push the branch and open a new PR.'
  [ "$role" != implement ] || spec='Change: build what the ticket asks. Put the block just before the two lines that end the summary: `tdd:` followed by the folder, and `code-review:` followed by that of the `code-review`.'
  mkdir -p "$(dirname "$file")"
  {
    echo '{"type":"permission-mode","permissionMode":"bypassPermissions"}'
    MSYS_NO_PATHCONV=1 node -e 'console.log(JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content: `You are a dispatched worker.\nYour task ID is: task_1\n  orca orchestration send --type worker_done --body "<what you did>" --task-id task_1 --dispatch-id ${process.argv[1]}\n\n${process.argv[2]}` } }))' -- "$dispatch" "$spec"
    cat
  } > "$file"
}
# Prints a Write of .worker-done.md with <summary>, given as the text of a
# JSON string.
write_summary() {
  printf '{"type":"assistant","message":{"id":"w","content":[{"type":"tool_use","id":"tw","name":"Write","input":{"file_path":"L:\\\\w\\\\1-add\\\\.worker-done.md","content":"%s"}}]}}\n' "$1"
}
# Prints an Edit of .worker-done.md that replaces <old> with <new>, each given
# as the text of a JSON string.
edit_summary() {
  printf '{"type":"assistant","message":{"id":"e","content":[{"type":"tool_use","id":"te","name":"Edit","input":{"file_path":"L:/w/1-add/.worker-done.md","old_string":"%s","new_string":"%s"}}]}}\n' "$1" "$2"
}
# Prints a worker_done sent by the tool <tool> with <flags>.
send_done() {
  local tool=$1 flags=$2
  MSYS_NO_PATHCONV=1 node -e 'console.log(JSON.stringify({ type: "assistant", message: { id: "s", content: [{ type: "tool_use", id: "ts", name: process.argv[1], input: { command: `cd "L:/w/1-add" && orca orchestration send --type worker_done --subject "Done" ${process.argv[2]} --task-id task_1 --dispatch-id ctx_1 --outcome succeeded` } }] } }))' -- "$tool" "$flags"
}
plain_lines='Built it.\nfollow-ups: none\ntdd: C:\\Users\\u\\.claude\\skills\\tdd\ncode-review: C:\\Users\\u\\.claude\\skills\\code-review\n'
{ write_summary "$plain_lines"; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } \
  | worker_log "$work/workers/impl.jsonl" ctx_impl1 implement

check "worker_transcript: the dispatch id from the brief, and an implement spec" 'ctx_impl1 true' \
  "$(worker_transcript "$work/workers/impl.jsonl" | js '`${d.dispatch} ${d.implement}`')"
check "worker_transcript: each worker_done command, with its tool" \
  'Bash: cd "L:/w/1-add" && orca orchestration send --type worker_done --subject "Done" --body-file "L:/w/1-add/.worker-done.md" --task-id task_1 --dispatch-id ctx_1 --outcome succeeded' \
  "$(worker_transcript "$work/workers/impl.jsonl" | js 'd.sends.map((s) => `${s.tool}: ${s.command}`)')"
check "worker_transcript: the .worker-done.md written before each worker_done" \
  "$(printf '%s\n' 'Built it.' 'follow-ups: none' 'tdd: C:\Users\u\.claude\skills\tdd' 'code-review: C:\Users\u\.claude\skills\code-review')" \
  "$(worker_transcript "$work/workers/impl.jsonl" | js 'd.sends.map((s) => s.summary.trimEnd())')"
# A worker may change the file with Edit before it sends the summary again.
{ write_summary 'Built it.\n'; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'
  edit_summary 'Built it.' 'Built it, and fixed the follow-up.'; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } \
  | worker_log "$work/workers/edited.jsonl" ctx_9 pr
check "worker_transcript: an Edit of .worker-done.md changes the summary sent next" \
  "$(printf '%s\n' 'Built it.' 'Built it, and fixed the follow-up.')" \
  "$(worker_transcript "$work/workers/edited.jsonl" | js 'd.sends.map((s) => s.summary.trimEnd())')"
check "worker_transcript: a PR worker's brief isn't an implement spec" 'false' \
  "$(worker_transcript "$work/workers/edited.jsonl" | js 'd.implement')"
# Orca may instead start the session with a pointer to the brief, which the
# worker reads with `orca orchestration brief` (red-after-merge-20261208T115939Z).
cat > "$work/workers/pointer.jsonl" <<'EOF'
{"type":"user","isSidechain":false,"message":{"role":"user","content":"You are a worker started by Orca. Get your task from Orca by running `orca orchestration brief --dispatch ctx_p1`, then follow it."}}
{"type":"assistant","message":{"id":"b","content":[{"type":"tool_use","id":"tb","name":"PowerShell","input":{"command":"orca orchestration brief --dispatch ctx_p1"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tb","content":"You are a dispatched worker.\nChange: build what the ticket asks. End the summary with `tdd:` and `code-review:` lines."}]}}
EOF
check "worker_transcript: an implement spec read with orchestration brief" 'ctx_p1 true' \
  "$(worker_transcript "$work/workers/pointer.jsonl" | js '`${d.dispatch} ${d.implement}`')"

# worker_done_problems: what is wrong with a worker's transcript, from
# worker_transcript's JSON on stdin, one problem per line. Every worker_done
# passes --body-file with a path ending in .worker-done.md, and no --body. An
# implement worker's summary before each one has a tdd: and a code-review:
# line, with no control character after the label.
transcript_problems() { worker_transcript "$1" | worker_done_problems; }
check "worker_done_problems: none for --body-file .worker-done.md and plain lines" '' "$(transcript_problems "$work/workers/impl.jsonl")"
{ write_summary "$plain_lines"; send_done Bash '--body "Built it."'; } | worker_log "$work/workers/body.jsonl" ctx_2 implement
{ write_summary "$plain_lines"; send_done PowerShell "--body \$body
\$body = @'
Built it.
'@"; } | worker_log "$work/workers/here-string.jsonl" ctx_2 pr
check "worker_done_problems: a command of several lines stays on one line" \
  "worker_done 1 passes no --body-file ending in .worker-done.md, and passes --body: cd \"L:/w/1-add\" && orca orchestration send --type worker_done --subject \"Done\" --body \$body\\n\$body = @'\\nBuilt it.\\n'@ --task-id task_1 --dispatch-id ctx_1 --outcome succeeded" \
  "$(transcript_problems "$work/workers/here-string.jsonl")"
check "worker_done_problems: a worker_done sent with --body" \
  'worker_done 1 passes no --body-file ending in .worker-done.md, and passes --body: cd "L:/w/1-add" && orca orchestration send --type worker_done --subject "Done" --body "Built it." --task-id task_1 --dispatch-id ctx_1 --outcome succeeded' \
  "$(transcript_problems "$work/workers/body.jsonl")"
{ write_summary 'PR opened.\n'; send_done PowerShell '--body-file "L:/w/1-add/summary.md"'; } | worker_log "$work/workers/other-file.jsonl" ctx_3 pr
check "worker_done_problems: --body-file naming another file" \
  'worker_done 1 passes no --body-file ending in .worker-done.md: cd "L:/w/1-add" && orca orchestration send --type worker_done --subject "Done" --body-file "L:/w/1-add/summary.md" --task-id task_1 --dispatch-id ctx_1 --outcome succeeded' \
  "$(transcript_problems "$work/workers/other-file.jsonl")"
{ write_summary 'Built it.\ntdd: C:\\Users\\u\\.claude\\skills\tdd\ncode-review: C:\\Users\\u\\.claude\\skills\\code-review\n'; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } \
  | worker_log "$work/workers/tab.jsonl" ctx_4 implement
check "worker_done_problems: a tab where a backslash belongs in the tdd: line" \
  'the summary before worker_done 1 has a control character in its tdd: line: "tdd: C:\\Users\\u\\.claude\\skills\tdd"' \
  "$(transcript_problems "$work/workers/tab.jsonl")"
{ write_summary 'Built it.\ntdd: C:\\Users\\u\\.claude\\skills\\tdd\n'; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } \
  | worker_log "$work/workers/no-review.jsonl" ctx_5 implement
check "worker_done_problems: an implement worker with no code-review: line" \
  'the summary before worker_done 1 has no code-review: line' "$(transcript_problems "$work/workers/no-review.jsonl")"
{ write_summary 'PR opened: https://github.com/o/r/pull/7\n'; send_done PowerShell '--body-file "L:\w\1-add\.worker-done.md"'; } \
  | worker_log "$work/workers/pr.jsonl" ctx_6 pr
check "worker_done_problems: a PR worker needs no tdd: line" '' "$(transcript_problems "$work/workers/pr.jsonl")"
# Sent back after follow-ups: the summary it sends again is checked the same
# way, the last one written before each worker_done.
{ write_summary "$plain_lines"; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'
  write_summary 'sent-back:\n- x: fixed\n'; write_summary 'sent-back:\n- x: fixed\ntdd: C:\\Users\\u\\.claude\\skills\\tdd\ncode-review: C:\\Users\u001b\\.claude\\skills\\code-review\n'
  send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } | worker_log "$work/workers/sent-back.jsonl" ctx_7 implement
check "worker_done_problems: the summary sent again after follow-ups, an escape in its code-review: line" \
  'the summary before worker_done 2 has a control character in its code-review: line: "code-review: C:\\Users\u001b\\.claude\\skills\\code-review"' \
  "$(transcript_problems "$work/workers/sent-back.jsonl")"
write_summary "$plain_lines" | worker_log "$work/workers/unsent.jsonl" ctx_8 implement
check "worker_done_problems: a worker that sent no worker_done" 'sent no worker_done' "$(transcript_problems "$work/workers/unsent.jsonl")"

# coordinator_dispatches: each dispatch id in the coordinator's event log, once, in
# order, with the agent of the worker-start call whose result names it, or
# unknown. A coordinator may filter worker-start's JSON, or keep the id in a
# variable, and then pass it to later commands.
cat > "$work/dispatches.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"w1","name":"Bash","input":{"command":"orca orchestration worker-start --worktree issue:1 --agent claude --task-title \"#1 implement\" --spec-file C:/t/1-implement.md --json"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w1","content":"{\"ok\":true,\"result\":{\"dispatchId\":\"ctx_aa1\",\"taskId\":\"task_1\",\"workspace\":\"r::L:/w/1-add\"}}"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"tool_use","id":"w2","name":"Bash","input":{"command":"orca orchestration worker-start --worktree issue:1 --agent=opencode2 --task-title \"#1 PR\" --spec-file C:/t/1-pr.md --json | jq -r .result.dispatchId"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w2","content":[{"type":"text","text":"ctx_bb2"}]}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"w3","name":"Bash","input":{"command":"d=$(orca orchestration worker-start --worktree issue:3 --agent claude --spec-file C:/t/3-fix-1.md --json | jq -r .result.dispatchId) && echo started"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w3","content":"started"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"c1","name":"Bash","input":{"command":"orca orchestration send --to dispatch:ctx_aa1 --subject x --body-file C:/t/1-follow-ups.md"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c1","content":"sent"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m5","content":[{"type":"tool_use","id":"c2","name":"Bash","input":{"command":"orca orchestration check --wait --types worker_done --timeout-ms 600000"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c2","content":"{\"messages\":[{\"type\":\"worker_done\",\"dispatchId\":\"ctx_cc3\"}]}"}]}}
EOF
check "coordinator_dispatches: a Claude Code log, worker-start's result as JSON, filtered, or kept in a variable" \
  "$(printf '%s\n' 'ctx_aa1 claude' 'ctx_bb2 opencode2' 'ctx_cc3 unknown')" "$(coordinator_dispatches < "$work/dispatches.log")"
cat > "$work/opencode-dispatches.log" <<'EOF'
{"type":"step_start","sessionID":"ses","part":{"messageID":"m1","type":"step-start"}}
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m1","type":"tool","tool":"bash","state":{"status":"completed","input":{"command":"orca orchestration worker-start --worktree issue:1 --agent claude --spec-file C:/t/1-implement.md --json"},"output":"{\"ok\":true,\"result\":{\"dispatchId\":\"ctx_dd4\",\"taskId\":\"task_4\"}}"}}}
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m1","type":"tool","tool":"bash","state":{"status":"completed","input":{"command":"orca orchestration worker-start --worktree issue:1 --agent opencode2 --spec-file C:/t/1-pr.md --json"},"output":"{\"ok\":true,\"result\":{\"dispatchId\":\"ctx_ee5\",\"taskId\":\"task_5\"}}"}}}
EOF
check "coordinator_dispatches: an OpenCode log" "$(printf '%s\n' 'ctx_dd4 claude' 'ctx_ee5 opencode2')" \
  "$(coordinator_dispatches < "$work/opencode-dispatches.log")"
check "coordinator_dispatches: nothing when the coordinator started no worker" '' "$(coordinator_dispatches < "$work/claude.log")"
# From red-after-merge-20261208T115939Z.log: one Bash call ran worker-list and
# then worker-start. Only the dispatch worker-start's JSON names as its own
# gets the agent, not each one worker-list's output names.
cat > "$work/list-and-start.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"w1","name":"Bash","input":{"command":"O=orca; \"$O\" orchestration worker-list --run run_1 --json | head -c 1500; echo; \"$O\" orchestration worker-start --worktree issue:1 --agent claude --task-title \"#1 PR\" --spec-file C:/t/1-pr.md --json"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w1","content":"{\"ok\":true,\"result\":{\"workers\":[{\"dispatchId\":\"ctx_d6c4\",\"taskId\":\"task_b\",\"state\":\"succeeded\"},{\"dispatchId\":\"ctx_0346\",\"taskId\":\"task_a\",\"state\":\"succeeded\"}],\"scope\":{\"run\":\"run_1\",\"source\":\"flag\"}}}\n\n{\"ok\":true,\"result\":{\"dispatchId\":\"ctx_9697\",\"taskId\":\"task_c\",\"runId\":\"run_1\",\"state\":\"ready\",\"agent\":\"claude\",\"mode\":\"terminal\"}}"}]}}
EOF
check "coordinator_dispatches: worker-start's agent goes to the dispatch in its own JSON, not to worker-list's" \
  "$(printf '%s\n' 'ctx_d6c4 unknown' 'ctx_0346 unknown' 'ctx_9697 claude')" "$(coordinator_dispatches < "$work/list-and-start.log")"
# From the same log: a send to a worker that had finished makes Orca reopen
# its session under a new dispatch, whose line names the first dispatch of
# that session third.
{ cat <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m0","content":[{"type":"tool_use","id":"s1","name":"Bash","input":{"command":"orca orchestration worker-start --worktree issue:1 --agent claude --task-title \"#1 implement\" --spec-file C:/t/1-implement.md --json"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"s1","content":"{\"ok\":true,\"result\":{\"dispatchId\":\"ctx_0346\",\"taskId\":\"task_a\",\"runId\":\"run_1\",\"state\":\"ready\",\"agent\":\"claude\"}}"}]}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m0b","content":[{"type":"tool_use","id":"r1","name":"Bash","input":{"command":"orca orchestration send --to dispatch:ctx_0346 --subject \"Follow-ups in your diff\" --body-file C:/t/1-follow-ups.md"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r1","content":"delivery=reopened followUpOf=ctx_0346 dispatchId=ctx_d6c4 taskId=task_b runId=run_1 state=ready agent=claude terminal=term_2 workspace=r::L:/w/1-add\nNext: Orca wakes you when workers report; end your turn when you're done.","is_error":false}]}}
EOF
  cat "$work/list-and-start.log"; } > "$work/reopened.log"
check "coordinator_dispatches: a dispatch Orca reopened a session under for a send, with the session's first dispatch" \
  "$(printf '%s\n' 'ctx_0346 claude' 'ctx_d6c4 unknown ctx_0346' 'ctx_9697 claude')" "$(coordinator_dispatches < "$work/reopened.log")"
# send --json gives the same as JSON, with a dispatchId and a taskId as
# worker-start's has (order-20261207T225644Z.log); worker-start in the same
# call still gives its agent only to its own dispatch.
{ head -2 "$work/reopened.log"; cat <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m0b","content":[{"type":"tool_use","id":"r1","name":"Bash","input":{"command":"orca orchestration send --to dispatch:ctx_0346 --subject \"Follow-ups in your diff\" --body-file C:/t/1-follow-ups.md --json; orca orchestration worker-start --worktree issue:2 --agent claude --spec-file C:/t/2-implement.md --json"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r1","content":"{\"ok\":true,\"result\":{\"delivery\":\"reopened\",\"followUpOf\":\"ctx_0346\",\"dispatchId\":\"ctx_8761\",\"taskId\":\"task_b\",\"runId\":\"run_1\",\"state\":\"ready\",\"agent\":\"claude\"}}\n{\"ok\":true,\"result\":{\"dispatchId\":\"ctx_aa9\",\"taskId\":\"task_c\",\"runId\":\"run_1\",\"state\":\"ready\",\"agent\":\"claude\"}}"}]}}
EOF
} > "$work/reopened-json.log"
check "coordinator_dispatches: a dispatch Orca reopened for a send --json, beside a worker-start" \
  "$(printf '%s\n' 'ctx_0346 claude' 'ctx_8761 unknown ctx_0346' 'ctx_aa9 claude')" "$(coordinator_dispatches < "$work/reopened-json.log")"
# A send to a reopened dispatch that has finished again reopens it once more,
# still in the session of the first dispatch, which is the one named.
{ cat "$work/reopened.log"; cat <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m9","content":[{"type":"tool_use","id":"r2","name":"Bash","input":{"command":"orca orchestration send --to dispatch:ctx_d6c4 --subject \"More follow-ups\" --body-file C:/t/1-follow-ups-2.md"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r2","content":"delivery=reopened followUpOf=ctx_d6c4 dispatchId=ctx_e7f5 taskId=task_d state=ready agent=claude"}]}}
EOF
} > "$work/reopened-twice.log"
check "coordinator_dispatches: a dispatch reopened twice names the first dispatch" \
  "$(printf '%s\n' 'ctx_0346 claude' 'ctx_d6c4 unknown ctx_0346' 'ctx_9697 claude' 'ctx_e7f5 unknown ctx_0346')" \
  "$(coordinator_dispatches < "$work/reopened-twice.log")"
{ cat "$work/opencode-dispatches.log"; cat <<'EOF'
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m2","type":"tool","tool":"bash","state":{"status":"completed","input":{"command":"orca orchestration send --to dispatch:ctx_dd4 --subject x --body-file C:/t/1-follow-ups.md"},"output":"delivery=reopened followUpOf=ctx_dd4 dispatchId=ctx_ff7 taskId=task_7 state=ready agent=claude\n"}}}
EOF
} > "$work/opencode-reopened.log"
check "coordinator_dispatches: a dispatch Orca reopened, in an OpenCode log" \
  "$(printf '%s\n' 'ctx_dd4 claude' 'ctx_ee5 opencode2' 'ctx_ff7 unknown ctx_dd4')" "$(coordinator_dispatches < "$work/opencode-reopened.log")"

# find_worker_transcripts: the transcripts of a dispatch, in any folder under
# Claude Code's projects folder: each .jsonl modified since the run started
# whose brief holds the dispatch id. Orca reuses a worktree's folder name with
# -2, -3… suffixes, so one projects folder holds many runs' transcripts.
projects=$work/projects
since=2024-01-01T00:00:00Z
{ write_summary "$plain_lines"; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } | worker_log "$projects/L--w-1-add/old-run.jsonl" ctx_aa1 implement
touch -d '2020-01-01T00:00:00Z' "$projects/L--w-1-add/old-run.jsonl"
cp "$work/workers/impl.jsonl" "$projects/L--w-1-add/other-dispatch.jsonl"
{ write_summary "$plain_lines"; send_done Bash '--body-file "L:/w/1-add-2/.worker-done.md"'; } | worker_log "$projects/L--w-1-add-2/this-run.jsonl" ctx_aa1 implement
# A subagent's transcript, a folder deeper, isn't a worker's.
mkdir -p "$projects/L--w-1-add-2/this-run/subagents"
cp "$projects/L--w-1-add-2/this-run.jsonl" "$projects/L--w-1-add-2/this-run/subagents/agent-1.jsonl"
check "find_worker_transcripts: the one with the dispatch id, modified since the run started" \
  "$(native_path "$projects/L--w-1-add-2/this-run.jsonl")" "$(find_worker_transcripts "$projects" "$since" ctx_aa1)"
check "find_worker_transcripts: nothing for a dispatch no transcript has" '' "$(find_worker_transcripts "$projects" "$since" ctx_zz9)"
check "find_worker_transcripts: a dispatch id isn't the start of a longer one" '' "$(find_worker_transcripts "$projects" "$since" ctx_aa)"

# check_workers: run.sh's checks of the workers' transcripts, for each
# dispatch in the coordinator's event log. A worker whose agent isn't claude
# is skipped, a Claude Code worker with no transcript fails, and so does one
# whose transcript has a problem. Prints ok, skip and FAIL lines, stderr in
# line with stdout, and its exit status.
check_workers_out() {
  local status=0
  check_workers "$@" 2>&1 || status=$?
  echo "exit $status"
}
grep -v 'ctx_cc3' "$work/dispatches.log" > "$work/two-dispatches.log"
check "check_workers: ok for a Claude Code worker, skip for an OpenCode one" \
  "$(printf '%s\n' \
    "ok    worker ctx_aa1 sent 1 worker_done from .worker-done.md, with plain tdd: and code-review: lines ($(native_path "$projects/L--w-1-add-2/this-run.jsonl"))" \
    "skip  worker ctx_bb2: its agent is opencode2, and run.sh reads Claude Code workers' transcripts only" \
    'exit 0')" \
  "$(check_workers_out "$work/two-dispatches.log" "$projects" "$since")"
mkdir -p "$projects/L--w-3-fix"
sed 's/ctx_2/ctx_cc3/' "$work/workers/body.jsonl" > "$projects/L--w-3-fix/body.jsonl"
check "check_workers: a dispatch whose agent is unknown is checked when it has a transcript" \
  "$(printf '%s\n' \
    "FAIL  worker ctx_cc3 ($(native_path "$projects/L--w-3-fix/body.jsonl")): worker_done 1 passes no --body-file ending in .worker-done.md, and passes --body: cd \"L:/w/1-add\" && orca orchestration send --type worker_done --subject \"Done\" --body \"Built it.\" --task-id task_1 --dispatch-id ctx_1 --outcome succeeded" \
    'exit 1')" \
  "$(check_workers_out "$work/dispatches.log" "$projects" "$since" | grep -v 'ctx_aa1\|ctx_bb2')"
rm "$projects/L--w-3-fix/body.jsonl"
check "check_workers: a dispatch whose agent is unknown, with no transcript, is skipped" \
  "skip  worker ctx_cc3: no worker-start result names its agent, and no transcript has its id" \
  "$(check_workers_out "$work/dispatches.log" "$projects" "$since" | grep 'ctx_cc3')"
sed 's/ctx_aa1/ctx_ff6/g' "$work/two-dispatches.log" > "$work/no-transcript.log"
check "check_workers: a Claude Code worker with no transcript fails" \
  "$(printf '%s\n' \
    "FAIL  worker ctx_ff6: its agent is claude, and no transcript under $(native_path "$projects") modified since $since has its id in its brief" \
    "skip  worker ctx_bb2: its agent is opencode2, and run.sh reads Claude Code workers' transcripts only" \
    'exit 1')" \
  "$(check_workers_out "$work/no-transcript.log" "$projects" "$since")"
# A transcript workers.mjs can't read fails, rather than passing with no
# worker_done counted.
check "check_workers: a transcript that can't be read fails" \
  "$(printf '%s\n' \
    "FAIL  worker ctx_aa1 ($(native_path "$projects/L--w-1-add-2/this-run.jsonl")): couldn't read its transcript" \
    "skip  worker ctx_bb2: its agent is opencode2, and run.sh reads Claude Code workers' transcripts only" \
    'exit 1')" \
  "$(worker_transcript() { return 1; }; check_workers_out "$work/two-dispatches.log" "$projects" "$since")"
# A reopened dispatch runs in the session of the dispatch it reopens, so its
# worker_done is in that dispatch's transcript, whose brief holds that
# dispatch's id, never its own.
{ write_summary "$plain_lines"; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'
  write_summary "$plain_lines"; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } \
  | worker_log "$projects/L--w-1-add-4/implement.jsonl" ctx_0346 implement
{ write_summary 'PR opened.\n'; send_done Bash '--body-file "L:/w/1-add/.worker-done.md"'; } \
  | worker_log "$projects/L--w-1-add-4/pr.jsonl" ctx_9697 pr
check "check_workers: a reopened dispatch is skipped, and the transcript of the dispatch it reopens checked" \
  "$(printf '%s\n' \
    "ok    worker ctx_0346 sent 2 worker_done from .worker-done.md, with plain tdd: and code-review: lines ($(native_path "$projects/L--w-1-add-4/implement.jsonl"))" \
    "skip  worker ctx_d6c4: Orca reopened ctx_0346's session under it for a send, so ctx_0346's transcript holds its worker_done" \
    "ok    worker ctx_9697 sent 1 worker_done from .worker-done.md ($(native_path "$projects/L--w-1-add-4/pr.jsonl"))" \
    'exit 0')" \
  "$(check_workers_out "$work/reopened.log" "$projects" "$since")"
check "check_workers: nothing to check when the coordinator started no worker" 'exit 0' \
  "$(check_workers_out "$work/claude.log" "$projects" "$since")"

# check_worker_reads: the coordinator takes an implement worker's tdd: and
# code-review: lines from its summary, so a worker-read of an implement
# worker's dispatch fails the run, and one of a PR or fix worker's passes.
# Prints the exit status of the check of the log <log> with one more Bash
# command at its end, <command>, given as the text of a JSON string, after its
# ok, skip and FAIL lines, stderr in line with stdout.
worker_reads_out() {
  local log=$1 command=$2 status=0
  { cat "$log"; printf '{"type":"assistant","parent_tool_use_id":null,"message":{"id":"mr","content":[{"type":"tool_use","id":"tr","name":"Bash","input":{"command":"%s"}}]}}\n' "$command"; } > "$work/reads.log"
  check_worker_reads "$work/reads.log" "$projects" "$since" 2>&1 || status=$?
  echo "exit $status"
}
implement_file=$(native_path "$projects/L--w-1-add-4/implement.jsonl")
# From red-base-go-on-20261223T102846Z.log: the coordinator reads the PR
# worker's output to see who pushed a commit it doesn't know.
check "check_worker_reads: a PR worker's output passes" \
  "$(printf '%s\n' "ok    worker-read of ctx_9697, not an implement worker's" 'exit 0')" \
  "$(worker_reads_out "$work/reopened.log" "orca orchestration worker-read --dispatch ctx_9697 --limit 3000 --json | grep -oE '.{200}(37bfc51|git push).{200}' | head -20")"
check "check_worker_reads: an implement worker's output fails" \
  "$(printf '%s\n' "FAIL  worker-read of ctx_0346, an implement worker's ($implement_file): orca orchestration worker-read --limit 3000 --dispatch=\"ctx_0346\" --json" 'exit 1')" \
  "$(worker_reads_out "$work/reopened.log" 'orca orchestration worker-read --limit 3000 --dispatch=\"ctx_0346\" --json')"
# The dispatch Orca reopened the implement worker's session under is that
# worker's too, though no brief holds its id.
check "check_worker_reads: a reopened dispatch of an implement worker fails" \
  "$(printf '%s\n' "FAIL  worker-read of ctx_d6c4, an implement worker's ($implement_file): orca orchestration worker-read --dispatch ctx_d6c4 --json" 'exit 1')" \
  "$(worker_reads_out "$work/reopened.log" 'orca orchestration worker-read --dispatch ctx_d6c4 --json')"
# Another id in the same call isn't the one it read.
check "check_worker_reads: a call that hides the dispatch id is skipped, and says so" \
  "$(printf '%s\n' "skip  worker-read of a dispatch the call hides, so it may be an implement worker's: d=\$(cat C:/t/id)\\norca orchestration worker-read --dispatch \"\$d\" --json; orca orchestration worker-release --dispatch ctx_9697" 'exit 0')" \
  "$(worker_reads_out "$work/reopened.log" 'd=$(cat C:/t/id)\norca orchestration worker-read --dispatch \"$d\" --json; orca orchestration worker-release --dispatch ctx_9697')"
check "check_worker_reads: each worker-read of a call is checked, its flags on another line too" \
  "$(printf '%s\n' "ok    worker-read of ctx_9697, not an implement worker's" \
    "FAIL  worker-read of ctx_0346, an implement worker's ($implement_file): orca orchestration worker-read --dispatch ctx_9697; orca orchestration worker-read \\\\n  --dispatch ctx_0346" 'exit 1')" \
  "$(worker_reads_out "$work/reopened.log" 'orca orchestration worker-read --dispatch ctx_9697; orca orchestration worker-read \\\n  --dispatch ctx_0346')"
# orca takes a flag before the subcommand, and a variable can hold the words
# before it.
for call in 'orca orchestration --json worker-read' 'o=\"orca orchestration\"; $o worker-read' 'orca orchestration worker-read 2>&1'; do
  check "check_worker_reads: an implement worker's output fails, read with $call" \
    "$(printf '%s\n' "FAIL  worker-read of ctx_0346, an implement worker's ($implement_file): ${call//\\/} --dispatch ctx_0346" 'exit 1')" \
    "$(worker_reads_out "$work/reopened.log" "$call --dispatch ctx_0346")"
done
check "check_worker_reads: PowerShell arguments in an array are skipped, and say so" \
  "$(printf '%s\n' "skip  worker-read of a dispatch the call hides, so it may be an implement worker's: \$a = @('orchestration','worker-read','--dispatch','ctx_0346'); & orca @a" 'exit 0')" \
  "$(worker_reads_out "$work/reopened.log" "\$a = @('orchestration','worker-read','--dispatch','ctx_0346'); & orca @a")"
check "check_worker_reads: a file named after worker-read is no call" 'exit 0' \
  "$(worker_reads_out "$work/reopened.log" 'cat C:/t/worker-read.json C:/t/1-worker-read')"
# Nothing tells the role of a worker with no transcript, such as an OpenCode
# one.
check "check_worker_reads: a worker with no transcript is skipped, and says so" \
  "$(printf '%s\n' "skip  worker-read of ctx_bb2, which has no Claude Code transcript, so it may be an implement worker's: orca orchestration worker-read --dispatch ctx_bb2 --json" 'exit 0')" \
  "$(worker_reads_out "$work/two-dispatches.log" 'orca orchestration worker-read --dispatch ctx_bb2 --json')"
check "check_worker_reads: a transcript that can't be read fails" \
  "$(printf '%s\n' "FAIL  worker-read of ctx_9697 ($(native_path "$projects/L--w-1-add-4/pr.jsonl")): couldn't read its transcript" 'exit 1')" \
  "$(worker_transcript() { return 1; }; worker_reads_out "$work/reopened.log" 'orca orchestration worker-read --dispatch ctx_9697')"
check "check_worker_reads: worker-read --help reads no output" 'exit 0' \
  "$(worker_reads_out "$work/reopened.log" 'orca orchestration worker-read --help')"
{ cat "$work/opencode-dispatches.log"; cat <<'EOF'
{"type":"tool_use","sessionID":"ses","part":{"messageID":"m2","type":"tool","tool":"bash","state":{"status":"completed","input":{"command":"orca orchestration worker-read --dispatch ctx_0346 --json"},"output":"{}"}}}
EOF
} > "$work/opencode-read.log"
check "check_worker_reads: an implement worker's output, in an OpenCode log, fails" \
  "$(printf '%s\n' "FAIL  worker-read of ctx_0346, an implement worker's ($implement_file): orca orchestration worker-read --dispatch ctx_0346 --json" 'exit 1')" \
  "$(check_worker_reads "$work/opencode-read.log" "$projects" "$since" 2>&1; echo "exit $?")"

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

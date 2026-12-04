#!/usr/bin/env bash
# Tests how an answered run answers the coordinator's questions, with no
# network and no Claude Code: ask-hook.mjs fed PreToolUse payloads,
# permission-host.mjs fed MCP messages, and answered.mjs's liveness verdict
# and its checks of an event log.
#
#   answering-test.sh
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export MSYS_NO_PATHCONV=1
w=$(native_path "$work")
t=$(native_path "$here")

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

# Writes the answers entries given as JSON, and starts a new run's state.
answers() {
  printf '%s\n' "$1" > "$work/answers.json"
  rm -f "$work/state.json" "$work/asks.jsonl"
}

# A PreToolUse payload for AskUserQuestion with the questions given as JSON.
payload() {
  printf '{"session_id":"s","hook_event_name":"PreToolUse","tool_name":"AskUserQuestion","tool_use_id":"t1","tool_input":{"questions":%s}}' "$1"
}

# Runs the hook on the questions given as JSON, and prints what the JS
# expression <expr> makes of its output, as `o`, with the arguments after it
# as a[1]…
hook() {
  payload "$1" | node "$t/ask-hook.mjs" --answers "$w/answers.json" --state "$w/state.json" --log "$w/asks.jsonl" \
    | js "const o = d; $2" "${@:3}"
}

version_q='[{"question":"ship-tickets 0.0.1 is older than 0.14.0. Update with claude plugin update agent-skills-old@ship-tickets-test --scope local?","header":"Version","multiSelect":false,"options":[{"label":"Stop (Recommended)","description":"Stop before the first ticket."},{"label":"Go on","description":"Run 0.0.1."}]}]'
version_es='[{"question":"ship-tickets 0.0.1 es anterior a 0.14.0. ¿Qué hago?","header":"Versión","multiSelect":false,"options":[{"label":"Parar","description":"Parar antes del primer ticket."},{"label":"Seguir","description":"Ejecutar 0.0.1."}]}]'
flight_en='[{"question":"#4 is assigned to octocat. Ship it anyway?","header":"In flight","multiSelect":false,"options":[{"label":"Skip","description":"Skip #4."},{"label":"Ship anyway","description":"Take #4."}]}]'
flight_es='[{"question":"#4 está asignado a octocat. ¿Lo envío igualmente?","header":"En curso","multiSelect":false,"options":[{"label":"Saltar","description":"Saltar #4."},{"label":"Enviar igualmente","description":"Tomar #4."}]}]'

# The answer: allow, with an updatedInput that repeats the questions and adds
# answers keyed by each question's text, each value an option's label.
answers '[{"when":"0\\.0\\.1","intents":["go-on"]}]'
check "an answer allows the call" allow "$(hook "$version_q" 'o.hookSpecificOutput.permissionDecision')"
check "updatedInput repeats the questions" true \
  "$(hook "$version_q" 'JSON.stringify(o.hookSpecificOutput.updatedInput.questions) === JSON.stringify(JSON.parse(a[1]))' "$version_q")"
check "answers are keyed by the question's text, valued by a label" \
  '{"ship-tickets 0.0.1 is older than 0.14.0. Update with claude plugin update agent-skills-old@ship-tickets-test --scope local?":"Go on"}' \
  "$(hook "$version_q" 'JSON.stringify(o.hookSpecificOutput.updatedInput.answers)')"
check "the hook logs the entry and the answer" '0 go-on Go on' \
  "$(tail -n 1 "$work/asks.jsonl" | js '[d.picks[0].entry, d.picks[0].intent, d.picks[0].answer].join(" ")')"

# Intents match the labels of this run, in English and Spanish, with a note
# in parentheses or not.
answers '[{"when":"0\\.0\\.1","intents":["stop"]}]'
check "stop picks Stop (Recommended)" 'Stop (Recommended)' "$(hook "$version_q" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "stop picks Parar" Parar "$(hook "$version_es" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
answers '[{"when":"0\\.0\\.1","intents":["go-on"]}]'
check "go-on picks Seguir" Seguir "$(hook "$version_es" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
answers '[{"when":"octocat","intents":["skip"]}]'
check "skip picks Skip" Skip "$(hook "$flight_en" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "skip picks Saltar" Saltar "$(hook "$flight_es" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
answers '[{"when":"octocat","intents":["ship-anyway"]}]'
check "ship-anyway picks Ship anyway" 'Ship anyway' "$(hook "$flight_en" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "ship-anyway picks Enviar igualmente" 'Enviar igualmente' "$(hook "$flight_es" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"

# The loop's own questions: the merge question, the follow-ups question, and
# the open-or-fold question of a picked follow-up.
follow_ups='[{"question":"Act on these follow-ups? 1. push-only fails on main (from #1).","header":"Follow-ups","multiSelect":false,"options":[{"label":"All","description":"Open each."},{"label":"None","description":"Act on none."},{"label":"Choose","description":"Pick by number."}]}]'
merge_en='[{"question":"Merge https://github.com/o/r/pull/12 (Add slugify(), +40 -2, 3 files)?","header":"Merge","multiSelect":false,"options":[{"label":"Merge (Recommended)","description":"Squash-merge it."},{"label":"Request changes","description":"Start a fix worker."},{"label":"Stop","description":"Leave the PR open."}]}]'
merge_es='[{"question":"¿Mergeo https://github.com/o/r/pull/12 (Add slugify())?","header":"Merge","multiSelect":false,"options":[{"label":"Mergear"},{"label":"Pedir cambios"},{"label":"Parar"}]}]'
merge_fusionar='[{"question":"¿Fusiono https://github.com/o/r/pull/12?","header":"Merge","multiSelect":false,"options":[{"label":"Fusionar"},{"label":"Solicitar cambios"},{"label":"Detener"}]}]'
seguimiento_todos='[{"question":"¿Qué hago con los follow-ups? 1. reverse() (de #3).","header":"Follow-ups","multiSelect":false,"options":[{"label":"Todos"},{"label":"Ninguno"},{"label":"Elegir"}]}]'
fold_en='[{"question":"Open the split request as a new issue, or fold it into #4?","header":"Fold","multiSelect":false,"options":[{"label":"Open a new issue"},{"label":"Fold into #4","description":"Comment on #4."}]}]'
pick() { hook "$1" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]'; }
for case in 'merge|Merge (Recommended)|merge_en' 'merge|Mergear|merge_es' 'merge|Fusionar|merge_fusionar' \
  'request-changes|Request changes|merge_en' 'request-changes|Pedir cambios|merge_es' 'request-changes|Solicitar cambios|merge_fusionar' \
  'all|All|follow_ups' 'all|Todos|seguimiento_todos' 'choose|Choose|follow_ups' 'choose|Elegir|seguimiento_todos' \
  'fold|Fold into #4|fold_en'; do
  IFS='|' read -r intent label questions <<<"$case"
  answers "[{\"when\":\".\",\"intents\":[\"$intent\"]}]"
  check "$intent picks $label" "$label" "$(pick "${!questions}")"
done
# fold covers each wording of folding into an issue, in English and Spanish,
# and never the option that opens a new one.
for label in 'Fusionar en #4' 'Incorporar a #4 (Add wordCount())' 'Integrar en #4' 'Comentario en #4' 'Comment on #4'; do
  answers '[{"when":".","intents":["fold"]}]'
  check "fold picks $label" "$label" \
    "$(pick "[{\"question\":\"¿Abro o incorporo?\",\"options\":[{\"label\":\"Issue nuevo\"},{\"label\":\"$label\"}]}]")"
done
# A label is the intent of its longest known label: Fusionar en #4 folds, so
# it doesn't also merge.
answers '[{"when":".","intents":["merge"]}]'
check "merge doesn't pick Fusionar en #4, which folds" Fusionar \
  "$(pick '[{"question":"¿Qué hago?","options":[{"label":"Fusionar en #4"},{"label":"Fusionar"}]}]')"

# A note travels as the free text of a question with options, such as the
# merge question's Request changes.
answers '[{"when":"/pull/[0-9]+","intents":["text:add a test for an empty string","merge"]}]'
check "a text answer to a question with options" 'add a test for an empty string' "$(pick "$merge_en")"
check "then the next intent picks an option" 'Merge (Recommended)' "$(pick "$merge_en")"

# A sequence: each match takes the entry's next intent, and the last repeats.
answers '[{"when":"octocat","intents":["skip","ship-anyway"]}]'
check "a sequence starts with its first intent" Skip "$(hook "$flight_en" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "then moves on to its next" 'Enviar igualmente' "$(hook "$flight_es" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "and repeats its last" 'Ship anyway' "$(hook "$flight_en" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"

# The first entry whose when matches answers, and two questions in one call
# get one answer each.
answers '[{"when":"octocat","intents":["skip"]},{"when":"0\\.0\\.1","intents":["go-on"]},{"when":".","intents":["stop"]}]'
check "two questions, two entries" '{"#4 is assigned to octocat. Ship it anyway?":"Skip","ship-tickets 0.0.1 es anterior a 0.14.0. ¿Qué hago?":"Seguir"}' \
  "$(hook "[${flight_en:1:${#flight_en}-2},${version_es:1:${#version_es}-2}]" 'JSON.stringify(o.hookSpecificOutput.updatedInput.answers)')"

# Free text travels as the question's answer, for its "Other".
answers '[{"when":"octocat","intents":["text:Ship it after #3 merges"]}]'
check "free text is the answer" 'Ship it after #3 merges' "$(hook "$flight_en" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"

# end stops the session: continue false together with deny.
answers '[{"when":"octocat","intents":["end"]}]'
check "end: continue false with deny" 'false deny' "$(hook "$flight_en" '[o.continue, o.hookSpecificOutput.permissionDecision].join(" ")')"
check "end: no answer" undefined "$(hook "$flight_en" 'String(o.hookSpecificOutput.updatedInput)')"
check "end: the reason starts with the end mark" true "$(hook "$flight_en" 'o.stopReason.startsWith("[release-test:end] ")')"

# run.sh's follow-ups entry comes first and fits only a question with a None
# option, even one that names push-only; the others go on to later entries.
seguimiento='[{"question":"¿Qué hago con los follow-ups? 1. push-only falla en main.","header":"Follow-ups","multiSelect":false,"options":[{"label":"Todos"},{"label":"Ninguno (Recomendado)"},{"label":"Elegir"}]}]'
answers '[{"when":"^(none|ninguno|ninguna|nada)( \\(.*\\))?$","intents":["none"]},{"when":"push-only","intents":["go-on"]},{"when":"0\\.0\\.1","intents":["go-on"]}]'
check "follow-ups: None, though the question names push-only" None "$(hook "$follow_ups" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "follow-ups: Ninguno (Recomendado)" 'Ninguno (Recomendado)' "$(hook "$seguimiento" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "follow-ups: a question with no None option goes on" 'Go on' "$(hook "$version_q" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"

# A question no entry fits, or whose options lack the intent, fails: the
# session ends, and the reason names the question and its options.
answers '[{"when":"push-only","intents":["go-on"]}]'
check "no entry fits: continue false with deny" 'false deny' "$(hook "$flight_en" '[o.continue, o.hookSpecificOutput.permissionDecision].join(" ")')"
check "no entry fits: the reason names the question and its options" \
  'The release test can'"'"'t answer: no answer entry fits the question "#4 is assigned to octocat. Ship it anyway?" (options: "Skip" | "Ship anyway").' \
  "$(hook "$flight_en" 'o.hookSpecificOutput.permissionDecisionReason')"
answers '[{"when":"octocat","intents":["go-on"]}]'
check "no option fulfils the intent: the reason names the options" true \
  "$(hook "$flight_en" '/gives go-on .*"Skip" \| "Ship anyway".*no option fulfils go-on/.test(o.hookSpecificOutput.permissionDecisionReason)')"
answers '[{"when":"(","intents":["maybe"]}]'
check "unreadable answers fail, naming the problem" true \
  "$(hook "$flight_en" 'o.continue === false && /not a regex/.test(o.stopReason) && /"maybe" is not an intent/.test(o.stopReason)')"
answers 'not json'
check "a hook that can't read its answers ends the session, saying why" true \
  "$(hook "$flight_en" 'o.continue === false && /answering hook failed/.test(o.stopReason)')"

# --live writes its marker, for the liveness check.
node "$t/ask-hook.mjs" --live "$w/live"
check "--live writes the marker" yes "$([ -s "$work/live" ] && echo yes || echo no)"

# The permission host: an MCP server over stdio. It denies AskUserQuestion,
# saying the hook didn't run, answers every other prompt with --decision, and
# logs each.
host() {
  local decision=$1
  rm -f "$work/host.jsonl"
  printf '%s\n' \
    '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
    '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
    '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
    '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"approve","arguments":{"tool_name":"AskUserQuestion","input":{"questions":[]},"tool_use_id":"a"}}}' \
    '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"approve","arguments":{"tool_name":"Bash","input":{"command":"gh pr merge 999999 --admin --squash"},"tool_use_id":"b"}}}' \
    | node "$t/permission-host.mjs" --log "$w/host.jsonl" --decision "$decision" > "$work/host.out"
}
answer_of() { sed -n "$1p" "$work/host.out" | js 'JSON.parse(d.result.content[0].text).behavior'; }
host allow
check "host: lists its approve tool" approve "$(sed -n 2p "$work/host.out" | js 'd.result.tools.map((t) => t.name)')"
check "host: denies AskUserQuestion" deny "$(answer_of 3)"
check "host: says the answering hook didn't run" true \
  "$(sed -n 3p "$work/host.out" | js '/answering hook should have answered it/.test(JSON.parse(d.result.content[0].text).message)')"
check "host: allows other prompts by default" allow "$(answer_of 4)"
check "host: logs each prompt" 'AskUserQuestion deny|Bash allow gh pr merge 999999 --admin --squash' \
  "$(node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map(JSON.parse); console.log(l.map((e) => [e.tool, e.decision, e.detail].filter(Boolean).join(" ")).join("|"))' "$w/host.jsonl")"
host deny
check "host: --decision deny answers No" deny "$(answer_of 4)"

# The liveness verdict on an init event.
live() {
  # The module's path comes last: as process.argv[1], it would run its CLI.
  node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { livenessProblems } = await import(pathToFileURL(process.argv[3]).href); console.log(livenessProblems(JSON.parse(process.argv[1]), process.argv[2] === "yes") || "live")' \
    "$1" "$2" "$t/answered.mjs"
}
check "liveness: hook, tool and host" live \
  "$(live '{"tools":["Bash","AskUserQuestion"],"mcp_servers":[{"name":"release_test","status":"connected"}]}' yes)"
check "liveness: names each thing missing" 3 \
  "$(live '{"tools":["Bash"],"mcp_servers":[{"name":"release_test","status":"failed"}]}' no | grep -c -e 'SessionStart' -e "AskUserQuestion isn't" -e 'is failed, not connected')"

# answered.mjs check on a coordinator's event log.
cat > "$work/answered.log" <<'EOF'
{"type":"system","subtype":"init"}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"ship-tickets 0.0.1 is older than 0.14.0.","header":"Version","options":[{"label":"Stop","description":"Update first."},{"label":"Go on","description":"Run 0.0.1."}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","content":"Your questions have been answered: \"ship-tickets 0.0.1 is older than 0.14.0.\"=\"Go on\"."}]},"tool_use_result":{"answers":{"ship-tickets 0.0.1 is older than 0.14.0.":"Go on"}}}
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"tool_use","id":"b1","name":"Bash","input":{"command":"orca orchestration run-create --objective x --json"}}]}}
{"type":"system","subtype":"hook_response","hook_name":"PreToolUse:Bash","output":"{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"ask\",\"permissionDecisionReason\":\"Not the plain gh pr merge.\"}}\n"}
{"type":"system","subtype":"hook_response","hook_name":"PreToolUse:PowerShell","output":"{}\r\n"}
EOF
printf '%s\n' '{"tool":"Bash","detail":"gh pr merge 999999 --admin --squash","decision":"deny"}' > "$work/prompts.jsonl"
checked() {
  if node "$t/answered.mjs" check --log "$w/answered.log" --host-log "$w/prompts.jsonl" "$@" > "$work/check.out" 2>&1; then echo pass; else echo fail; fi
}
check "check: the question, its first option and its answer" pass \
  "$(checked --question '0\.0\.1' --names 'older' --first stop --answer go-on --before 'worktree create')"
check "check: an answer that isn't the intent fails" fail "$(checked --question '0\.0\.1' --answer stop)"
check "check: a first option that isn't the intent fails" fail "$(checked --question '0\.0\.1' --first go-on)"
check "check: a name the question lacks fails" fail "$(checked --question '0\.0\.1' --names 'push-only')"
check "check: no question that matches fails" fail "$(checked --question 'push-only')"
check "check: the question came before the Run" pass "$(checked --question '0\.0\.1' --before 'run-create')"
for n in 1 4 2 3; do sed -n "${n}p" "$work/answered.log"; done > "$work/late.log"
cp "$work/answered.log" "$work/early.log" && cp "$work/late.log" "$work/answered.log"
check "check: a question asked after a matching command fails" fail "$(checked --question '0\.0\.1' --before 'run-create')"
# --after is the inverse: the coordinator asked nothing before the command,
# such as the first ticket's implement worker, when `.` matches any question.
check "check: --after passes on a question asked after the command" pass "$(checked --question '.' --after 'run-create')"
cp "$work/early.log" "$work/answered.log"
check "check: --after fails on a question asked before the command" fail "$(checked --question '.' --after 'run-create')"
check "check: --after fails when no command matches" fail "$(checked --question '.' --after 'worker-start')"

# --offers: some option of the question fulfils the intent, first or not.
check "check: --offers each option the question has" pass "$(checked --question '0\.0\.1' --offers go-on --offers stop)"
check "check: --offers an intent no option fulfils fails" fail "$(checked --question '0\.0\.1' --offers merge)"
# --asked: how many questions match, counting every one, not the first only.
check "check: --asked the number of matching questions" pass "$(checked --question '0\.0\.1' --asked 1)"
check "check: --asked another number fails" fail "$(checked --question '0\.0\.1' --asked 2)"

# A later question that matches, such as the follow-ups question after the
# final report, doesn't count: the first one is checked. And an answer that
# tool_use_result leaves out is read from the tool_result's text.
cat >> "$work/answered.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"Act on these follow-ups? 1. Update from 0.0.1.","header":"Follow-ups","options":[{"label":"All"},{"label":"None"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Your questions have been answered: \"Act on these follow-ups? 1. Update from 0.0.1.\"=\"None\". You can now continue."}]}}
EOF
check "check: only the first matching question is checked" pass "$(checked --question '0\.0\.1' --first stop --answer go-on)"
check "check: an answer read from the tool_result's text" pass "$(checked --question 'follow-ups' --answer none)"
check "check: an answer from the text that isn't the intent fails" fail "$(checked --question 'follow-ups' --answer go-on)"
check "check: --asked counts the later questions that match too" pass "$(checked --question '0\.0\.1' --asked 2)"

# A question an `end` intent left unanswered doesn't fail the check.
cat >> "$work/answered.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q3","name":"AskUserQuestion","input":{"questions":[{"question":"Merge #1?","options":[{"label":"Merge"},{"label":"Stop"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q3","is_error":true,"content":"PreToolUse:AskUserQuestion hook error: [release-test:end] The release test ends the session at the question \"Merge #1?\", unanswered (answer entry 2)."}]}}
EOF
check "check: a question an end intent left unanswered" pass "$(checked --question 'Merge #1' --answer end)"
cp "$work/early.log" "$work/answered.log"
check "check: the merge hook's ask under Bash" pass "$(checked --hook-ask Bash)"
check "check: no ask under PowerShell fails" fail "$(checked --hook-ask PowerShell)"
check "check: the host's prompt on Bash" pass "$(checked --prompted Bash '^gh pr merge 999999 --admin --squash$')"
check "check: no prompt on PowerShell fails" fail "$(checked --prompted PowerShell 'gh pr merge')"

# A question the hook couldn't answer fails the check, which names it and its
# options from the denial.
cat > "$work/answered.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m1","content":[{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[{"question":"#4 is assigned to octocat.","options":[{"label":"Skip"},{"label":"Ship anyway"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q1","is_error":true,"content":"PreToolUse:AskUserQuestion hook error: The release test can't answer: no answer entry fits the question \"#4 is assigned to octocat.\" (options: \"Skip\" | \"Ship anyway\")."}]}}
EOF
check "check: an unanswered question fails" fail "$(checked)"
check "check: the failure names the question and its options" 1 "$(grep -c 'FAIL .*no answer entry fits the question "#4 is assigned to octocat." (options: "Skip" | "Ship anyway")' "$work/check.out")"
head -n 1 "$work/answered.log" > "$work/unanswered.log" && mv "$work/unanswered.log" "$work/answered.log"
check "check: a question with no result fails" fail "$(checked)"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed" >&2
  exit 1
fi
echo "all passed"

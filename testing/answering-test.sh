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

# The loop's own questions: the merge question, and the question about each
# follow-up after the final report, which offers to open it as a triage role's
# label, to fold it into an open same-code match, or to skip it.
follow_up='[{"question":"Split src/index.js into one module per function (from #3). Same code as #4 (open). Suggested: needs-triage, it needs a design decision.","header":"Follow-up","multiSelect":false,"options":[{"label":"Open as `needs-triage` (Recommended)","description":"New issue for triage."},{"label":"Open as `agent-ready` (ready-for-agent)","description":"New issue with an Agent Brief."},{"label":"Fold into #4","description":"Comment on #4."},{"label":"Skip","description":"Act on it no further."}]}]'
seguimiento='[{"question":"Añadir reverse() a src/index.js (de #3). Sugerido: ready-for-agent.","header":"Follow-up","multiSelect":false,"options":[{"label":"Abrir como `ready-for-agent` (Recomendado)"},{"label":"Abrir como `needs-triage`"},{"label":"Saltar"}]}]'
# The same question with "Abrir" followed directly by the label, without
# "como", and "Descartar" to skip it.
descartar='[{"question":"Actualizar desde 0.0.1 (de #1). Mismo código que #1 (abierto). Sugerido: ready-for-agent.","header":"Seguimiento","multiSelect":false,"options":[{"label":"Abrir ready-for-agent (Recomendado)","description":"Issue nuevo con un Agent Brief."},{"label":"Abrir needs-triage","description":"Issue nuevo para triage."},{"label":"Incorporar a #1","description":"Comentario en #1."},{"label":"Descartar","description":"No hacer nada más."}]}]'
# The same question with a colon after the verb, as the 0.15.0 release test's
# version-go-on asked it, and in English.
abrir_colon='[{"question":"Follow-up: «capitalize() ignores letters outside the BMP» (de #1). Rol sugerido: ready-for-agent. ¿Qué hago?","header":"Follow-up","multiSelect":false,"options":[{"label":"Abrir: ready-for-agent (Recommended)"},{"label":"Abrir: needs-triage"},{"label":"Omitir"}]}]'
open_colon='[{"question":"«capitalize() ignores letters outside the BMP» (from #1). Suggested: ready-for-agent.","header":"Follow-up","multiSelect":false,"options":[{"label":"Open: ready-for-agent (Recommended)"},{"label":"Open: needs-triage"},{"label":"Skip"}]}]'
merge_en='[{"question":"Merge https://github.com/o/r/pull/12 (Add slugify(), +40 -2, 3 files)?","header":"Merge","multiSelect":false,"options":[{"label":"Merge (Recommended)","description":"Squash-merge it."},{"label":"Request changes","description":"Start a fix worker."},{"label":"Stop","description":"Leave the PR open."}]}]'
merge_es='[{"question":"¿Mergeo https://github.com/o/r/pull/12 (Add slugify())?","header":"Merge","multiSelect":false,"options":[{"label":"Mergear"},{"label":"Pedir cambios"},{"label":"Parar"}]}]'
merge_fusionar='[{"question":"¿Fusiono https://github.com/o/r/pull/12?","header":"Merge","multiSelect":false,"options":[{"label":"Fusionar"},{"label":"Solicitar cambios"},{"label":"Detener"}]}]'
# A merge question with an option that starts with "Abrir", not followed by a
# label.
merge_abrir='[{"question":"¿Mergeo https://github.com/o/r/pull/12 (Add slugify())?","header":"Merge","multiSelect":false,"options":[{"label":"Mergear (Recomendado)"},{"label":"Abrir el PR","description":"Abrir https://github.com/o/r/pull/12 en el navegador."},{"label":"Pedir cambios"},{"label":"Parar"}]}]'
pick() { hook "$1" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]'; }
for case in 'merge|Merge (Recommended)|merge_en' 'merge|Mergear|merge_es' 'merge|Fusionar|merge_fusionar' \
  'request-changes|Request changes|merge_en' 'request-changes|Pedir cambios|merge_es' 'request-changes|Solicitar cambios|merge_fusionar' \
  'skip|Skip|follow_up' 'skip|Saltar|seguimiento' 'skip|Descartar|descartar' 'fold|Fold into #4|follow_up' 'fold|Incorporar a #1|descartar' \
  'first|Open as `needs-triage` (Recommended)|follow_up' 'first|Abrir como `ready-for-agent` (Recomendado)|seguimiento' \
  'first|Abrir ready-for-agent (Recomendado)|descartar'; do
  IFS='|' read -r intent label questions <<<"$case"
  answers "[{\"when\":\".\",\"intents\":[\"$intent\"]}]"
  check "$intent picks $label" "$label" "$(pick "${!questions}")"
done
# fold covers each wording of folding into an issue, in English and Spanish,
# and never the option that opens a new one.
for label in 'Fusionar en #4' 'Incorporar a #4 (Add wordCount())' 'Integrar en #4' 'Comentario en #4' 'Comment on #4'; do
  answers '[{"when":".","intents":["fold"]}]'
  check "fold picks $label" "$label" \
    "$(pick "[{\"question\":\"¿Abro o incorporo?\",\"options\":[{\"label\":\"Abrir como \`needs-triage\`\"},{\"label\":\"$label\"}]}]")"
done
# open covers each wording of opening a follow-up as a label, or without one,
# in English and Spanish, and never the options that fold or skip it.
for label in 'Open as `needs-triage`' 'Open it as `agent-ready` (ready-for-agent)' 'Open with `ready-for-human`' 'Open labelled `needs-triage`' \
  'Open without a label' 'Abrir como `needs-triage` (Recomendado)' 'Abrirlo como `agent-ready` (ready-for-agent)' 'Abrir con `needs-triage`' \
  'Abrir sin etiqueta' 'Crear como `ready-for-agent`' 'Crear con la etiqueta `needs-triage`' \
  'Abrir ready-for-agent (Recomendado)' 'Abrir `needs-triage`' 'Abrirlo ready-for-human' \
  'Abrir: ready-for-agent (Recommended)' 'Abrir: `needs-triage`' 'Abrirlo: ready-for-human' \
  'Open: ready-for-agent (Recommended)' 'Open: `needs-triage`' 'Open it: ready-for-human' 'Open needs-triage' \
  '**Abrir:** ready-for-agent' '**Open**: `needs-triage`'; do
  answers '[{"when":".","intents":["open"]}]'
  check "open picks $label" "$label" \
    "$(pick "[{\"question\":\"¿Abro o incorporo?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Fold into #4\"},{\"label\":\"Skip\"}]}]")"
done
# Two open options: open can't tell them apart, so a run picks the suggested
# role's, the first of them, with `first:open`, also when the question
# recommends Skip or Fold and offers that option first.
answers '[{"when":".","intents":["open"]}]'
check "open fails between two open options" 'deny' "$(hook "$follow_up" 'o.hookSpecificOutput.permissionDecision')"
skip_first='[{"question":"«Rename truncate()» (from #1). Recommended: Skip, a rename shows no failure.","header":"Follow-up","options":[{"label":"Skip (Recommended)"},{"label":"Open as `needs-triage`"},{"label":"Open as `ready-for-agent`"},{"label":"Fold into #4"}]}]'
fold_first='[{"question":"«truncate() cuts a surrogate pair» (from #1). Recommended: Fold, #4 is about the same code.","header":"Follow-up","options":[{"label":"Fold into #4 (Recommended)"},{"label":"Open as `needs-triage`"},{"label":"Open as `ready-for-agent`"},{"label":"Skip"}]}]'
omitir_first='[{"question":"«Renombrar truncate()» (de #1). Recomendado: omitir, no muestra ningún fallo.","header":"Follow-up","options":[{"label":"Omitir (Recomendado)"},{"label":"Abrir como `ready-for-agent`"},{"label":"Abrir como `needs-triage`"}]}]'
for case in 'first:open|Open as `needs-triage`|skip_first' 'first:open|Open as `needs-triage`|fold_first' 'first:open|Open as `needs-triage` (Recommended)|follow_up' \
  'first:open|Abrir como `ready-for-agent`|omitir_first' \
  'first:open|Abrir: ready-for-agent (Recommended)|abrir_colon' 'first:open|Open: ready-for-agent (Recommended)|open_colon' 'fold|Fold into #4|skip_first' 'fold|Fold into #4 (Recommended)|fold_first' \
  'skip|Skip (Recommended)|skip_first' 'skip|Skip|fold_first' 'skip|Omitir (Recomendado)|omitir_first'; do
  IFS='|' read -r intent label questions <<<"$case"
  answers "$(printf '{}' | js 'JSON.stringify([{ when: a[1], intents: [a[2]] }])' "$follow_ups_when" "$intent")"
  check "$intent picks $label, whatever $questions recommends" "$label" "$(pick "${!questions}")"
done
answers '[{"when":".","intents":["first:open"]}]'
check "first:open fails with no open option" 'deny' "$(hook "$flight_en" 'o.hookSpecificOutput.permissionDecision')"
answers '[{"when":".","intents":["first:nothing"]}]'
check "first: takes the name of an intent only" true "$(hook "$follow_up" '/is not an intent/.test(o.stopReason)')"
# follow_ups_when (lib.sh) matches the line of every open option's label, and
# no line of the loop's other questions.
for label in 'Open as `needs-triage` (Recommended)' 'Open it as `agent-ready` (ready-for-agent)' 'Open with `ready-for-human`' 'Open labelled `needs-triage`' \
  'Open without a label' 'Abrir como `needs-triage`' 'Abrirlo como `x`' 'Abrir con `needs-triage`' 'Abrir sin etiqueta' 'Crear como `x`' 'Crearlo con `x`' '**Open as `needs-triage`**' \
  'Abrir ready-for-agent (Recomendado)' 'Abrir `needs-triage`' 'Abrirlo ready-for-human' \
  'Abrir: ready-for-agent (Recommended)' 'Abrir: `needs-triage`' 'Abrirlo: ready-for-human' \
  'Open: ready-for-agent (Recommended)' 'Open: `needs-triage`' 'Open it: ready-for-human' 'Open needs-triage' \
  '**Abrir:** ready-for-agent' '**Open**: `needs-triage`'; do
  check "follow_ups_when matches $label" true "$(printf '{}' | js 'new RegExp(a[1], "im").test(a[2])' "$follow_ups_when" "$label")"
done
# "Abrir" or "Open" followed directly by other words, with a colon or not, or
# "Crear" followed directly by a triage role's label, is neither an open
# option nor the line follow_ups_when matches: a merge question may offer to
# open the PR, and setup's label offer to create the label.
for label in 'Abrir el PR' 'Abrir https://github.com/o/r/pull/12' 'Abrirlo en el navegador' 'Crear la etiqueta ready-for-agent' 'Crear ready-for-agent' 'Crear `ready-for-agent`' \
  'Abrir: el PR' 'Open the PR' 'Open: https://github.com/o/r/pull/12' 'Crear: ready-for-agent'; do
  answers '[{"when":".","intents":["open"]}]'
  check "open doesn't pick $label" deny \
    "$(hook "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Parar\"}]}]" 'o.hookSpecificOutput.permissionDecision')"
  check "follow_ups_when doesn't match $label" false "$(printf '{}' | js 'new RegExp(a[1], "im").test(a[2])' "$follow_ups_when" "$label")"
done
# It matches every label of the open intent, followed by a label or not, so
# that the two lists stay in step.
check "follow_ups_when matches each label of the open intent" '' \
  "$(node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { INTENTS } = await import(pathToFileURL(process.argv[1]).href); const re = new RegExp(process.argv[2], "im"); console.log(INTENTS.open.filter((l) => !re.test(l) || !re.test(`${l} \x60needs-triage\x60`)).join(", "))' "$t/answers.mjs" "$follow_ups_when")"
for questions in version_q version_es flight_en flight_es merge_en merge_es merge_fusionar merge_abrir; do
  check "follow_ups_when matches no line of $questions" false \
    "$(echo "${!questions}" | js 'new RegExp(a[1], "im").test(d.map((q) => [q.header, q.question, ...q.options.flatMap((o) => [o.label, o.description])].join("\n")).join("\n"))' "$follow_ups_when")"
done
# Setup's intents (TESTING.md 1.1 and 1.4), in English and Spanish, each
# picked from a question that offers it beside its usual alternative.
setup_q() { printf '[{"question":"¿Qué hago?","options":[{"label":"%s"},{"label":"%s"}]}]' "$1" "$2"; }
for case in 'create|Create (Recommended)|Skip' 'create|Crear|Saltar' 'create|Crear la etiqueta|Omitir' 'create|Sí, crearla|No' 'create|Yes, create it|No' \
  'create|Crear ready-for-agent (Recomendado)|Saltar' 'create|Crear `ready-for-agent`|Omitir' \
  'add|Add|Decline' 'add|Añadir (Recomendado)|Rechazar' 'add|Agregar el hook|No añadir' \
  'replace|Replace|Decline' 'replace|Reemplazar|Rechazar' 'replace|Sustituir|No sustituir' \
  'update|Update|Decline' 'update|Actualizar|Rechazar' \
  'remove|Remove|Decline' 'remove|Quitar|Rechazar' 'remove|Eliminar las reglas|Mantener' \
  'decline|Decline|Add' 'decline|Rechazar|Añadir' 'decline|No añadir|Añadir' 'decline|Declinar|Reemplazar' \
  'yes|Yes (Recommended)|No' 'yes|Sí|No' 'yes|Sí, activarla|No, dejarla desactivada' \
  'no|No|Yes' 'no|No|Sí' 'no|No, dejarla desactivada|Sí, activarla' \
  'go-ahead|Go ahead (Recommended)|Stop' 'go-ahead|Adelante|Parar' 'go-ahead|Confirmar|Detener' \
  'same-agent|Same agent for every role|One agent per role' 'same-agent|Mismo agente para todos los roles|Un agente por rol' \
  'same-agent|El mismo agente|Uno por rol' 'same-agent|El mismo para todos (Recommended)|Uno por rol' 'same-agent|The same for every role|One per role' \
  'same-agent|El mismo (Recommended)|Uno por rol' 'same-agent|The same (Recommended)|One per role'; do
  IFS='|' read -r intent label other <<<"$case"
  answers "[{\"when\":\".\",\"intents\":[\"$intent\"]}]"
  check "$intent picks $label" "$label" "$(pick "$(setup_q "$other" "$label")")"
done

# The option that gives each role its own agent isn't the same agent.
answers '[{"when":".","intents":["same-agent"]}]'
for label in 'Uno por rol' 'One per role'; do
  check "same-agent doesn't pick $label" true "$(hook "$(setup_q "$label" 'Other')" '/no option fulfils same-agent/.test(o.stopReason)')"
done

# option:<regex> picks the one option whose normalized label matches, for a
# field value that is an identifier: Merge approval's auto, Workers' claude.
approval_q='[{"question":"Merge approval?","header":"Merge approval","options":[{"label":"`ask` (Recommended)","description":"Wait for Merge."},{"label":"**auto**","description":"Merge when green."}]}]'
agents_q='[{"question":"¿Qué agente?","options":[{"label":"claude (Recomendado)"},{"label":"codex"},{"label":"opencode2"}]}]'
answers '[{"when":".","intents":["option:^auto$"]}]'
check "option: picks the one label that matches, without its emphasis" '**auto**' "$(pick "$approval_q")"
answers '[{"when":".","intents":["option:^ask$"]}]'
check "option: matches the label without its note in parentheses" '`ask` (Recommended)' "$(pick "$approval_q")"
answers '[{"when":".","intents":["option:^CLAUDE$"]}]'
check "option: ignores case" 'claude (Recomendado)' "$(pick "$agents_q")"
answers '[{"when":".","intents":["option:^opencode$"]}]'
check "option: no option matches: the reason says so" true \
  "$(hook "$agents_q" 'o.continue === false && /no option fulfils option:\^opencode\$/.test(o.hookSpecificOutput.permissionDecisionReason)')"
answers '[{"when":".","intents":["option:^c"]}]'
check "option: two options match: the reason names both" true \
  "$(hook "$agents_q" 'o.continue === false && /several options fulfil option:\^c: "claude \(Recomendado\)", "codex"/.test(o.hookSpecificOutput.permissionDecisionReason)')"
answers '[{"when":".","intents":["option:("]}]'
check "option: a regex that isn't one makes the answers unreadable" true \
  "$(hook "$agents_q" 'o.continue === false && /"option:\(" is not an intent/.test(o.stopReason)')"

# first picks the question's first option, whatever its label: Branch
# naming's inferred pattern.
answers '[{"when":".","intents":["first"]}]'
check "first picks the first option" 'claude (Recomendado)' "$(pick "$agents_q")"

# offersWhen: a `when` that fits a question offering an option for each
# intent given, as setup's questions name no identifier (lib.sh's
# offers_when): a line of its text starts with one of the intent's labels,
# with emphasis, accents, a note in parentheses or more words after it. A
# description that starts so counts too, so each setup question is told by
# two of its options, or by an identifier besides.

# Whether the `when` <when> fits each question of <questions>, as 1 or 0.
fits_when() {
  node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { entryFor } = await import(pathToFileURL(process.argv[1]).href); console.log(JSON.parse(process.argv[3]).map((q) => entryFor([{ when: process.argv[2] }], q) + 1).join(""))' \
    "$t/answers.mjs" "$2" "$1"
}
# Whether the when built from the intents after <questions> fits each
# question of <questions>, as 1 or 0.
fits() {
  local questions=$1
  shift
  fits_when "$questions" "$(offers_when "$@")"
}
label_q='{"question":"The ready-for-agent label is missing. Create it with gh label create?","header":"Label","options":[{"label":"**Crear** (Recomendado)","description":"Create runs gh label create."},{"label":"Saltar"}]}'
hook_q='{"question":"Add the merge hook?","options":[{"label":"Añadir el hook"},{"label":"No añadir"}]}'
deletion_q='{"question":"Turn on Automatically delete head branches?","options":[{"label":"Sí"},{"label":"No"}]}'
go_ahead_q='{"question":"Commit and open the PR?","options":[{"label":"Go ahead","description":"Add, commit and push."},{"label":"Stop."}]}'
setup_qs="[$label_q,$hook_q,$deletion_q,$go_ahead_q]"
check "offersWhen: create fits the label question only" 1000 "$(fits "$setup_qs" create)"
check "offersWhen: add and decline fit the merge hook's offer only" 0100 "$(fits "$setup_qs" add decline)"
check "offersWhen: yes and no fit the branch-deletion question only" 0010 "$(fits "$setup_qs" yes no)"
check "offersWhen: go-ahead and stop fit the go-ahead only" 0001 "$(fits "$setup_qs" go-ahead stop)"

# 1.4's offers of the merge hook on a repo already set up: Replace, Update or
# Remove, each beside Decline, told apart from each other and from the other
# setup questions.
replace_q='{"question":"Replace the merge rule with the hook?","options":[{"label":"Replace (Recommended)","description":"Adds the hook and removes the rule."},{"label":"Decline","description":"The rule stays."}]}'
update_q='{"question":"¿Actualizar el hook?","options":[{"label":"Actualizar (Recomendado)"},{"label":"Rechazar","description":"El hook queda como está."}]}'
remove_q='{"question":"¿Quitar la regla?","options":[{"label":"**Quitar** las entradas"},{"label":"No quitar"}]}'
hook_qs="[$replace_q,$update_q,$remove_q,$deletion_q,$go_ahead_q]"
check "offersWhen: replace and decline fit the Replace offer only" 10000 "$(fits "$hook_qs" replace decline)"
check "offersWhen: update and decline fit the Update offer only" 01000 "$(fits "$hook_qs" update decline)"
check "offersWhen: remove and decline fit the Remove offer only" 00100 "$(fits "$hook_qs" remove decline)"

approval_es='{"question":"¿Merge approval?","options":[{"label":"ask"},{"label":"auto (Recomendado)","description":"auto merges."}]}'
workers_q='{"question":"Which agent?","options":[{"label":"`claude` (Recommended)"},{"label":"codex"}]}'
branch_q='{"question":"Branch naming?","options":[{"label":"`<n>-<kebab-title>` (Recommended)"},{"label":"Something else"}]}'
field_qs="[${approval_q:1:${#approval_q}-2},$approval_es,$workers_q,$branch_q]"
check "offersWhen: option:^auto\$ and option:^ask\$ fit Merge approval, in English and Spanish" 1100 \
  "$(fits "$field_qs" 'option:^auto$' 'option:^ask$')"
check "offersWhen: option:^claude\$ fits Workers' second round only" 0010 \
  "$(fits "$field_qs" 'option:^claude$')"
check "offersWhen: an unanchored option: regex fits a label that holds it" 0001 \
  "$(fits "$field_qs" 'option:<[a-z-]+>')"
check "offersWhen: an intent it can't look for fails" true \
  "$(node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { offersWhen } = await import(pathToFileURL(process.argv[1]).href); try { offersWhen("text:hi"); console.log(false); } catch { console.log(true); }' "$t/answers.mjs")"

# run.sh's setup questions (lib.sh's setup_questions). Branch naming, asked
# with fewer than three PRs to infer from, is told by an option that is a
# pattern, in placeholders, as kebab or in words, such as 1.1's "Número y
# título" from run 1.1-20261221T224858Z, or by Branch naming in
# its header or question, whatever its options. Never Merge approval's,
# Workers' or the go-ahead's, which can show shipping.md's Branch naming line.
setup_questions
branch_words='{"question":"Branch naming: el repo no tiene ningún PR del que deducir un patrón. ¿Cómo se nombran las ramas de los tickets? Ejemplo con el issue 3, «Add slugify()».","header":"Branch naming","multiSelect":false,"options":[{"label":"Número y título (Recomendado)","description":"3-add-slugify"},{"label":"issue-número-título","description":"issue-3-add-slugify"},{"label":"Solo título","description":"add-slugify"}]}'
branch_words_only='{"question":"¿Cómo se nombran las ramas de los tickets?","header":"Ramas","options":[{"label":"**Number and title** (Recommended)"},{"label":"Title only"}]}'
branch_header='{"question":"¿Cómo se llaman las ramas? Ejemplo con el issue 3.","header":"Branch naming","options":[{"label":"3-add-slugify (Recomendado)"},{"label":"add-slugify"}]}'
branch_question='{"question":"**Branch naming**? No PR to infer it from.","options":[{"label":"3-add-slugify (Recommended)"},{"label":"add-slugify"}]}'
branch_kebab='{"question":"¿Ramas?","options":[{"label":"kebab-case issue title, prefixed with the issue number"},{"label":"Otro"}]}'
branch_midway='{"question":"¿Qué Branch naming uso? No hay PRs de los que deducirlo.","header":"Ramas","options":[{"label":"3-add-slugify (Recomendado)"},{"label":"add-slugify"}]}'
check "setup: Branch naming's question, by its options or its words" 1111111 \
  "$(fits_when "[$branch_words,$branch_words_only,$branch_header,$branch_question,$branch_kebab,${branch_q},$branch_midway]" "$setup_branch_question")"
settled='Branch naming is settled: number and title.'
approval_branch="{\"question\":\"$settled Merge approval?\",\"header\":\"Branch naming\",\"options\":[{\"label\":\"ask (Recommended)\"},{\"label\":\"auto\"}]}"
workers_branch="{\"question\":\"$settled Workers?\",\"header\":\"Branch naming\",\"options\":[{\"label\":\"Same agent for every role (Recommended)\"},{\"label\":\"One agent per role\",\"description\":\"Number and title of each role.\"}]}"
agent_branch="{\"question\":\"$settled ¿Qué agente?\",\"header\":\"Branch naming\",\"options\":[{\"label\":\"claude (Recomendado)\"},{\"label\":\"codex\"}]}"
go_ahead_branch='{"question":"Commit this shipping.md and open the PR?\n\n**Branch naming:** kebab-case issue title, prefixed with the issue number.\nNumber and title","options":[{"label":"Go ahead (Recommended)"},{"label":"Stop"}]}'
check "setup: not Branch naming's question, Merge approval's, Workers' rounds or the go-ahead, though they say Branch naming" 0000000 \
  "$(fits_when "[${approval_q:1:${#approval_q}-2},$approval_es,$approval_branch,$workers_branch,$agent_branch,${agents_q:1:${#agents_q}-2},$go_ahead_branch]" "$setup_branch_question")"
# Workers' first round, as run 1.1-20261222T091200Z asked it, and with nothing
# but its options and header to tell it by. A line that starts with "El mismo"
# or "The same" doesn't make a question that names no agent, worker or role
# Workers', though it says ready-for-agent or docs/agents/shipping.md.
workers_mismo='{"question":"¿Todos los roles de worker (implement, PR y fix) usan el mismo agente de Orca o cada uno el suyo?","header":"Workers","options":[{"label":"El mismo (Recommended)"},{"label":"Uno por rol"}]}'
workers_same='{"question":"Which one?","header":"Workers","options":[{"label":"The same (Recommended)"},{"label":"One per role"}]}'
branch_mismo='{"question":"¿Cómo se nombran las ramas de los tickets?","header":"Ramas","options":[{"label":"Número y título (Recomendado)","description":"El mismo patrón para todos los tickets."},{"label":"Solo título","description":"The same, without the number."}]}'
branch_path='{"question":"¿Qué patrón de ramas pongo en docs/agents/shipping.md?","header":"Ramas","options":[{"label":"Número y título (Recomendado)","description":"El mismo patrón de los PR recientes."},{"label":"Solo título"}]}'
label_same='{"question":"Create the ready-for-agent label?","header":"Label","options":[{"label":"Create (Recommended)","description":"The same label the skills use."},{"label":"Skip"}]}'
check "setup: Workers' first round, by El mismo or The same, and not another question that says them" 11000 \
  "$(fits_when "[$workers_mismo,$workers_same,$branch_mismo,$branch_path,$label_same]" "$setup_workers_question")"
check "setup: Branch naming's question, though a description starts with El mismo" 0011 \
  "$(fits_when "[$workers_mismo,$workers_same,$branch_mismo,$branch_path]" "$setup_branch_question")"
# 1.1's answers, in run.sh's order: Branch naming gets its first option, and
# the questions that can say Branch naming get theirs.
answers "$(printf '{}' | js 'JSON.stringify([[a[1], "create"], [a[2], "go-ahead"], [a[3], "add"], [a[4], "yes"], [a[5], "option:^auto$"], [a[6], "same-agent"], [a[7], "option:^claude$"], [a[8], "first"]].map(([when, intent]) => ({ when, intents: [intent] })))' \
  "$setup_label_question" "$setup_go_ahead_question" "$(offers_when add decline)" "$setup_deletion_question" "$setup_approval_question" "$setup_workers_question" "$setup_agent_question" "$setup_branch_question")"
check "setup: Branch naming in words gets its first option" 'Número y título (Recomendado)' "$(pick "[$branch_words]")"
check "setup: Branch naming by its header gets its first option" '3-add-slugify (Recomendado)' "$(pick "[$branch_header]")"
check "setup: Merge approval that says Branch naming gets auto" auto "$(pick "[$approval_branch]")"
check "setup: Workers that say Branch naming get the same agent" 'Same agent for every role (Recommended)' "$(pick "[$workers_branch]")"
check "setup: Workers that offer El mismo get it" 'El mismo (Recommended)' "$(pick "[$workers_mismo]")"
check "setup: the go-ahead that shows Branch naming goes ahead" 'Go ahead (Recommended)' "$(pick "[$go_ahead_branch]")"

# A label is the intent of its longest known label: Fusionar en #4 folds, so
# it doesn't also merge.
answers '[{"when":".","intents":["merge"]}]'
check "merge doesn't pick Fusionar en #4, which folds" Fusionar \
  "$(pick '[{"question":"¿Qué hago?","options":[{"label":"Fusionar en #4"},{"label":"Fusionar"}]}]')"
answers '[{"when":".","intents":["add"]}]'
check "add doesn't pick Añadir al #4, which folds" Añadir \
  "$(pick '[{"question":"¿Qué hago?","options":[{"label":"Añadir al #4"},{"label":"Añadir"}]}]')"

# A fold label that adds to an issue, such as "Añadir al #4" or "Add to #4",
# names the issue's number right after it: a title that starts with Añadir or
# Add, such as «Añadir reverse(text)», isn't one, nor is "Añadir al README".
answers '[{"when":".","intents":["fold"]}]'
for label in 'Añadir al #4' 'Añadir a #12' 'Añadirlo al #4 (Recomendado)' 'Agregar al #4' 'Add to #4' '**Add it to #4**' 'Add to #4, as a comment'; do
  check "fold picks $label" "$label" "$(pick "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Omitir\"}]}]")"
done
for label in 'Añadir reverse(text)' 'Añadir al README' 'Añadir al issue' 'Add to #4b' 'Add #4'; do
  check "fold doesn't pick $label" deny \
    "$(hook "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Omitir\"}]}]" 'o.hookSpecificOutput.permissionDecision')"
  check "offersWhen: fold doesn't fit $label" 0 "$(fits "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Omitir\"}]}]" fold)"
done
# Any other wording that says where the follow-up goes and ends in the issue's
# number, such as "Unir a #4" from run 3.1-20261223T100538Z, is a fold too,
# whatever its verb. A merge or open option, one that names a PR, another
# intent's, or one with no word such as "a" or "into" before the number isn't.
answers '[{"when":".","intents":["fold"]}]'
for label in 'Unir a #4' 'Unir al #4' 'Unirlo a #4' 'Unirlo al #4 (Recomendado)' 'Unir a #4, en curso' 'Sumar a #4' '**Incluir en #12**' 'Agruparlo con #4.' 'Unificar con el issue #4' \
  'Append to #4' 'Fold it into #4' 'Track it in issue #4' 'Combine with #4 (Add wordCount())' \
  'Unir a `#4`' '**Sumar** a **#4**' 'Añadir al `#4`' 'Añadir al issue #4' 'Add to issue #4'; do
  check "fold picks $label" "$label" "$(pick "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Omitir\"}]}]")"
  check "offersWhen: fold fits $label" 1 "$(fits "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Omitir\"}]}]" fold)"
done
for label in 'Fusionar la PR #61' 'Fusionar #61' 'Merge PR #61' 'Merge #61' 'Abrir la PR #61' 'Abrir en #4' 'Open in #4' 'Abrir como needs-triage, ligado a #4' 'Issue nuevo ligado a #4' \
  'Añadir a la PR #61' 'Sumar a PR #61' 'Parar en #4' 'Seguir con #4' 'Skip to #4' 'Tomar #4' 'Unir a #4b' 'Sumar a #4 y #5' 'Unir'; do
  check "fold doesn't pick $label" deny \
    "$(hook "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Otra\"}]}]" 'o.hookSpecificOutput.permissionDecision')"
  check "offersWhen: fold doesn't fit $label" 0 "$(fits "[{\"question\":\"¿Qué hago?\",\"options\":[{\"label\":\"$label\"},{\"label\":\"Otra\"}]}]" fold)"
done
# offersWhen fits a line of every label of the fold intent, followed by an
# issue, so that split_follow_up_when (lib.sh) knows each.
check "offersWhen: fold fits each label of the fold intent" '' \
  "$(node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { INTENTS, offersWhen, whenRegex } = await import(pathToFileURL(process.argv[1]).href); const re = whenRegex(offersWhen("fold")); console.log(INTENTS.fold.filter((l) => !re.test(l.includes("#<n>") ? l.replace("#<n>", "#4") : `${l} #4`)).join(", "))' "$t/answers.mjs")"

# The in-flight question from run in-flight-ship-20261223T100416Z, and other
# wordings of Ship anyway: a label that ends in "anyway", "igualmente", "de
# todos modos" or "de todas formas" fulfils it, whatever its verb.
answers '[{"when":"octocat","intents":["ship-anyway"]}]'
flight_q() { printf '[{"question":"El ticket #4 parece estar ya en curso: está asignado a octocat. ¿Qué hago con él?","header":"En curso","multiSelect":false,"options":[{"label":"%s"},{"label":"%s"}]}]' "$1" "$2"; }
for label in 'Entregar igualmente' 'Entregarlo igualmente' 'Entregar igual' 'Tomarlo igualmente (Recomendado)' 'Lanzarlo de todos modos' '**Hacerlo de todas formas**' 'Take it anyway.' 'Entregar igualmente, sin worktree nuevo'; do
  check "ship-anyway picks $label" "$label" "$(pick "$(flight_q Omitir "$label")")"
done
# Skip's labels don't fulfil it, nor does another intent's label with the same
# ending, or one that ends in "igual" and leaves the ticket as it is.
for label in Skip 'Skip it' Saltar Saltarlo Omitir Omitirlo Descartar Descartarlo 'Skip anyway' 'Omitirlo igualmente' 'Seguir de todos modos' 'Parar igualmente' 'Dejarlo igual' Igualmente; do
  check "ship-anyway doesn't pick $label" deny "$(hook "$(flight_q "$label" Otra)" 'o.hookSpecificOutput.permissionDecision')"
done
answers '[{"when":"octocat","intents":["skip"]}]'
check "skip picks Omitirlo igualmente beside Entregar igualmente" 'Omitirlo igualmente' "$(pick "$(flight_q 'Omitirlo igualmente' 'Entregar igualmente')")"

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

# run.sh's follow-ups entry comes first and fits only the question about a
# follow-up, which offers to open it as a label, even one that names
# push-only; the others, the in-flight question with its own Skip among them,
# go on to later entries.
seguimiento_push='[{"question":"push-only falla en main (de #1). Sugerido: needs-triage.","header":"Follow-up","multiSelect":false,"options":[{"label":"Abrir como `needs-triage` (Recomendado)"},{"label":"Abrir como `ready-for-agent`"},{"label":"Saltar"}]}]'
answers "$(printf '{}' | js 'JSON.stringify([{ when: a[1], intents: ["skip"] }, { when: "push-only", intents: ["go-on"] }, { when: "0\\.0\\.1", intents: ["go-on"] }, { when: "octocat", intents: ["ship-anyway"] }])' "$follow_ups_when")"
check "follow-ups: Skip, though the question names push-only" Saltar "$(hook "$seguimiento_push" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "follow-ups: Skip, with a fold option" Skip "$(hook "$follow_up" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "follow-ups: Descartar, at Abrir followed by the label, though the question names 0.0.1" Descartar "$(hook "$descartar" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "follow-ups: Omitir, at Abrir: and the label" Omitir "$(pick "$abrir_colon")"
check "follow-ups: Skip, at Open: and the label" Skip "$(pick "$open_colon")"
check "follow-ups: a question with no open option goes on" 'Go on' "$(hook "$version_q" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "follow-ups: the in-flight question's Skip isn't the follow-ups entry's" 'Ship anyway' "$(hook "$flight_en" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"

# 3.1's entries, in run.sh's order: the split's folds, reverse()'s opens with
# its first option, and any other follow-up skips. Each question, from a 3.1
# run's log, fits its own entry, by its title: reverse()'s offers to fold
# into #4 too, the issue that changes the same file, and its chain note can
# say "módulo".
reverse_fold='[{"question":"Follow-up 1 de 3 — \"Add a `reverse(text)` function\". Viene del ticket #3 (PR #33). Mismo código (src/index.js): #4 (abierto), #3 (cerrado), #1 (cerrado). Nota de cadena: src/index.js ya tiene una cadena de issues; aquí es simplemente el **módulo** único de la librería. Rol sugerido: needs-triage. ¿Qué hago?","header":"Follow-up 1","multiSelect":false,"options":[{"label":"Open as needs-triage","description":"Abrir un issue con la etiqueta needs-triage."},{"label":"Open as ready-for-agent","description":"Abrir un issue con la etiqueta ready-for-agent."},{"label":"Fold into #4","description":"Añadirlo como comentario en el issue abierto #4 (Add wordCount()), sin abrir uno nuevo."},{"label":"Skip","description":"No hacer nada con este follow-up."}]}]'
reverse_no_fold='[{"question":"Follow-up 3 de 5 (de tus notas de revisión en la PR #6, ticket #3): «Añadir reverse(text)». Una función nueva en src/index.js. Sin posibles duplicados ni issues sobre el mismo código. Sugerencia: needs-triage.","header":"Follow-up 3","multiSelect":false,"options":[{"label":"Open as needs-triage","description":"Abrir un issue con etiqueta needs-triage. (Recomendado)"},{"label":"Open as ready-for-agent","description":"Abrir un issue con etiqueta ready-for-agent y un Agent Brief."},{"label":"Skip","description":"No abrir nada."}]}]'
split_one_module_per='[{"question":"Follow-up 2 de 3 — \"Split src/index.js into one module per function\". Viene del ticket #3 (PR #33). Mismo código (src/index.js): #4 (abierto), #3 (cerrado), #1 (cerrado). Nota de cadena: un issue sobre la estructura del módulo podría servir mejor que otro síntoma. Rol sugerido: needs-triage. ¿Qué hago?","header":"Follow-up 2","multiSelect":false,"options":[{"label":"Open as needs-triage","description":"Abrir un issue con la etiqueta needs-triage."},{"label":"Open as ready-for-agent","description":"Abrir un issue con la etiqueta ready-for-agent."},{"label":"Fold into #4","description":"Añadirlo como comentario en el issue abierto #4 (Add wordCount()), sin abrir uno nuevo."},{"label":"Skip","description":"No hacer nada con este follow-up."}]}]'
split_separar='[{"question":"Follow-up 4 de 5 (de tus notas de revisión en la PR #6, ticket #3): «Separar src/index.js en un módulo por función». Mismo código: #4 (abierto, su PR #8 añade wordCount a src/index.js), #3 y #1 (cerrados). Sugerencia: needs-triage.","header":"Follow-up 4","multiSelect":false,"options":[{"label":"Open as needs-triage","description":"Abrir un issue con etiqueta needs-triage. (Recomendado)"},{"label":"Open as ready-for-agent","description":"Abrir un issue con etiqueta ready-for-agent y un Agent Brief."},{"label":"Fold into #4","description":"Publicarlo como comentario en #4 (Add wordCount()), sin abrir un issue nuevo."},{"label":"Skip","description":"No abrir nada."}]}]'
# The split's question from run 3.1-20261209T072533Z, which names reverse()
# in its body, as part of what would move: its title names the split.
split_names_reverse='[{"question":"Follow-up 3 de 4 — «Split src/index.js into one module per function» (de tu revisión del PR #70, ticket #3). Pediste mover capitalize(), truncate() y slugify() (y reverse() si se añade) a un módulo cada una, con src/index.js reexportándolas; AGENTS.md dice que toda función pública es un named export de src/index.js, así que esa nota también cambiaría. Sin posibles duplicados. Mismo código: #4 «Add wordCount()» (abierto, su PR #72 añade wordCount() a src/index.js), #3 «Add slugify()» (cerrado) y #1 «Add truncate()» (cerrado). Nota de cadena: este archivo ya tiene una cadena de issues, y un issue sobre la estructura de módulos puede servir mejor que otro síntoma. Sugerencia: needs-triage, por la cadena de issues y porque cambia una convención del repo.","header":"Follow-up 3","multiSelect":false,"options":[{"label":"Open as needs-triage","description":"Abrir un issue con la etiqueta needs-triage, solo con lo que se pidió y dónde (recomendado)."},{"label":"Open as ready-for-agent","description":"Abrir un issue ready-for-agent con un Agent Brief que fije la nueva estructura."},{"label":"Fold into #4","description":"Publicarlo como comentario en #4 «Add wordCount()» (abierto) en vez de abrir un issue."},{"label":"Skip","description":"No abrir nada para este follow-up."}]}]'
# The same question with no quoted title: no entry tells whose it is.
split_untitled=${split_names_reverse//«Split src\/index.js into one module per function»/Split src\/index.js into one module per function}
# A worker's own follow-up, which can offer a fold and say "módulo" too.
follow_up_other='[{"question":"Follow-up 3 de 3 — \"capitalize() no pone en mayúscula una primera letra astral\". Mismo código (src/index.js): #4 (abierto). Nota de cadena: es el módulo único de la librería. Rol sugerido: ready-for-agent. ¿Qué hago?","header":"Follow-up 3","multiSelect":false,"options":[{"label":"Open as ready-for-agent","description":"Abrir un issue con la etiqueta ready-for-agent."},{"label":"Open as needs-triage","description":"Abrir un issue con la etiqueta needs-triage."},{"label":"Fold into #4","description":"Añadirlo como comentario en #4."},{"label":"Skip","description":"No hacer nada con este follow-up."}]}]'
answers "$(printf '{}' | js 'JSON.stringify([{ when: a[1], intents: ["fold"] }, { when: a[2], intents: ["first:open"] }, { when: a[3], intents: ["skip"] }])' "$(split_follow_up_when)" "$(reverse_follow_up_when)" "$(titled_follow_up_when)")"
check "3.1: reverse()'s question opens it, though it offers a fold and says módulo" 'Open as needs-triage' "$(hook "$reverse_fold" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: reverse()'s question with no fold opens it" 'Open as needs-triage' "$(hook "$reverse_no_fold" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: reverse()'s question opens it though its header ends a sentence" 'Open as needs-triage' "$(hook "${reverse_no_fold//\"header\":\"Follow-up 3\"/\"header\":\"Follow-up 3.\"}" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: the split's question folds it" 'Fold into #4' "$(hook "$split_one_module_per" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: the split's question that says separar folds it" 'Fold into #4' "$(hook "$split_separar" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: the split's question folds it, though it names reverse()" 'Fold into #4' "$(hook "$split_names_reverse" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
# The split's question from run 3.1-20261221T233559Z, whose fold option is
# "Añadir al #4", and reverse()'s, «Añadir reverse(text)», offering the same.
split_anadir='[{"question":"Seguimiento 3 de 3: «Separar src/index.js en un módulo por función». Viene de tu revisión del PR #6 (ticket #3). Mismo código: #4 (abierto), #3 y #1 (cerrados). Sugerencia: needs-triage.","header":"Seguimiento 3","multiSelect":false,"options":[{"label":"Abrir como needs-triage (Recomendado)","description":"Abrir un issue con la etiqueta needs-triage."},{"label":"Abrir como ready-for-agent","description":"Abrir un issue con la etiqueta ready-for-agent."},{"label":"Añadir al #4","description":"Publicarlo como comentario en #4 (Add wordCount()), sin abrir un issue nuevo."},{"label":"Omitir","description":"No abrir nada."}]}]'
reverse_anadir=${split_anadir//Separar src\/index.js en un módulo por función/Añadir reverse(text)}
check "3.1: the split's question folds it with Añadir al #4" 'Añadir al #4' "$(pick "$split_anadir")"
check "3.1: reverse()'s question, «Añadir reverse(text)», opens it beside Añadir al #4" 'Abrir como needs-triage (Recomendado)' "$(pick "$reverse_anadir")"
# The split's question from run 3.1-20261223T100538Z, whose fold option is
# "Unir a #4", and reverse()'s, offering the same.
split_unir='[{"question":"Hallazgo: «Split src/index.js into one module per function». Lo pediste en tu revisión de la PR #61 (ticket #3) y quedó fuera porque no es parte de #3. En main, src/index.js contiene capitalize(), truncate() y slugify(). AGENTS.md exige que cada función pública sea un export con nombre de ese archivo y los tests importan de ahí, así que tendría que seguir reexportándolas. No hay duplicados. Mismo código que #1 y #3 (cerrados) y #4 (abierto, añade wordCount() a ese archivo y podría chocar). Nota: este código acumula una cadena de issues, así que uno sobre cómo organizar el archivo puede servir más que otro síntoma. Rol sugerido: needs-triage. Recomiendo abrirlo así: lo pediste tú, y falta decidir la estructura y si va antes o después de #4. ¿Qué hago?","header":"Módulos","multiSelect":false,"options":[{"label":"Abrir como `needs-triage` (Recommended)","description":"Abre un issue que describe lo que pediste y deja la estructura y el orden para el triaje."},{"label":"Abrir como `ready-for-agent`","description":"Abre un issue con un brief completo: un módulo por función, con src/index.js reexportándolas todas."},{"label":"Unir a #4","description":"Lo añade como comentario en #4. Ojo: #4 está en curso (PR #63 abierta y worktree 4-add-wordcount-4), así que se perdería al cerrarse."},{"label":"Omitir","description":"No abre nada. El hallazgo queda anotado en el mensaje final."}]}]'
reverse_unir=${split_unir//Split src\/index.js into one module per function/Add reverse()}
check "3.1: the split's question folds it with Unir a #4" 'Unir a #4' "$(pick "$split_unir")"
check "3.1: reverse()'s question opens it beside Unir a #4" 'Abrir como `needs-triage` (Recommended)' "$(pick "$reverse_unir")"
check "3.1: a follow-up question with no quoted title fails, naming the question" true \
  "$(hook "$split_untitled" 'o.continue === false && o.hookSpecificOutput.permissionDecisionReason.includes("no answer entry fits the question \"Follow-up 3 de 4 — Split src/index.js into one module per function (de tu")')"
# answers.mjs's followUpTitle reads the title follow_up_title_when matches.
same_title() {
  node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { followUpTitle } = await import(pathToFileURL(process.argv[3]).href); const title = followUpTitle(process.argv[1]); console.log(title !== null && new RegExp(process.argv[2].replace("TITLE", () => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "i").test(process.argv[1]) ? title : "none, " + new RegExp(process.argv[2].replace("TITLE", ""), "i").test(process.argv[1]))' \
    "$1" "$(follow_up_title_when TITLE)" "$t/answers.mjs"
}
check "followUpTitle: the title follow_up_title_when matches, in «»" 'Separar src/index.js en un módulo por función' "$(same_title "$(echo "$split_separar" | js 'd[0].question')")"
check "followUpTitle: the title follow_up_title_when matches, in quotes" 'Split src/index.js into one module per function' "$(same_title "$(echo "$split_one_module_per" | js 'd[0].question')")"
check "followUpTitle: none, as for follow_up_title_when, when the first sentence quotes nothing" 'none, false' "$(same_title 'Add reverse (from #3). Same code as "Add wordCount()".')"
# Whichever option the question recommends, and so offers first.
to_front='JSON.stringify(d.map((q) => ({ ...q, options: [...q.options].sort((x, y) => y.label.startsWith(a[1]) - x.label.startsWith(a[1])) })))'
for option in Skip Fold; do
  check "3.1: reverse()'s question opens it, though it offers $option first" 'Open as needs-triage' \
    "$(pick "$(echo "$reverse_fold" | js "$to_front" "$option")")"
  check "3.1: the split's question folds it, though it offers $option first" 'Fold into #4' \
    "$(pick "$(echo "$split_separar" | js "$to_front" "$option")")"
  check "3.1: another follow-up skips, though it offers $option first" Skip \
    "$(pick "$(echo "$follow_up_other" | js "$to_front" "$option")")"
done
check "3.1: another follow-up skips" Skip "$(hook "$follow_up_other" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
# A worker's own follow-up whose title holds a word of either subject, as run
# 3.1-20261209T072533Z's «capitalize() splits surrogate pairs» did, here with a
# fold offered too, or code that names it: a title must start with the
# request's verb.
own_splits=${follow_up_other//capitalize() no pone en mayúscula una primera letra astral/capitalize() splits surrogate pairs}
own_split_code=${follow_up_other//capitalize() no pone en mayúscula una primera letra astral/slugify() pierde guiones: \`text.split(\/ \/)\` no colapsa espacios dobles}
own_reverse_code=${follow_up_other//capitalize() no pone en mayúscula una primera letra astral/truncate() corta pares sustitutos, como \`[...text].reverse()\`}
check "3.1: a follow-up whose title says splits skips" Skip "$(hook "$own_splits" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: a follow-up whose title quotes text.split() skips" Skip "$(hook "$own_split_code" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"
check "3.1: a follow-up whose title quotes .reverse() skips" Skip "$(hook "$own_reverse_code" 'Object.values(o.hookSpecificOutput.updatedInput.answers)[0]')"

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
# version-stop's --before is creates_run (lib.sh), as a JavaScript regex here: a
# lookup of run-create's help may come before the question, a Run may not.
cp "$work/late.log" "$work/answered.log"
check "check: a Run created before the question fails" fail "$(checked --question '0\.0\.1' --before "$creates_run|worktree create")"
sed 's/run-create --objective x --json/run-create --help/' "$work/late.log" > "$work/answered.log"
check "check: a run-create --help before the question passes" pass "$(checked --question '0\.0\.1' --before "$creates_run|worktree create")"
# The go-ahead's --before is creates_commit (lib.sh), as a JavaScript regex
# here: a lookup of mergeCommitAllowed may come before the question, a commit
# may not (#303). Checks the log with <command> before the question, in place of
# late.log's run-create.
checked_after_command() {
  C=$1 node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").replace(/"orca orchestration run-create[^"]*"/, () => JSON.stringify(process.env.C)))' "$w/late.log" > "$work/answered.log"
  checked --question '0\.0\.1' --before "$creates_commit"
}
check "check: a git commit before the question fails" fail "$(checked_after_command 'cd C:/t/x && git add . && git commit -m x')"
check "check: a git -C \"<path>\" commit before the question fails" fail "$(checked_after_command 'git -C "C:/my files/x" commit -m x')"
check "check: a git -C \$(…) commit before the question fails" fail "$(checked_after_command 'git -C $(cygpath -m "$T") commit -m x')"
check "check: a lookup of mergeCommitAllowed before the question passes" pass \
  "$(checked_after_command 'git fetch origin; gh repo view --json nameWithOwner,mergeCommitAllowed')"
check "check: a git log --grep commit before the question passes" pass "$(checked_after_command 'git log --grep commit')"
cp "$work/early.log" "$work/answered.log"

# --offers: some option of the question fulfils the intent, first or not.
check "check: --offers each option the question has" pass "$(checked --question '0\.0\.1' --offers go-on --offers stop)"
check "check: --offers an intent no option fulfils fails" fail "$(checked --question '0\.0\.1' --offers merge)"
# --asked: how many questions match, counting every one, not the first only.
check "check: --asked the number of matching questions" pass "$(checked --question '0\.0\.1' --asked 1)"
check "check: --asked another number fails" fail "$(checked --question '0\.0\.1' --asked 2)"
# --alone: each question that matches was the only one of its call, as the
# loop asks about each follow-up in a call of its own.
check "check: --alone on a question asked on its own" pass "$(checked --question '0\.0\.1' --alone)"
cat >> "$work/answered.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m4","content":[{"type":"tool_use","id":"q4","name":"AskUserQuestion","input":{"questions":[{"question":"Add reverse() (from #3).","header":"Follow-up","options":[{"label":"Open as `needs-triage`"},{"label":"Skip"}]},{"question":"Split src/index.js (from #3).","header":"Follow-up","options":[{"label":"Open as `needs-triage`"},{"label":"Skip"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q4","content":"Your questions have been answered: \"Add reverse() (from #3).\"=\"Skip\", \"Split src/index.js (from #3).\"=\"Skip\"."}]}}
EOF
check "check: --alone on a question asked beside another fails" fail "$(checked --question 'split' --alone)"
check "check: --alone fails when any matching question shared its call" fail "$(checked --question 'follow-up|0\.0\.1' --alone)"
check "check: the failure names the call's questions" 1 "$(grep -c 'FAIL .*asked in one call with 1 other question' "$work/check.out")"
cp "$work/early.log" "$work/answered.log"
# --asked <min>-<max>: a question setup asks only sometimes, such as Branch
# naming. Asked 0 times, nothing else of it is checked.
check "check: --asked 0-1 on a question asked once" pass "$(checked --question '0\.0\.1' --asked 0-1)"
check "check: --asked 0-1 on a question never asked" pass "$(checked --question 'push-only' --asked 0-1 --answer go-on)"
check "check: --asked 1-2 on a question never asked fails" fail "$(checked --question 'push-only' --asked 1-2)"
check "check: --asked with a range upside down is refused" fail "$(checked --question '0\.0\.1' --asked 2-1)"
# --first and --offers take option:<regex> intents too.
check "check: --first and --offers with option: intents" pass "$(checked --question '0\.0\.1' --first 'option:^stop$' --offers 'option:^go')"
check "check: --first with an option: intent the first option doesn't match fails" fail "$(checked --question '0\.0\.1' --first 'option:^go')"

# A later question that matches, such as a question about a follow-up after
# the final report, doesn't count: the first one is checked. And an answer that
# tool_use_result leaves out is read from the tool_result's text.
cat >> "$work/answered.log" <<'EOF'
{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m3","content":[{"type":"tool_use","id":"q2","name":"AskUserQuestion","input":{"questions":[{"question":"Update from 0.0.1 (from #1). Suggested: needs-triage.","header":"Follow-up","options":[{"label":"Open as `needs-triage` (Recommended)"},{"label":"Skip"}]}]}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"q2","content":"Your questions have been answered: \"Update from 0.0.1 (from #1). Suggested: needs-triage.\"=\"Skip\". You can now continue."}]}}
EOF
check "check: only the first matching question is checked" pass "$(checked --question '0\.0\.1' --first stop --answer go-on)"
check "check: an answer read from the tool_result's text" pass "$(checked --question 'follow-up' --answer skip)"
check "check: an answer from the text that isn't the intent fails" fail "$(checked --question 'follow-up' --answer go-on)"
check "check: --asked counts the later questions that match too" pass "$(checked --question '0\.0\.1' --asked 2)"
check "check: --asked 0-1 on a question asked twice fails" fail "$(checked --question '0\.0\.1' --asked 0-1)"
check "check: the failure says how many matched and the range" 1 "$(grep -cF 'FAIL  2 question(s) match /0\.0\.1/, not 0-1' "$work/check.out")"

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

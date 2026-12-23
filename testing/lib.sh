# Helpers for the release test scripts. Source it, don't run it.

# Evaluates a JavaScript expression over the JSON on stdin, as `d`, with the
# remaining arguments as `a`. Arrays print one item per line. The script stays
# on one line: Windows shims for node, such as Volta's, cut an argument at its
# first newline. MSYS_NO_PATHCONV stops Git Bash rewriting a /regex/ as a path.
js() {
  local script='let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { const d = JSON.parse(s); const a = process.argv.slice(1); const r = eval(a[0]); if (r !== undefined && r !== null) console.log(Array.isArray(r) ? r.join("\n") : String(r)); });'
  MSYS_NO_PATHCONV=1 node -e "$script" -- "$@"
}

# A regex of the option that the loop's question about each follow-up, after
# the final report, offers and no other question of the loop does: open it as
# a triage role's label, or without one, in English or Spanish, as the open
# intent's labels in answers.mjs, such as "Open as `needs-triage`", "Abrir
# ready-for-agent" or "Abrir: ready-for-agent". As an answers entry's `when`,
# it matches the line of that option's label in the question's text.
follow_ups_when='^[*_`]*(open( it)? (as|with|labell?ed|without( a)? label)|(abrir|crear)(lo)? (como|con|sin etiqueta)|(abrir(lo)?|open( it)?)[*_`]*:?[*_`]* [*_`]*(needs-triage|ready-for-agent|ready-for-human))([^a-z]|$)'

# Prints a `when` that fits a question offering an option for each intent
# given, a name in answers.mjs or option:<regex>, for questions that name no
# identifier, such as setup's (answers.mjs's offersWhen). A lookahead such as
# `(?=[\s\S]*ready-for-agent)` appended to it also asks for an identifier.
offers_when() {
  MSYS_NO_PATHCONV=1 node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { offersWhen } = await import(pathToFileURL(process.argv[1]).href); console.log(offersWhen(...process.argv.slice(2)))' "$(native_path "$(dirname "${BASH_SOURCE[0]}")/answers.mjs")" "$@"
}

# Sets the `when` of each of setup's questions, each told by the options it
# offers (offers_when), for run.sh's 1.1 and 1.4: the label offer, which
# names the label too; the go-ahead before committing; the branch-deletion
# question, the Yes/No one that offers no create option; Merge approval;
# Workers' two rounds, the same agent for every role, which names an agent, a
# worker or a role too, then the agent id; and Branch naming. The merge hook's
# offer of Add, Replace, Update or Remove beside Decline is run.sh's
# answer_hook_offer.
setup_questions() {
  setup_label_question="$(offers_when create)(?=[\\s\\S]*ready-for-agent)"
  setup_go_ahead_question=$(offers_when go-ahead stop)
  # Not the label offer, whose options may be "Sí, crearla" and "No".
  setup_deletion_question="$(offers_when yes no)(?!$(offers_when create))"
  setup_approval_question=$(offers_when 'option:^auto$' 'option:^ask$')
  # Round 1 names an agent, a worker or a role in a word of its own, unlike
  # ready-for-agent or docs/agents/: a line of another question, which seldom
  # does, can start with "El mismo" or "The same" too. It isn't round 2, whose
  # options or descriptions may start "All roles".
  setup_workers_question="$(offers_when same-agent)"'(?=[\s\S]*(^|[^a-z/-])(agent(e?s|e)?|workers?|rol(es?)?)([^a-z/-]|$))(?![\s\S]*^[*_`]*claude([^a-z0-9]|$))'
  setup_agent_question=$(offers_when 'option:^claude$')
  # Branch naming offers a pattern: a label that is one such as `<n>-<title>`,
  # starts with kebab, as in "kebab-case issue title", or names the title or
  # the number in words, as in "Número y título", "issue-número-título" or
  # "Title only", with no other words. Anchored, so that a description
  # holding `<branch>` doesn't count. Or it says Branch naming in its header
  # or question, whatever its options, which may be examples
  # such as `3-add-slugify`. Never Merge approval's or Workers' question, nor
  # the go-ahead, which can show shipping.md's Branch naming line.
  local branch_word='(issue|ticket|n|n[uú]mero|number|t[ií]tulo|title|kebab|case|slug|solo|only|just|prefijo|prefix|y|and|e|con|with|el|the|del|de|of)'
  setup_branch_pattern="option:^(kebab([^a-z].*)?|[^ ]*(<[a-z_-]+>|\\{[a-z_-]+\\})[^ ]*|(?=[^\\n]*(t[ií]tulo|title|n[uú]mero|number))($branch_word[ \\t+/_-]*)+)\$"
  setup_branch_question="(?<![\\s\\S])(?:$(offers_when "$setup_branch_pattern")|(?=(?:[^\\n]*\\n)?[^\\n]*branch[ -]naming([^a-z]|\$)))(?!$setup_go_ahead_question)(?!$setup_approval_question)(?!$setup_workers_question)(?!$setup_agent_question)"
}

# Prints a regex that fits a question whose title starts with a match of the
# regex <title>, after any markdown, any title when none is given. The title
# is the text the question quotes first, in «…», "…" or “…”, before its first
# sentence ends, such as «Add reverse(text)» in "Follow-up 2 de 4 — «Add
# reverse(text)» (de …". A question that quotes nothing in its first sentence
# has no title, and never fits, even if it quotes a same-code issue later. It
# fits a question's text (questionText in answers.mjs) and the question
# alone, as chosen_label reads it from the answering hook's log.
# answers.mjs's followUpTitle reads the same title.
#   (?<![\s\S]) anchors it at the start of the text, where ^ matches at the
# start of each line. A sentence ends at ., ? or ! before a space or a tab,
# not before the line break after a header.
follow_up_title_when() {
  printf '(?<![\\s\\S])(?=(?:(?![.?!][ \\t])[^«"“])*[«"“][*_`]*(?:%s)[^»"”\\n]*[»"”])\n' "${1:-}"
}

# The titles of 3.1's two follow-ups, the two out-of-scope requests of #3's
# note, as follow_up_title_when reads them: each starts with the request's
# verb, such as «Add reverse(text)» and «Separar src/index.js en un módulo por
# función», or, for the split, says one module per function. A word of the
# subject alone can stand in another follow-up's title, such as a worker's
# own «capitalize() splits surrogate pairs», or code such as `text.split(…)`
# or `[...text].reverse()`.
reverse_title='(add|añadir|agregar)\s[^»"”\n]*reverse'
split_title='(split|dividir|separar)\s|[^»"”\n]*(one module per|un m[oó]dulo por)'

# Prints a regex of the question about a follow-up (follow_ups_when, which
# matches the line of its open option) whose title starts with the regex <title>
# (follow_up_title_when), any title when none is given.
titled_follow_up_when() {
  printf '%s(?=[\\s\\S]*%s)\n' "$(follow_up_title_when "${1:-}")" "$follow_ups_when"
}

# Prints a regex of the question about each of 3.1's two follow-ups, the two
# out-of-scope requests of #3's note, each told by its title
# (titled_follow_up_when), not by words anywhere in its text: either question
# can offer to fold into #4, an open match, reverse()'s chain note
# can call src/index.js the library's module, and the split's can name
# reverse() among the functions it would move. reverse()'s title is
# reverse_title. The split's is split_title, and the question offers to fold
# it, an option that fulfils the fold intent (offers_when), such as "Fold
# into #4" or "Añadir al #4".
reverse_follow_up_when() {
  titled_follow_up_when "$reverse_title"
}
split_follow_up_when() {
  printf '%s%s\n' "$(titled_follow_up_when "$split_title")" "$(offers_when fold)"
}

# Splits the coordinator's JSON event log on stdin, from Claude Code or
# OpenCode, into what it wrote (said), the commands it ran (ran), the text of
# its last message with text (report), the text of its final report (final),
# or the tool calls that failed (failed), each as its tool and its command, if
# it has one.
# A message is one Claude Code message id, whose blocks can come
# in several events, or one OpenCode step, from its step_start event on. A
# Claude Code subagent's messages count as said but never as the report. The
# final report is the last message with text before the first question about
# a follow-up, the first AskUserQuestion with an option label follow_ups_when
# matches,
# counting the text that came before it in its own message; with no such
# question, it is the report. Claude Code marks a failed tool call's result
# is_error, and OpenCode gives the call the status error.
transcript() {
  local script='let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { const said = [], ran = [], failed = [], calls = {}, none = new RegExp(process.argv[2], "i"); let id = null, report = [], final = null; const addToReport = (m, t) => { if (m !== id) { id = m; report = []; } report.push(t); }; for (const line of s.split("\n")) { let e; try { e = JSON.parse(line); } catch { continue; } if (e.type === "assistant") for (const c of e.message.content) { if (c.type === "text") { said.push(c.text); if (!e.parent_tool_use_id) addToReport(e.message.id, c.text); } if (c.type === "tool_use") { if (final === null && !e.parent_tool_use_id && c.name === "AskUserQuestion" && (c.input.questions ?? []).some((q) => (q.options ?? []).some((o) => none.test(o.label ?? "")))) final = [...report]; calls[c.id] = c.name + (c.input.command ? ": " + c.input.command : ""); if (c.input.command) ran.push(c.name + ": " + c.input.command); } } if (e.type === "user" && Array.isArray(e.message.content)) for (const c of e.message.content) { if (c.type === "tool_result" && c.is_error) failed.push(calls[c.tool_use_id] ?? "unknown tool"); } if (e.type === "step_start") id = null; if (e.type === "text") { said.push(e.part.text); addToReport(e.part.messageID, e.part.text); } if (e.type === "tool_use" && e.part?.state?.input?.command) ran.push(e.part.state.input.command); if (e.type === "tool_use" && e.part?.state?.status === "error") failed.push((e.part.tool ?? "unknown tool") + (e.part.state.input?.command ? ": " + e.part.state.input.command : "")); } console.log({ said, ran, report, failed, final: final ?? report }[process.argv[1]].join("\n")); });'
  MSYS_NO_PATHCONV=1 node -e "$script" -- "$1" "$follow_ups_when"
}

# workers.mjs, which reads the Claude Code workers' transcripts, and the
# dispatches and worker-read calls in the coordinator's event log.
workers_mjs=$(dirname "${BASH_SOURCE[0]}")/workers.mjs

# Prints, as JSON, what the Claude Code worker transcript <file> holds: its
# dispatch id, whether its brief is an implement spec, and each worker_done it
# sent, with the .worker-done.md written before it (workers.mjs read).
worker_transcript() {
  MSYS_NO_PATHCONV=1 node "$(native_path "$workers_mjs")" read "$(native_path "$1")"
}

# Prints what is wrong with a worker's transcript, one problem per line, or
# nothing, from worker_transcript's JSON on stdin: it sent no worker_done, one
# was sent without --body-file .worker-done.md or with --body, or an implement
# worker's summary lacks a plain tdd: or code-review: line (workers.mjs
# problems).
worker_done_problems() {
  MSYS_NO_PATHCONV=1 node "$(native_path "$workers_mjs")" problems
}

# Prints each dispatch id (ctx_…) in the coordinator's event log on stdin,
# from Claude Code or OpenCode, once, with the agent of the worker-start call
# whose result gives it as its own dispatchId, or `unknown`, as `<dispatch>
# <agent>` lines, and, for a dispatch under which Orca reopened a finished
# worker's session for a send, the first dispatch of that session as a third
# field (workers.mjs dispatches).
coordinator_dispatches() {
  MSYS_NO_PATHCONV=1 node "$(native_path "$workers_mjs")" dispatches
}

# Prints the path of each transcript of the worker <dispatch>, one per line: a
# .jsonl in any folder directly under Claude Code's projects folder
# <projects>, modified at or after <since>, an ISO time, whose brief holds the
# dispatch id (workers.mjs find).
find_worker_transcripts() {
  MSYS_NO_PATHCONV=1 node "$(native_path "$workers_mjs")" find "$(native_path "$1")" "$2" "$3"
}

# Checks the transcript of each Claude Code worker the coordinator started,
# from its event log <log>, under Claude Code's projects folder <projects>,
# modified since <since>, the run's start (coordinator_dispatches,
# find_worker_transcripts, worker_done_problems). Prints `ok    …` for each
# transcript that passes, and `skip  …` for a worker whose agent isn't
# claude (ADR 0008), whose agent no worker-start result names and that has
# no transcript, or under which Orca reopened another dispatch's session,
# whose transcript holds its worker_done. Prints `FAIL  …` on stderr for each
# problem, naming the dispatch and the transcript, for a Claude Code worker
# with no transcript, and for a log or transcript workers.mjs couldn't read,
# and then returns 1.
check_workers() {
  local log=$1 projects=$2 since=$3 dispatches dispatch agent reopens files file json problems failed=0 count lines line
  dispatches=$(coordinator_dispatches < "$log") \
    || { echo "FAIL  workers: couldn't read the dispatches in $log" >&2; return 1; }
  while read -r dispatch agent reopens; do
    [ -n "$dispatch" ] || continue
    if [ -n "$reopens" ]; then
      echo "skip  worker $dispatch: Orca reopened $reopens's session under it for a send, so $reopens's transcript holds its worker_done"
      continue
    fi
    if [ "$agent" != claude ] && [ "$agent" != unknown ]; then
      echo "skip  worker $dispatch: its agent is $agent, and run.sh reads Claude Code workers' transcripts only"
      continue
    fi
    files=$(find_worker_transcripts "$projects" "$since" "$dispatch") \
      || { echo "FAIL  worker $dispatch: couldn't look for its transcript under $(native_path "$projects")" >&2; failed=1; continue; }
    if [ -z "$files" ]; then
      if [ "$agent" = unknown ]; then
        echo "skip  worker $dispatch: no worker-start result names its agent, and no transcript has its id"
      else
        echo "FAIL  worker $dispatch: its agent is claude, and no transcript under $(native_path "$projects") modified since $since has its id in its brief" >&2
        failed=1
      fi
      continue
    fi
    while IFS= read -r file; do
      if ! json=$(worker_transcript "$file") || ! problems=$(printf '%s' "$json" | worker_done_problems); then
        echo "FAIL  worker $dispatch ($file): couldn't read its transcript" >&2
        failed=1
        continue
      fi
      if [ -n "$problems" ]; then
        while IFS= read -r line; do echo "FAIL  worker $dispatch ($file): $line" >&2; done <<<"$problems"
        failed=1
        continue
      fi
      count=$(printf '%s' "$json" | js 'd.sends.length')
      lines=$(printf '%s' "$json" | js 'd.implement ? ", with plain tdd: and code-review: lines" : ""')
      echo "ok    worker $dispatch sent $count worker_done from .worker-done.md$lines ($file)"
    done <<<"$files"
  done <<<"$dispatches"
  return "$failed"
}

# Prints each `orca orchestration worker-read` in the coordinator's event log
# on stdin, from Claude Code or OpenCode, as `<dispatch> <first> <command>`
# lines: the dispatch it read and the first dispatch of that one's session,
# both `hidden` when the call doesn't show the id, and the command (workers.mjs
# worker-reads).
coordinator_reads() {
  MSYS_NO_PATHCONV=1 node "$(native_path "$workers_mjs")" worker-reads
}

# Checks that the coordinator read no implement worker's output, from its
# event log <log>: it takes the tdd: and code-review: lines from the summary,
# and only one that lacks them, or garbles them, would make it read the
# output. An implement worker is
# told by its brief, in its transcript under Claude Code's projects folder
# <projects>, modified since <since>, the run's start (coordinator_reads,
# find_worker_transcripts, worker_transcript). Prints `ok    …` for a
# worker-read of another worker, such as a PR or fix worker, and `skip  …` for
# one whose worker it can't tell: the call hides the dispatch id, or the
# worker has no transcript, as an OpenCode one (ADR 0008). Prints `FAIL  …` on
# stderr for each worker-read of an implement worker, and for a log or
# transcript workers.mjs couldn't read, and then returns 1.
check_worker_reads() {
  local log=$1 projects=$2 since=$3 reads dispatch first command files file json implement failed=0
  reads=$(coordinator_reads < "$log") \
    || { echo "FAIL  worker-read: couldn't read the commands in $log" >&2; return 1; }
  while read -r dispatch first command; do
    [ -n "$dispatch" ] || continue
    if [ "$dispatch" = hidden ]; then
      echo "skip  worker-read of a dispatch the call hides, so it may be an implement worker's: $command"
      continue
    fi
    files=$(find_worker_transcripts "$projects" "$since" "$first") \
      || { echo "FAIL  worker-read of $dispatch: couldn't look for its transcript under $(native_path "$projects")" >&2; failed=1; continue; }
    if [ -z "$files" ]; then
      echo "skip  worker-read of $dispatch, which has no Claude Code transcript, so it may be an implement worker's: $command"
      continue
    fi
    while IFS= read -r file; do
      if ! json=$(worker_transcript "$file") || ! implement=$(printf '%s' "$json" | js 'd.implement'); then
        echo "FAIL  worker-read of $dispatch ($file): couldn't read its transcript" >&2
        failed=1
      elif [ "$implement" = true ]; then
        echo "FAIL  worker-read of $dispatch, an implement worker's ($file): $command" >&2
        failed=1
      else
        echo "ok    worker-read of $dispatch, not an implement worker's"
      fi
    done <<<"$files"
  done <<<"$reads"
  return "$failed"
}

# Prints the first line of <file> that matches the extended regex <regex>,
# case ignored, or nothing.
first_match() {
  grep -Ei -m 1 -- "$1" "$2" || true
}

# Prints how many lines of <file> match the extended regex <regex>, case
# ignored: two matches on one line count as one.
matching_lines() {
  grep -Eic -- "$1" "$2" || true
}

# Matches a command that creates a Run: run-create with its --objective, which
# Orca requires, or continued on the next line, where grep can't see it. A
# lookup such as `run-create --help` creates none.
creates_run='run-create[^;&|]*(--objective| [\\`]$)'

# Matches a `git commit` command: git, its global options, such as -C <path> or
# -c <key=value>, quoted or not, then commit as the subcommand, never past a ;,
# & or | outside quotes or $(…). A lookup of mergeCommitAllowed after a git
# command, or `git log --grep commit`, makes none. grep and JavaScript
# (answered.mjs) both read it, without case.
# git_option_value is an option's value: quoted, a $(…), or plain, with any
# space in it escaped.
git_option_value=$'("[^"]*"|\'[^\']*\'|\\$\\([^)]*\\)|\\\\ |[^ "\';&|(])+'
creates_commit="(^|[^a-z0-9_.-])git( +(-c|--git-dir|--work-tree) +$git_option_value| +(-p|--[a-z-]+(=$git_option_value)?))* +commit([^a-z0-9_.=/-]|\$)"

# Checks the coordinator's output for verify.sh's --expect, --absent, --once
# and --absent-between, given as <kind> <file> <regex> entries, or `between
# <file> <from> <regex> <to>`, one after another, in the order they were
# given. Prints `ok    …` for each check that passes, and stops at the first
# that fails: prints `FAIL  …` on stderr and returns 1.
check_logs() {
  local kind file regex passed failed line count from to start end
  while [ $# -ge 3 ]; do
    kind=$1 file=$2 regex=$3 failed=''
    shift 3
    case $kind in
      expect)
        passed="matches /$regex/"
        if [ ! -s "$file" ]; then
          failed="$file is missing or empty"
        elif ! grep -Eiq -- "$regex" "$file"; then
          failed="nothing matches /$regex/ in $file"
        fi
        ;;
      absent)
        passed="has nothing that matches /$regex/"
        if [ ! -e "$file" ]; then
          failed="$file is missing"
        else
          line=$(first_match "$regex" "$file")
          [ -z "$line" ] || failed="/$regex/ matches \"$line\" in $file"
        fi
        ;;
      once)
        passed="matches /$regex/ on one line"
        if [ ! -e "$file" ]; then
          failed="$file is missing"
        else
          count=$(matching_lines "$regex" "$file")
          [ "$count" = 1 ] || failed="/$regex/ matches $count lines in $file, not one"
        fi
        ;;
      between)
        # No line between the first line that matches <from> and the next one
        # that matches <to> matches <regex>.
        [ $# -ge 2 ] || { echo "FAIL  coordinator output: between needs a regex and an end mark" >&2; return 1; }
        from=$regex regex=$1 to=$2
        shift 2
        passed="has nothing that matches /$regex/ between /$from/ and /$to/"
        if [ ! -e "$file" ]; then
          failed="$file is missing"
        else
          start=$(grep -Ein -m 1 -- "$from" "$file" | cut -d: -f1 || true)
          end=''
          [ -z "$start" ] || end=$(tail -n "+$((start + 1))" "$file" | grep -Ein -m 1 -- "$to" | cut -d: -f1 || true)
          if [ -z "$start" ]; then
            failed="nothing matches /$from/ in $file"
          elif [ -z "$end" ]; then
            failed="nothing matches /$to/ after /$from/ in $file"
          elif [ "$end" -gt 1 ]; then
            line=$(sed -n "$((start + 1)),$((start + end - 1))p" "$file" | grep -Ei -m 1 -- "$regex" || true)
            [ -z "$line" ] || failed="/$regex/ matches \"$line\" between /$from/ and /$to/ in $file"
          fi
        fi
        ;;
      before)
        # Some line before the first line that matches <mark> matches <regex>.
        [ $# -ge 1 ] || { echo "FAIL  coordinator output: before needs an end mark" >&2; return 1; }
        to=$1
        shift
        passed="matches /$regex/ before /$to/"
        if [ ! -e "$file" ]; then
          failed="$file is missing"
        else
          end=$(grep -Ein -m 1 -- "$to" "$file" | cut -d: -f1 || true)
          if [ -z "$end" ]; then
            failed="nothing matches /$to/ in $file"
          else
            # Captured, not grep -q: an early match closes the pipe on head,
            # which pipefail would count as no match.
            line=$(head -n "$((end - 1))" "$file" | grep -Ei -m 1 -- "$regex" || true)
            [ -n "$line" ] || failed="nothing matches /$regex/ before /$to/ in $file"
          fi
        fi
        ;;
      *) failed="unknown check $kind" ;;
    esac
    if [ -n "$failed" ]; then
      echo "FAIL  coordinator output: $failed" >&2
      return 1
    fi
    echo "ok    coordinator output $passed ($(basename "$file"))"
  done
}

# Prints each of the PR numbers after <file> that the file doesn't link, as
# /pull/<n> not followed by a digit, one per line.
unlinked_prs() {
  local file=$1 pr
  shift
  for pr in "$@"; do
    grep -Eq -- "/pull/$pr([^0-9]|$)" "$file" || echo "$pr"
  done
}

# Succeeds when <file> gives <command> exactly, not followed by more of a
# branch name, such as a cleanup the harness refused for the user to run. A
# branch name never ends in a dot, so a dot that ends the text or comes before
# anything but a name character ends a sentence.
gives_command() {
  C=$2 awk '
    { s = $0; while ((i = index(s, ENVIRON["C"])) > 0) {
        s = substr(s, i + length(ENVIRON["C"]))
        if (s !~ /^([A-Za-z0-9_\/-]|\.[A-Za-z0-9_\/-])/) { found = 1; exit }
    } }
    END { exit !found }' "$1"
}

# Prints the number of each issue created at or after <since>, one per line,
# from the JSON of `gh issue list --json number,createdAt` on stdin, leaving
# out the issue numbers given as the arguments after <since>.
issues_opened() {
  js 'd.filter((i) => i.createdAt >= a[1] && !a.slice(2).includes(String(i.number))).map((i) => i.number)' "$@"
}

# The comments on issues posted at or after a[1], from the JSON of `gh api
# repos/<repo>/issues/comments --paginate --slurp` as `d`: an array of pages,
# or one array. Comments on PRs, which the same API lists, don't count, nor
# does the loop's `Shipped in #<pr>` on a ticket its merge left open.
issue_comments_js='d.flat().filter((c) => c.created_at >= a[1] && c.html_url.includes("/issues/") && !/^Shipped in #\d+$/.test(c.body.trim()))'

# Prints the number of each issue commented on at or after <since>, once,
# from the JSON of `gh api repos/<repo>/issues/comments --paginate --slurp`
# on stdin, as issue_comments_js counts them.
comments_posted() {
  js "$issue_comments_js"'.map((c) => c.issue_url.split("/").pop()).filter((n, i, all) => all.indexOf(n) === i)' "$@"
}

# Prints, as a JSON array, the bodies of the comments posted on issue <n> at
# or after <since>, from the same JSON as comments_posted, which it counts
# alike.
comments_on() {
  js 'JSON.stringify('"$issue_comments_js"'.filter((c) => c.issue_url.split("/").pop() === a[2]).map((c) => c.body))' "$@"
}

# Prints what is wrong with a follow-up the loop opened or folded, one problem
# per line, or nothing, from its JSON on stdin: `body`, and an opened issue's
# `title` and `labels` (names, or objects with a name). Its title or body
# names the extended regex <regex>, case ignored. Its body has a `## What
# happened` and a `## Where` section, and its last line is <found>, such as
# `Found while shipping #3 (PR #12)`. An issue has the label <label>, the one
# the user chose, and no other of triage_labels. Its body has an `## Agent
# Brief` section when <label> is ready-for-agent or ready-for-human, whose
# body is ready-for-agent's plus why an agent can't do it, and none when it is
# needs-triage. A comment, a fold, is written as a needs-triage body. The
# sandbox's labels are the roles' names, as its triage-labels.md maps them.
follow_up_problems() {
  js 'const body = d.body ?? ""; const last = body.trimEnd().split("\n").pop().trim(); const labels = d.labels ? d.labels.map((l) => l.name ?? l) : null; const label = labels ? a[3] : "needs-triage"; const brief = /^## Agent Brief\s*$/m.test(body); const briefed = label === "ready-for-agent" || label === "ready-for-human"; [!new RegExp(a[2], "im").test([d.title ?? "", body].join("\n")) && `names nothing that matches /${a[2]}/`, !/^## What happened\s*$/m.test(body) && "has no ## What happened section", !/^## Where\s*$/m.test(body) && "has no ## Where section", last !== a[1] && `ends with "${last}", not "${a[1]}"`, labels && !labels.includes(label) && `lacks the ${label} label`, ...(labels ?? []).filter((l) => l !== label && a.slice(4).includes(l)).map((l) => `has the ${l} label too`), briefed && !brief && `has no ## Agent Brief section, which the label ${label} asks for`, !briefed && brief && "has an ## Agent Brief section, which a needs-triage body leaves out"].filter(Boolean)' "$1" "$2" "${3:-}" $triage_labels
}

# The labels of the triage roles the loop can open a follow-up as, which are
# the roles' names in the sandbox. The sandbox lacks ready-for-human, so the
# loop never offers it there.
triage_labels='needs-triage ready-for-agent ready-for-human'

# Prints the triage role's label that the answer to the question about a
# follow-up named, from the answering hook's log on stdin (ask-hook.mjs): the
# last pick whose question matches the regex <regex>, case ignored, and whose
# answer names one of <labels…>, triage_labels by default. With several in
# the answer, such as "Open as `agent-ready` (ready-for-agent)", the first one
# in it: the repo's label, before the role in brackets. Nothing when no pick
# names one.
chosen_label() {
  local regex=$1
  shift
  # shellcheck disable=SC2086
  [ $# -gt 0 ] || set -- $triage_labels
  local script='let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { const [regex, ...labels] = process.argv.slice(1); const found = s.split("\n").flatMap((line) => { try { return JSON.parse(line).picks ?? []; } catch { return []; } }).filter((p) => new RegExp(regex, "i").test(p.question ?? "")).map((p) => labels.map((l) => [String(p.answer ?? "").search(new RegExp("(^|[^a-z0-9-])" + l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9-]|$)", "i")), l]).filter(([at]) => at >= 0).sort(([x], [y]) => x - y).map(([, l]) => l)[0]).filter(Boolean); if (found.length > 0) console.log(found[found.length - 1]); });'
  MSYS_NO_PATHCONV=1 node -e "$script" -- "$regex" "$@"
}

# Prints the body of the sandbox ticket file <file>, as `sandbox.sh reset`
# writes it: from the third line on, without carriage returns.
ticket_body() {
  tail -n +3 "$1" | tr -d '\r'
}

# Prints what changed in a sandbox ticket since the reset, one problem per
# line, or nothing, from `gh issue view <n> --json body,labels` on stdin: its
# body isn't ticket_body of its file <file> in testing/tickets/, or its labels
# aren't ready-for-agent alone. node reads the body from a file: an argument
# would be cut at its first newline (see js).
ticket_problems() {
  local file=$1 body
  body=$(mktemp)
  ticket_body "$file" > "$body"
  js 'const labels = d.labels.map((l) => l.name).sort().join(" "); [d.body.replace(/\r/g, "").trimEnd() !== require("fs").readFileSync(a[1], "utf8").trimEnd() && `its body isn'"'"'t ${a[2]}'"'"'s`, labels !== "ready-for-agent" && `its labels are ${labels || "none"}, not ready-for-agent`].filter(Boolean)' "$(native_path "$body")" "tickets/$(basename "$file")"
  rm -f "$body"
}

# The branch setup-ship-tickets opens its PR from.
setup_branch=agents/shipping-config

# Prints what is wrong with the PRs a setup run opened, one problem per line,
# or nothing, from the JSON of `gh pr list --json number,state,headRefName`
# on stdin, keeping only the run's: `open` wants one open PR from
# setup_branch and no other, `none` no PR at all.
setup_prs_problems() {
  js 'const setup = d.filter((p) => p.headRefName === a[2]); const others = d.filter((p) => p.headRefName !== a[2]).map((p) => `the run opened #${p.number} from ${p.headRefName} besides the setup PR`); if (a[1] === "none") d.map((p) => `the run opened #${p.number} from ${p.headRefName}, and should open no PR`); else if (setup.length !== 1) [setup.length === 0 ? `the run opened no PR, not one from ${a[2]}` : `the run opened ${setup.length} PRs from ${a[2]}, not one`, ...others]; else [setup[0].state !== "OPEN" && `the PR from ${a[2]}, #${setup[0].number}, is ${setup[0].state}, not open`, ...others].filter(Boolean)' "$1" "$setup_branch"
}

# Prints what is wrong with a PR's body, from the PR's JSON on stdin: it has
# no line that matches the JavaScript regex <regex>, case ignored.
pr_body_problems() {
  js 'new RegExp(a[1], "im").test(d.body ?? "") ? undefined : `its body has nothing that matches /${a[1]}/`' "$1"
}

# Prints what is wrong with the paths on stdin, one per line, against the
# paths given as arguments: each path on stdin that isn't among them, then
# each of them missing from stdin.
path_set_problems() {
  local got want
  got=$(tr -d '\r' | sed '/^$/d' | sort -u)
  want=$(printf '%s\n' "$@" | sort -u)
  comm -23 <(echo "$got") <(echo "$want") | sed 's/.*/changes &, which it should leave/'
  comm -13 <(echo "$got") <(echo "$want") | sed "s/.*/doesn't change &/"
}

# Prints a problem unless the label <name> is among the JSON of `gh label
# list --json name` on stdin.
label_problems() {
  js 'd.some((l) => l.name === a[1]) ? undefined : `the label ${a[1]} is missing`' "$1"
}

# Prints a problem unless GitHub's Automatically delete head branches is
# <true|false>, from the JSON of `gh repo view --json deleteBranchOnMerge` on
# stdin.
delete_branch_problems() {
  js 'String(d.deleteBranchOnMerge) === a[1] ? undefined : `Automatically delete head branches is ${d.deleteBranchOnMerge}, not ${a[1]}`' "$1"
}

# Prints what is wrong with the fields of the shipping.md <file>, one problem
# per line, or nothing: for each <field>=<regex> after it, the file has a line
# `- **<field>:** <value>` whose value matches the regex, case ignored.
shipping_field_problems() {
  local file=$1
  shift
  MSYS_NO_PATHCONV=1 node -e 'const lines = require("fs").readFileSync(process.argv[1], "utf8").replace(/\r/g, "").split("\n"); for (const spec of process.argv.slice(2)) { const at = spec.indexOf("="); const field = spec.slice(0, at), regex = spec.slice(at + 1), start = `- **${field}:**`; const line = lines.find((l) => l.startsWith(start)); if (!line) { console.log(`has no ${field} field`); continue; } const value = line.slice(start.length).trim(); if (!new RegExp(regex, "i").test(value)) console.log(`${field} is "${value}", which doesn\x27t match /${regex}/`); }' \
    -- "$(native_path "$file")" "$@"
}

# Prints each line that differs between the shipping.md files <base> and
# <head>, line endings aside, and isn't a line of one of the <field>s given
# after them, `- **<field>:** …`.
changed_fields_problems() {
  local base=$1 head=$2 line field ok
  shift 2
  # diff exits 1 when the files differ, which pipefail would take for a
  # failure; 2 is trouble.
  { diff <(tr -d '\r' < "$base") <(tr -d '\r' < "$head") || [ $? -eq 1 ]; } | sed -n 's/^[<>] //p' | while IFS= read -r line; do
    ok=false
    for field in "$@"; do
      case $line in "- **$field:**"*) ok=true ;; esac
    done
    $ok || echo "changes a line of no field given: \"$line\""
  done
}

# Prints what is wrong with the shipping.md <file> against the shipping
# template <template>, one problem per line, or nothing: after its title it
# opens with the template's "Read by" line, the only one it has, it has every
# field of the template's, and it keeps none of the template's placeholder
# text, such as its paragraph about running setup. "e.g." is a placeholder only
# where a field's value starts with it: after that, it gives an example.
template_problems() {
  MSYS_NO_PATHCONV=1 node -e 'const read = (f) => require("fs").readFileSync(f, "utf8").replace(/\r/g, "").split("\n"); const lines = read(process.argv[1]), template = read(process.argv[2]); const readBy = template.find((l) => l.startsWith("Read by")); const title = lines.findIndex((l) => l.startsWith("# ")); const first = lines.slice(title + 1).find((l) => l.trim() !== "") ?? ""; const out = []; if (first.trim() !== readBy) out.push(`doesn\x27t open with "${readBy}" but with "${first}"`); const count = lines.filter((l) => l.startsWith("Read by")).length; if (count !== 1) out.push(`has ${count} "Read by" lines, not one`); for (const m of template.map((l) => /^- \*\*([^*]+):\*\*/.exec(l)).filter(Boolean)) if (!lines.some((l) => l.startsWith(`- **${m[1]}:**`))) out.push(`has no ${m[1]} field`); const text = lines.join("\n"); const keeps = (p) => p === "e.g." ? lines.some((l) => /^- \*\*[^*]+:\*\* *e\.g\./.test(l)) : text.includes(p); for (const p of ["fill this in", "e.g.", "` | `", "how to derive the worktree", "one id for every role", "the sections, in order, and what each holds"]) if (keeps(p)) out.push(`keeps the placeholder "${p}"`); console.log(out.join("\n"));' \
    -- "$(native_path "$1")" "$(native_path "$2")" | sed '/^$/d'
}

# Prints a problem unless the merge hook script <copy> is the skill's copy
# <skill>, line endings aside.
hook_script_problems() {
  cmp -s <(tr -d '\r' < "$1") <(tr -d '\r' < "$2") || echo "differs from the skill's copy"
}

# Prints what is wrong with the .claude/settings.json <file>, or nothing: it
# holds the hooks of <expected>, the merge hook's two entries, in any order
# and with their keys in any order, and no other key, not even an empty
# permissions. run.sh gives the sandbox's own .claude/settings.json as
# <expected>, which holds the entries SKILL.md gives.
settings_hooks_only_problems() {
  MSYS_NO_PATHCONV=1 node -e 'const fs = require("fs"); let d; try { d = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { console.log("isn\x27t JSON"); process.exit(0); } const want = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v); const entries = (s) => JSON.stringify(canon(Object.fromEntries(Object.entries(s.hooks ?? {}).map(([event, list]) => [event, Array.isArray(list) ? list.map((e) => JSON.stringify(canon(e))).sort() : list])))); const others = Object.keys(d ?? {}).filter((k) => k !== "hooks"); if (others.length > 0) console.log(`holds ${others.join(", ")} besides hooks`); else if (entries(d) !== entries(want)) console.log("its hooks aren\x27t the merge hook\x27s two entries");' \
    -- "$(native_path "$1")" "$(native_path "$2")"
}

# Prints what is wrong with the .claude/settings.json <file> after setup's
# Remove, or nothing: the file is deleted, or is JSON with no permissions and
# no hooks. Other keys may stay.
settings_none_problems() {
  [ -e "$1" ] || return 0
  MSYS_NO_PATHCONV=1 node -e 'const fs = require("fs"); let d; try { d = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { console.log("isn\x27t JSON"); process.exit(0); } for (const key of ["permissions", "hooks"]) if (d && typeof d === "object" && Object.hasOwn(d, key)) console.log(`holds ${key}`);' \
    -- "$(native_path "$1")"
}

# Prints a problem unless git's eol attribute of <path> in the checkout <dir>
# is lf.
lf_attribute_problems() {
  local eol
  eol=$(git -C "$1" check-attr eol -- "$2" | sed 's/^.*: eol: //')
  [ "$eol" = lf ] || echo "git check-attr eol gives $eol for $2, not lf"
}

# Prints each git worktree of the checkout <clone> besides the checkout
# itself, as its path and its branch, one per line.
worktrees_left() {
  git -C "$1" worktree list --porcelain | awk '
    /^worktree / { path = substr($0, 10); n++ }
    /^branch / { branch = substr($0, 8); sub("^refs/heads/", "", branch) }
    /^$/ { if (n > 1) print path " (" (branch == "" ? "detached" : branch) ")"; branch = "" }'
}

# Sets the field <field> of docs/agents/shipping.md, in the current folder, to
# <value>, the text after `- **<field>:** `. Fails when the file has no such
# line.
set_shipping_field() {
  local file=docs/agents/shipping.md
  grep -q "^- \*\*$1:\*\* " "$file" || { echo "$file has no $1 field" >&2; return 1; }
  F=$1 V=$2 awk 'index($0, "- **" ENVIRON["F"] ":** ") == 1 { print "- **" ENVIRON["F"] ":** " ENVIRON["V"]; next } { print }' \
    "$file" > "$file.new" && mv "$file.new" "$file"
}

# Puts the merge rule an older setup wrote in place of the merge hook, in the
# current folder: no .claude/hooks/, and .claude/settings.json holds only the
# rule's two entries.
merge_rule_only() {
  rm -rf .claude/hooks
  printf '%s\n' '{"permissions": {"allow": ["Bash(gh pr merge * --squash)", "PowerShell(gh pr merge * --squash)"]}}' > .claude/settings.json
}

# Fails, saying why on stderr, unless .claude/hooks/merge-hook.sh, in the
# current folder, is the skill's copy, line endings aside. With Merge approval
# `auto`, setup offers Update for any other script.
skill_hook_in_place() {
  local problems
  problems=$(hook_script_problems .claude/hooks/merge-hook.sh "$(dirname "${BASH_SOURCE[0]}")/../skills/setup-ship-tickets/merge-hook.sh" 2>&1)
  [ -z "$problems" ] || { echo "the sandbox's .claude/hooks/merge-hook.sh differs from the skill's copy, so setup would offer Update: its baseline predates the skill's script" >&2; return 1; }
}

# Edits a checkout of the sandbox's main as the reset leaves it, in the
# current folder, into a state of TESTING.md 1.4, which run.sh's 1.4-<state>
# case commits on main before setup runs:
#   replace  Merge approval `auto`; no .claude/hooks/; .claude/settings.json
#            holds only the merge rule. The sandbox's .gitattributes already
#            forces LF on every path, and has no hook line to delete.
#   update   Merge approval `auto`; the second line of
#            .claude/hooks/merge-hook.sh changed.
#   remove   Merge approval `ask`, as the reset leaves it; .claude/ as in
#            replace.
#   nothing, branch-deletion
#            Merge approval `auto`; the rest as the reset leaves it.
#   keeps-wording
#            Merge approval `auto`; After merge deletes the branch in other
#            words than setup writes.
# after-merge keeps the reset's main, so it has no state here. Fails, saying
# why on stderr, for any other state, when a file it edits is missing, or
# when a state that keeps the reset's hook with Merge approval `auto` finds a
# script other than the skill's (skill_hook_in_place).
setup_state() {
  local state=$1
  case $state in
    replace)
      set_shipping_field 'Merge approval' '`auto`' || return 1
      merge_rule_only
      ;;
    update)
      set_shipping_field 'Merge approval' '`auto`' || return 1
      sed '2s/.*/# Changed by the release test: setup offers to update it (TESTING.md 1.4)./' \
        .claude/hooks/merge-hook.sh > .claude/hooks/merge-hook.sh.new || return 1
      mv .claude/hooks/merge-hook.sh.new .claude/hooks/merge-hook.sh
      ;;
    remove) merge_rule_only ;;
    nothing | branch-deletion)
      skill_hook_in_place || return 1
      set_shipping_field 'Merge approval' '`auto`'
      ;;
    keeps-wording)
      skill_hook_in_place || return 1
      set_shipping_field 'Merge approval' '`auto`' || return 1
      set_shipping_field 'After merge' 'run `git push origin --delete <branch>` once the PR merges.'
      ;;
    *) echo "no 1.4 state $state" >&2; return 1 ;;
  esac
}

# Prints the name of each branch other than main, one per line, from the JSON
# of `gh api repos/<repo>/branches --paginate --slurp` on stdin: an array of
# pages, or one array.
branches_left() {
  js 'd.flat().map((b) => b.name).filter((n) => n !== "main")'
}

# Prints an extended regex that matches any of the versions given as
# arguments, such as 0.9.0, but not inside a longer version: neither 10.9.0
# nor 0.9.0.1 matches, and a period ending a sentence does.
version_regex() {
  local v alternatives=''
  for v in "$@"; do alternatives+="${alternatives:+|}${v//./\\.}"; done
  printf '(^|[^0-9.])(%s)(\\.?([^0-9.]|$))\n' "$alternatives"
}

# Prints an extended regex that matches the GitHub login <login> as a word,
# bare, after an @ or in backticks, and before a period that ends a sentence.
# It doesn't match inside a URL or an owner/repo, such as
# github.com/<login>/sandbox, a plugin id such as agent-skills@<login>, a
# Windows path, or a host name: a login holds only letters, digits and
# hyphens, and a slash, a backslash or a dot next to it means a path or a
# name, as does an @ right after a word.
login_regex() {
  local edge='/\\A-Za-z0-9._'
  printf '(^|[^%s@-]|(^|[^%s-])@)%s([^%s-]|\\.([^A-Za-z0-9_-]|$)|$)\n' "$edge" "$edge" "$1" "$edge"
}

# Prints an extended regex that matches the path <path> as a coordinator may
# write it: with forward slashes or backslashes, and with or without its
# drive letter.
path_regex() {
  MSYS_NO_PATHCONV=1 node -e 'console.log(process.argv[1].replace(/^[A-Za-z]:/, "").split(/[\\/]+/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\\\/]+"))' -- "$1"
}

# Prints a regex that matches the title of the sandbox ticket file <file>,
# from its first line, `# <title>`, as plain text.
ticket_title_regex() {
  MSYS_NO_PATHCONV=1 node -e 'console.log(process.argv[1].replace(/\r/g, "").replace(/^# /, "").replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&"))' -- "$(head -n 1 "$1")"
}

# Prints a version_regex of each enabled agent-skills install's version, from
# the JSON of `claude plugin list --json` on stdin. Prints nothing when none
# is enabled.
plugin_version_regex() {
  local versions
  versions=$(js '[...new Set(d.filter((p) => p.id.startsWith("agent-skills@") && p.enabled).map((p) => p.version))]')
  [ -z "$versions" ] || version_regex $versions
}

# shipping.md's Merge approval as 1.1 answers it, as a verify.sh --field:
# `auto`, perhaps closing with a note in parentheses, as the template's
# values do, then perhaps punctuation such as a full stop, but no other word.
merge_approval_auto='Merge approval=^`auto`( \([^)]*\))?[^a-z]*$'

# shipping.md's After merge as setup writes it once GitHub deletes the
# branch, as a verify.sh --field: "nothing", perhaps in quotes or closing
# with a note in parentheses, then perhaps punctuation such as a full stop,
# but no other word.
after_merge_nothing='After merge=^[^a-z]*nothing[^a-z]*( \([^)]*\))?[^a-z]*$'

# Turns GitHub's Automatically delete head branches on or off in
# <owner/repo>, as <true|false> says. It doesn't check the result: a caller
# that needs the setting on asks GitHub itself.
set_delete_branch_on_merge() {
  gh api --method PATCH "repos/$1" -F delete_branch_on_merge="$2" >/dev/null
}

# The steps the two sandboxes' scripts share, sandbox.sh for ship-tickets and
# route-sandbox.sh for route-tickets, so that a fix to one lands in both. A
# sandbox's tickets are a folder of files, <n>.md for issue #n.

# Creates the private repo <owner/repo> from a copy of the fixture folder
# <fixture> at <folder>: one commit, <message>, pushed as main and tagged
# baseline, which reset_main puts main back on. With <command>, runs it in the
# copy before the commit, to add what the fixture doesn't hold.
create_repo() {
  local repo=$1 fixture=$2 folder=$3 message=$4 command=${5-}
  echo "Creating $repo"
  cp -r "$fixture" "$folder"
  (
    cd "$folder"
    [ -z "$command" ] || "$command"
    git init --quiet -b main
    git add -A
    git commit --quiet -m "$message"
    git tag baseline
    gh repo create "$repo" --private --source . --push >/dev/null
    git push --quiet origin baseline
  )
}

# Closes each open PR of <owner/repo>.
close_open_prs() {
  local repo=$1 pr
  echo "Closing open PRs"
  for pr in $(gh pr list --repo "$repo" --state open --json number --jq '.[].number'); do
    gh pr close "$pr" --repo "$repo" --comment "Closed by sandbox reset." >/dev/null 2>&1
    echo "  closed #$pr"
  done
}

# Force-pushes main of <owner/repo> back to the baseline tag, from a new clone
# at <clone>, and deletes every other branch. With <command>, runs it in the
# clone, on baseline, before the push, to add the commits a test run needs.
reset_main() {
  local repo=$1 clone=$2 command=${3-}
  echo "Resetting main to the baseline tag"
  rm -rf "$clone"
  git clone --quiet "https://github.com/$repo.git" "$clone"
  (
    cd "$clone"
    git checkout --quiet -B main baseline
    [ -z "$command" ] || "$command"
    git push --quiet --force origin main

    echo "Deleting branches other than main"
    local branch
    for branch in $(gh api "repos/$repo/branches" --paginate --jq '.[].name'); do
      if [ "$branch" != main ]; then
        git push --quiet origin --delete "$branch"
        echo "  deleted $branch"
      fi
    done
  )
}

# Creates the triage labels <labels…> in <owner/repo>, or sets their color
# and description again, as the default triage labels have them.
create_triage_labels() {
  local repo=$1 label color description
  shift
  for label in "$@"; do
    case $label in
      ready-for-agent) color=0e8a16 description="Fully specified, ready for an AFK agent" ;;
      ready-for-human) color=1d76db description="Requires human implementation" ;;
      needs-triage) color=d4c5f9 description="Maintainer needs to evaluate this issue" ;;
      *) echo "create_triage_labels: no color for $label" >&2; return 1 ;;
    esac
    gh label create "$label" --repo "$repo" --force --color "$color" --description "$description" >/dev/null
  done
}

# Prints the path of each ticket file in the folder <tickets>, in issue order.
ticket_files() {
  ls "$1"/[0-9]*.md | sort -V
}

# Puts the issue of the ticket file <file> in <owner/repo> back as the file
# gives it: the title <title> and the body in the file <body>, open, with no
# comments, assignees or milestone, and <label> as its only label, or none
# when <label> is empty. Creates the issue when it doesn't exist. When GitHub
# gives the new one another number than the file's, says so on stderr and
# returns 1.
reset_ticket() {
  local repo=$1 file=$2 title=$3 body=$4 label=$5 n url id login stale_label
  n=$(basename "$file" .md)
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
      # The file as its folder and name, such as tickets/4.md.
      echo "Created $url, but ${file#"${file%/*/*}"/} expects issue #$n." >&2
      return 1
    fi
  fi

  # A run's in-flight tickets have an assignee.
  for login in $(gh issue view "$n" --repo "$repo" --json assignees --jq '.assignees[].login'); do
    gh issue edit "$n" --repo "$repo" --remove-assignee "$login" >/dev/null
  done
  for stale_label in $(gh issue view "$n" --repo "$repo" --json labels --jq '.labels[].name'); do
    [ "$stale_label" = "$label" ] || gh issue edit "$n" --repo "$repo" --remove-label "$stale_label" >/dev/null
  done
  [ -z "$label" ] || gh issue edit "$n" --repo "$repo" --add-label "$label" >/dev/null
}

# Deletes every issue of <owner/repo>, open or closed, that has no ticket file
# in the folder <tickets>. The follow-ups a run opens would otherwise turn up
# in the next run: in ship-tickets' same-code search (TESTING.md 3.1), closed
# ones too, for 14 days, and as tickets to route-tickets. gh issue list
# returns no PRs, so the PRs stay. Returns 1, saying so on stderr, at the
# first issue gh can't delete.
delete_other_issues() {
  local repo=$1 tickets=$2 issues n
  echo "Deleting issues other than the tickets"
  issues=$(gh issue list --repo "$repo" --state all --limit 100000 --json number --jq '.[].number')
  for n in $issues; do
    [ ! -e "$tickets/$n.md" ] || continue
    if ! gh issue delete "$n" --repo "$repo" --yes >/dev/null; then
      echo "Couldn't delete issue #$n. gh needs admin access to $repo." >&2
      return 1
    fi
    echo "  deleted #$n"
  done
}

# Prints the latest release of agent-skills: the version of the tag that
# .claude-plugin/marketplace.json on main serves the plugin from, which a new
# install or a plugin update gets. A version bumped on main isn't a release
# until the marketplace moves to its tag.
latest_release() {
  gh api -H 'Accept: application/vnd.github.raw+json' \
    repos/samfaina/agent-skills/contents/.claude-plugin/marketplace.json | marketplace_release
}

# Prints the version of the tag that the marketplace.json on stdin serves its
# plugin from, `v0.14.0` as 0.14.0, or nothing when it serves a folder.
marketplace_release() {
  js 'const ref = d.plugins[0].source.ref; ref ? ref.replace(/^v/, "") : ""'
}

# A js expression of the latest run of each workflow, from the JSON of `gh run
# list` on stdin, for failed_runs and flaky_runs to filter.
latest_runs='Object.values(d.reduce((latest, r) => { const l = latest[r.workflowName]; if (!l || r.createdAt > l.createdAt) latest[r.workflowName] = r; return latest; }, {}))'

# Prints the id of each failed Base CI run, one per line, from the JSON of
# `gh run list --commit <sha> --event push --json
# databaseId,workflowName,conclusion,status,createdAt` on stdin: a run that
# failed, timed out, couldn't start or was cancelled, as the loop reads red.
# Only the latest run of each workflow counts: a commit pushed again, as a
# sandbox reset pushes `baseline`, gets a new run, and its result replaces the
# one before.
failed_runs() {
  js "$latest_runs"'.filter((r) => ["failure", "timed_out", "startup_failure", "cancelled"].includes(r.conclusion)).map((r) => r.databaseId)'
}

# Prints what keeps a failed run from being red only through the cancelled job
# <job>, one problem per line, or nothing, from the JSON of `gh run view <id>
# --json jobs` on stdin: <job> must have ended `cancelled`, and no job
# `failure` or `timed_out` (TESTING.md cancelled-after-merge).
cancelled_only_problems() {
  js 'const job = d.jobs.find((j) => j.name === a[1]); [...(job?.conclusion === "cancelled" ? [] : [`${a[1]} ended ${job?.conclusion || "nothing"}, not cancelled`]), ...d.jobs.filter((j) => j.name !== a[1] && ["failure", "timed_out"].includes(j.conclusion)).map((j) => `${j.name} ended ${j.conclusion}, so the run is red through more than the cancelled ${a[1]}`)]' "$1"
}

# Prints the id of each Base CI run that passed on a rerun, one per line, from
# the JSON of `gh run list --commit <sha> --event push --json
# databaseId,workflowName,status,conclusion,createdAt,attempt` on stdin: only
# the latest run of each workflow counts, as for failed_runs, and it must have
# succeeded on an attempt after its first (TESTING.md flaky-after-merge).
flaky_runs() {
  js "$latest_runs"'.filter((r) => r.conclusion === "success" && r.attempt > 1).map((r) => r.databaseId)'
}

# Prints the conclusion and link of the job <job>, separated by a space, or
# nothing when the attempt didn't run it, from the JSON of `gh run view <id>
# --attempt <n> --json jobs` on stdin (TESTING.md flaky-after-merge).
job_result() {
  js 'const job = d.jobs.find((j) => j.name === a[1]); job ? `${job.conclusion} ${job.url}` : undefined' "$1"
}

# Prints each attempt of run <id> that the file <file> doesn't link, one per
# line, from lines of `<attempt> <job url>` on stdin: an attempt is linked by
# its page, /actions/runs/<id>/attempts/<attempt>, or by its job's page,
# /actions/runs/<id>/job/<job id>, which differs from one attempt to the next
# (TESTING.md flaky-after-merge).
unlinked_attempts() {
  local file=$1 id=$2 attempt url job
  while read -r attempt url; do
    job=${url##*/job/}
    grep -Eq -- "/actions/runs/$id/(attempts/$attempt|job/$job)([^0-9]|\$)" "$file" || echo "$attempt"
  done
}

# Prints <path> as the coordinator's harness takes it: a drive-letter path
# on Windows, where Git Bash's /c/... means nothing to claude.exe.
native_path() {
  case $(uname -s) in MINGW* | MSYS* | CYGWIN*) cygpath -m "$1" ;; *) echo "$1" ;; esac
}

# The older release the old-install runs load: the checkout's skills as the
# plugin agent-skills-old 0.0.1, under a name of its own so the installed
# agent-skills keeps its skills, from a marketplace in a local folder.
old_plugin_id=agent-skills-old@ship-tickets-test

# Writes the skills of the checkout <checkout> to <folder>, which is both the
# plugin and the marketplace of the plugin id <plugin>@<marketplace>. The
# marketplace serves the plugin from that folder, not from the release tag
# the checkout's marketplace names. The plugin keeps the checkout's version
# unless <version> is given. Written again, the folder's skills become the
# checkout's as they are now.
plugin_folder() {
  local checkout=$1 folder=$2 plugin=${3%@*} marketplace=${3#*@} version=${4:-}
  mkdir -p "$folder/.claude-plugin"
  rm -rf "$folder/skills"
  cp -R "$checkout/skills" "$folder/"
  js 'd.name = a[1]; if (a[2]) d.version = a[2]; JSON.stringify(d, null, 2)' "$plugin" "$version" \
    < "$checkout/.claude-plugin/plugin.json" > "$folder/.claude-plugin/plugin.json"
  js 'd.name = a[1]; d.plugins[0].name = a[2]; d.plugins[0].source = "./"; JSON.stringify(d, null, 2)' \
    "$marketplace" "$plugin" \
    < "$checkout/.claude-plugin/marketplace.json" > "$folder/.claude-plugin/marketplace.json"
}

# Writes the older release to the new folder <folder>, which is both the
# plugin and its marketplace, from the checkout <checkout>.
old_plugin_folder() {
  plugin_folder "$1" "$2" "$old_plugin_id" 0.0.1
}

# Installs the older release from <folder> at local scope in the clone
# <clone>, as a user's repo pins an install. Claude Code then loads its skills
# from <folder>, so keep the folder until old_plugin_remove. The clone's
# .claude/settings.local.json, which the install writes, is kept beside the
# folder to put back.
old_plugin_install() {
  local clone=$1 folder=$2 settings=$1/.claude/settings.local.json
  if [ -e "$settings" ]; then cp "$settings" "$folder.settings.local.json"; fi
  (
    cd "$clone"
    claude plugin marketplace add "$(native_path "$folder")" --scope local >/dev/null
    claude plugin install "$old_plugin_id" --scope local >/dev/null
  )
}

# Undoes old_plugin_install with the same <clone> and <folder>: uninstalls
# the plugin, removes its marketplace and its copy in Claude Code's plugin
# cache, and puts back the clone's .claude/settings.local.json as it was,
# or deletes it.
old_plugin_remove() {
  local clone=$1 folder=$2 settings=$1/.claude/settings.local.json
  (
    cd "$clone"
    claude plugin uninstall "$old_plugin_id" --scope local >/dev/null 2>&1 || true
    claude plugin marketplace remove "${old_plugin_id#*@}" >/dev/null 2>&1 || true
  )
  rm -rf "$HOME/.claude/plugins/cache/${old_plugin_id#*@}"
  if [ -e "$folder.settings.local.json" ]; then
    mv "$folder.settings.local.json" "$settings"
  else
    rm -f "$settings"
  fi
}

# Prints the Orca repo entry of <owner/repo> as JSON, or `null` when the
# sandbox isn't added to Orca.
orca_repo() {
  orca repo list --json | js \
    'JSON.stringify(d.result.repos.find((r) => r.gitRemoteIdentity?.canonicalKey?.toLowerCase() === `github.com/${a[1]}`.toLowerCase()) ?? null)' \
    "$1"
}

# Prints the ids of the Orca repo's worktrees other than its main checkout,
# one per line. An id holds the worktree's path.
orca_worktrees() {
  orca worktree list --repo "id:$1" --json | js \
    'd.result.worktrees.filter((w) => !w.isMainWorktree).map((w) => w.id)'
}

# Prints the seconds since the shell started. watch_coordinator reads the time
# through it, so that tests can move the clock on without waiting.
clock_seconds() {
  echo "$SECONDS"
}

# Waits for the coordinator in the Orca terminal <handle> for up to
# <max_minutes> minutes by the clock, in waits of up to a minute. Returns 0
# once <status> exists or the terminal has exited, 1 once <log> has stayed the
# same size for <quiet_minutes> minutes, 2 when the <max_minutes> run out, and
# 3 as soon as a wait gives back neither a result nor a timeout (Orca isn't
# reachable, or doesn't know the handle), saying on stderr what Orca said.
# Runs in a subshell, which removes the file Orca's stderr goes to on exit.
watch_coordinator() (
  local handle=$1 log=$2 status=$3 max_minutes=$4 quiet_minutes=$5
  local start now quiet_since out code waited said errors size=-1 log_size
  errors=$(mktemp)
  trap 'rm -f "$errors"' EXIT
  start=$(clock_seconds) quiet_since=$start
  while :; do
    [ ! -e "$status" ] || return 0
    code=0
    out=$(orca terminal wait --terminal "$handle" --for exit --timeout-ms 60000 --json 2> "$errors") || code=$?
    # Orca answers a wait that times out with an error, and exits 1.
    waited=$(printf '%s' "$out" | js \
      'd.result?.wait ? (d.result.wait.satisfied === true ? "exited" : "waiting") : d.error?.code === "timeout" ? "waiting" : `failed ${d.error?.message ?? ""}`' \
      2>/dev/null || true)
    case $waited in
      exited) return 0 ;;
      waiting) ;;
      *)
        said=${waited#failed}
        said=${said# }
        [ ! -s "$errors" ] || said="${said:+$said; }$(tr -d '\r' < "$errors" | paste -sd ' ' -)"
        if [ -z "$said" ]; then
          if [ -n "$out" ]; then said="orca printed $out (exit $code)"; else said="orca printed nothing (exit $code)"; fi
        fi
        echo "$said" >&2
        return 3
        ;;
    esac
    now=$(clock_seconds)
    log_size=$(wc -c 2>/dev/null < "$log" || echo 0)
    [ "$log_size" = "$size" ] || size=$log_size quiet_since=$now
    [ $((now - quiet_since)) -lt $((quiet_minutes * 60)) ] || return 1
    [ $((now - start)) -lt $((max_minutes * 60)) ] || break
  done
  [ ! -e "$status" ] || return 0
  return 2
)

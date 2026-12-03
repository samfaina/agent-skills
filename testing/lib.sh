# Helpers for the release test scripts. Source it, don't run it.

# Evaluates a JavaScript expression over the JSON on stdin, as `d`, with the
# remaining arguments as `a`. Arrays print one item per line. The script stays
# on one line: Windows shims for node, such as Volta's, cut an argument at its
# first newline. MSYS_NO_PATHCONV stops Git Bash rewriting a /regex/ as a path.
js() {
  local script='let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { const d = JSON.parse(s); const a = process.argv.slice(1); const r = eval(a[0]); if (r !== undefined && r !== null) console.log(Array.isArray(r) ? r.join("\n") : String(r)); });'
  MSYS_NO_PATHCONV=1 node -e "$script" -- "$@"
}

# Splits the coordinator's JSON event log on stdin, from Claude Code or
# OpenCode, into what it wrote (said), the commands it ran (ran), the text of
# its last message with text (report), or the tool calls that failed (failed),
# each as its tool and its command, if it has one. A message is one Claude
# Code message id, whose blocks can come in several events, or one OpenCode
# step, from its step_start event on. A Claude Code subagent's messages count
# as said but never as the report. Claude Code marks a failed tool call's
# result is_error, and OpenCode gives the call the status error.
transcript() {
  local script='let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => { const said = [], ran = [], failed = [], calls = {}; let id = null, report = []; const addToReport = (m, t) => { if (m !== id) { id = m; report = []; } report.push(t); }; for (const line of s.split("\n")) { let e; try { e = JSON.parse(line); } catch { continue; } if (e.type === "assistant") for (const c of e.message.content) { if (c.type === "text") { said.push(c.text); if (!e.parent_tool_use_id) addToReport(e.message.id, c.text); } if (c.type === "tool_use") { calls[c.id] = c.name + (c.input.command ? ": " + c.input.command : ""); if (c.input.command) ran.push(c.name + ": " + c.input.command); } } if (e.type === "user" && Array.isArray(e.message.content)) for (const c of e.message.content) { if (c.type === "tool_result" && c.is_error) failed.push(calls[c.tool_use_id] ?? "unknown tool"); } if (e.type === "step_start") id = null; if (e.type === "text") { said.push(e.part.text); addToReport(e.part.messageID, e.part.text); } if (e.type === "tool_use" && e.part?.state?.input?.command) ran.push(e.part.state.input.command); if (e.type === "tool_use" && e.part?.state?.status === "error") failed.push((e.part.tool ?? "unknown tool") + (e.part.state.input?.command ? ": " + e.part.state.input.command : "")); } console.log({ said, ran, report, failed }[process.argv[1]].join("\n")); });'
  MSYS_NO_PATHCONV=1 node -e "$script" -- "$1"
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

# Checks the coordinator's output for verify.sh's --expect, --absent and
# --once, given as <kind> <file> <regex> entries, one after another, in the
# order they were given. Prints `ok    …` for each check that passes, and stops
# at the first that fails: prints `FAIL  …` on stderr and returns 1.
check_logs() {
  local kind file regex failed line count
  while [ $# -ge 3 ]; do
    kind=$1 file=$2 regex=$3 failed=''
    shift 3
    case $kind in
      expect)
        if [ ! -s "$file" ]; then
          failed="$file is missing or empty"
        elif ! grep -Eiq -- "$regex" "$file"; then
          failed="nothing matches /$regex/ in $file"
        fi
        [ -n "$failed" ] || echo "ok    coordinator output matches /$regex/ ($(basename "$file"))"
        ;;
      absent)
        if [ ! -e "$file" ]; then
          failed="$file is missing"
        else
          line=$(first_match "$regex" "$file")
          [ -z "$line" ] || failed="/$regex/ matches \"$line\" in $file"
        fi
        [ -n "$failed" ] || echo "ok    coordinator output has nothing that matches /$regex/ ($(basename "$file"))"
        ;;
      once)
        if [ ! -e "$file" ]; then
          failed="$file is missing"
        else
          count=$(matching_lines "$regex" "$file")
          [ "$count" = 1 ] || failed="/$regex/ matches $count lines in $file, not one"
        fi
        [ -n "$failed" ] || echo "ok    coordinator output matches /$regex/ on one line ($(basename "$file"))"
        ;;
      *) failed="unknown check $kind" ;;
    esac
    if [ -n "$failed" ]; then
      echo "FAIL  coordinator output: $failed" >&2
      return 1
    fi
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

# Prints the number of each issue commented on at or after <since>, once,
# from the JSON of `gh api repos/<repo>/issues/comments --paginate
# --slurp` on stdin: an array of pages, or one array. Comments on PRs, which
# the same API lists, don't count, nor does the loop's `Shipped in #<pr>` on a
# ticket its merge left open.
comments_posted() {
  js 'd.flat().filter((c) => c.created_at >= a[1] && c.html_url.includes("/issues/") && !/^Shipped in #\d+$/.test(c.body.trim())).map((c) => c.issue_url.split("/").pop()).filter((n, i, all) => all.indexOf(n) === i)' "$@"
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

# Prints a version_regex of each enabled agent-skills install's version, from
# the JSON of `claude plugin list --json` on stdin. Prints nothing when none
# is enabled.
plugin_version_regex() {
  local versions
  versions=$(js '[...new Set(d.filter((p) => p.id.startsWith("agent-skills@") && p.enabled).map((p) => p.version))]')
  [ -z "$versions" ] || version_regex $versions
}

# Turns GitHub's Automatically delete head branches on (true) or off (false)
# in <owner/repo>. It doesn't check the result: a caller that needs the
# setting on asks GitHub itself.
set_delete_branch_on_merge() {
  gh api --method PATCH "repos/$1" -F delete_branch_on_merge="$2" >/dev/null
}

# Prints the version in .claude-plugin/plugin.json on main of agent-skills:
# the latest release, which a plugin update installs.
latest_release() {
  gh api -H 'Accept: application/vnd.github.raw+json' \
    repos/samfaina/agent-skills/contents/.claude-plugin/plugin.json --jq .version
}

# Prints the id of each failed Base CI run, one per line, from the JSON of
# `gh run list --commit <sha> --event push --json
# databaseId,workflowName,conclusion,status,createdAt` on stdin: a run that
# failed, timed out or couldn't start. Only the latest run of each workflow
# counts: a commit pushed again, as a sandbox reset pushes `baseline`, gets a
# new run, and its result replaces the one before.
failed_runs() {
  js 'Object.values(d.reduce((latest, r) => { const l = latest[r.workflowName]; if (!l || r.createdAt > l.createdAt) latest[r.workflowName] = r; return latest; }, {})).filter((r) => ["failure", "timed_out", "startup_failure"].includes(r.conclusion)).map((r) => r.databaseId)'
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

# Writes the older release to the new folder <folder>, which is both the
# plugin and its marketplace, from the checkout <checkout>.
old_plugin_folder() {
  local checkout=$1 folder=$2
  mkdir -p "$folder/.claude-plugin"
  cp -R "$checkout/skills" "$folder/"
  js 'd.name = "agent-skills-old"; d.version = "0.0.1"; JSON.stringify(d, null, 2)' \
    < "$checkout/.claude-plugin/plugin.json" > "$folder/.claude-plugin/plugin.json"
  js 'd.name = a[1]; d.plugins[0].name = "agent-skills-old"; JSON.stringify(d, null, 2)' "${old_plugin_id#*@}" \
    < "$checkout/.claude-plugin/marketplace.json" > "$folder/.claude-plugin/marketplace.json"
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

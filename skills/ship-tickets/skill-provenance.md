# Skill provenance check

Implement workers build with Matt Pocock's `tdd` and review with his `code-review`. A different skill with the same name breaks the loop and nobody notices. Claude Code has a built-in `code-review`, and when two folders hold a `tdd`, OpenCode loads the one later in its search order without a word. This check finds the folder the implement worker's harness will load both skills from and confirms it comes from `mattpocock/skills`.

Run it for the implement worker's agent, the only role whose spec calls these skills, from the repo root. It ends with one of three results:

- **pass**: record the **resolved folder** of `tdd` and of `code-review`, the realpath of the folder that holds each `SKILL.md`;
- **fail**: name the skill, the path the harness would load it from, and what is wrong;
- **warn**: there is no install record to check, so the result rests on the content check below. Show the user the paths and wait for them to confirm. If they confirm, record the resolved folders as for a pass; if they decline, it is a fail.

**Realpath** of a folder: `realpath <dir>` in POSIX shells. In PowerShell 7, `(Get-Item '<dir>').ResolveLinkTarget($true)?.FullName ?? '<dir>'`, which resolves only the last component, so if a parent folder is a link, resolve that first. The `skills` installer links each agent's skill folder to one copy under `.agents/skills`, so compare realpaths and never the raw paths. On Windows, compare them case-insensitively.

## Claude Code (`claude`)

1. `claude plugin list --json` has an entry whose `id` is `mattpocock-skills@<marketplace>` with `enabled: true`. Without one, fail: the plugin is not installed. Workers call the namespaced `mattpocock-skills:tdd` and `mattpocock-skills:code-review`, so no other `tdd` or `code-review` can stand in, and there is no other path to name.
2. `claude plugin marketplace list --json` gives `<marketplace>`'s `repo` or `url`. It passes if that is `mattpocock/skills`. Otherwise read `.claude-plugin/marketplace.json` under the marketplace's `installLocation`: it passes if the `mattpocock-skills` entry's `source` points at `github.com/mattpocock/skills` (Anthropic's `claude-plugins-official` does this). Anything else fails, naming the marketplace and the source it gives.
3. The resolved folders are the `tdd` and `code-review` folders listed in `skills` in `<installPath>/.claude-plugin/plugin.json`, taken from the plugin entry. If `plugin.json` lists no skills, search for `tdd/SKILL.md` and `code-review/SKILL.md` under `<installPath>/skills`.

## OpenCode 2 (`opencode2`)

OpenCode does not read Claude Code plugin skills, so a plugin-only install fails here. The fix is `npx skills add mattpocock/skills`.

OpenCode 2 keys a skill by its folder name. When two of the folders it searches hold a `tdd`, it loads the one it registers last and logs nothing, so the path it lists is the copy that loads.

1. List the skills OpenCode loads in this repo through its local server, which `opencode api` starts if it isn't running. The answer is JSON with one `data` entry per skill: `id` (the folder name), `path` (the `SKILL.md`) and the skill's full `content`, which runs long. Print only the `id` and `path` of the two skills, with the command for your shell, and don't write a filter of your own.

   In bash, where the paths come out JSON-escaped (`\\` stands for one backslash):

   ```bash
   opencode api skill.list --param "location[directory]=$(git rev-parse --show-toplevel)" | grep -oE '"(id|path)": *"[^"]*"' | grep -A1 -E '"id": *"(tdd|code-review)"'
   ```

   In PowerShell 7:

   ```powershell
   (opencode api skill.list --param "location[directory]=$(git rev-parse --show-toplevel)" | ConvertFrom-Json).data | Where-Object id -in 'tdd', 'code-review' | Select-Object id, path
   ```

   If it prints neither skill, run it again, up to three times in all: the first listing for a folder can come back empty while OpenCode loads it.
2. `tdd` and `code-review` each have an entry. If one is missing, fail and give the fix above.
3. Take the realpath of the folder holding `path`. If it is `<repo>/.agents/skills/<skill>`, its lock file is the repo's `skills-lock.json`; if it is `~/.agents/skills/<skill>`, its lock file is `~/.agents/.skill-lock.json`. Then:
   - the lock file records `<skill>` with `source` `mattpocock/skills`: pass;
   - the lock file records `<skill>` with another source: fail, naming that source;
   - the folder is anywhere else, or its lock file does not record `<skill>` (a `git clone`, say): warn, and run the content check on `path`.

## Any other harness

This skill has no tested check for it. Find where the harness loads `tdd` and `code-review` from (its docs say where it looks; `~/.agents/skills` and `<repo>/.agents/skills` are common), run the content check on those files, and warn.

## Content check

A fallback, and so a warning at best:

- `tdd/SKILL.md` has the H1 `# Test-Driven Development`;
- `code-review/SKILL.md` mentions `/setup-matt-pocock-skills`.

If either does not match, fail and name the file.

Done when the check has a result: pass, fail, or a warning the user confirmed or declined.

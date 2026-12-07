#!/usr/bin/env bash
# Installs the skills of the bump's branch for the release test (TESTING.md),
# from the worktree that has it checked out, in place of the release on
# GitHub. The marketplace on the branch serves the plugin from the latest
# release's tag, so the worktree can't be added as the marketplace: this
# writes its skills to <worktree>-plugin, a folder that is the marketplace
# `samfaina` and serves agent-skills from itself, and installs agent-skills
# from it at user scope. Claude Code loads the skills from that folder, so
# after a fix lands and the branch is rebased, run it again and start new
# sessions. --remove puts the install from GitHub back and deletes the folder.
#
#   release-install.sh <worktree> [--remove]
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

usage() {
  echo "usage: release-install.sh <worktree> [--remove]" >&2
  exit 1
}

case $# in
  1) remove=false ;;
  2) [ "$2" = --remove ] || usage; remove=true ;;
  *) usage ;;
esac
worktree=${1%/}
[ -n "$worktree" ] && [ "$worktree" != . ] || usage
folder=$worktree-plugin

# Replaces the samfaina marketplace, and agent-skills with it, by the one at
# <source>: a folder, or samfaina/agent-skills on GitHub. Once the old one is
# removed, a failed add or install leaves agent-skills uninstalled: run the
# script again, or its --remove for the install from GitHub.
install_from() {
  claude plugin uninstall agent-skills@samfaina --scope user >/dev/null 2>&1 || true
  claude plugin marketplace remove samfaina >/dev/null 2>&1 || true
  claude plugin marketplace add "$1" >/dev/null
  claude plugin install agent-skills@samfaina --scope user >/dev/null
}

if $remove; then
  install_from samfaina/agent-skills
  rm -rf -- "$folder"
  echo "Installed agent-skills@samfaina from GitHub again and removed $folder"
  exit 0
fi

[ -f "$worktree/.claude-plugin/plugin.json" ] || { echo "$worktree has no .claude-plugin/plugin.json." >&2; exit 1; }
plugin_folder "$worktree" "$folder" agent-skills@samfaina
install_from "$(native_path "$folder")"
version=$(js 'd.version' < "$folder/.claude-plugin/plugin.json")
cat <<MSG
Installed agent-skills $version from $folder, the skills of $worktree as they are now.
Start new Claude Code sessions to load them. After a fix, rebase the branch and run this again.
Put the GitHub install back afterwards: bash testing/release-install.sh $worktree --remove
MSG

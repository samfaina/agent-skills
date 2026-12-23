---
title: Home
layout: landing
nav_order: 1
---

<section class="hero">
<div class="wrap">
  <div>
    <h1>Decide what to build.<em>Then ship it, one ticket at a time.</em></h1>
    <p class="lede">Agent skills for Claude Code, OpenCode or another harness. <code>/grill-board</code> questions you about an idea on a local page until it is decided. <code>/route-tickets</code> puts your open tickets in order. <code>/ship-tickets</code> ships them: for each one, a worker builds it test-first in an Orca worktree, another opens the PR, and it merges once CI is green. Each works without the others.</p>
    <p class="facts"><span>decisions on a local page</span><span>test-first workers</span><span>one worktree per ticket</span></p>
  </div>
  <div class="term" aria-label="Example run of /ship-tickets 41 42" role="img">
    <div class="term-bar" aria-hidden="true"><i></i><i></i><i></i><span>~/your-repo — claude</span></div>
<pre aria-hidden="true"><span class="c-prompt">&gt;</span> <span class="c-cmd">/ship-tickets 41 42</span>

<span class="c-coord">[coordinator]</span> read docs/agents/shipping.md from origin/main
<span class="c-coord">[coordinator]</span> ticket set <span class="c-num">#41</span> <span class="c-num">#42</span> -> picking <span class="c-num">#41</span>, no open blockers
<span class="c-coord">[coordinator]</span> worktree <span class="c-str">ship/41-retry-webhooks</span> from origin/main
<span class="c-impl">[worker:implement]</span> 3 tests added, suite passing, committed
<span class="c-pr">[worker:pr]</span> opened PR <span class="c-num">#58</span>, body ends <span class="c-str">"Closes #41"</span>
<span class="c-coord">[coordinator]</span> CI <span class="c-ok">green</span> (3/3 checks) => squash merge
<span class="c-coord">[coordinator]</span> issue <span class="c-num">#41</span> closed -> worktree removed
<span class="c-coord">[coordinator]</span> picking <span class="c-num">#42</span> from updated origin/main <span class="cursor"></span></pre>
  </div>
</div>
</section>

<section class="block block--band">
<div class="wrap">
  <div class="head-row">
    <div><p class="eyebrow">Before you install</p><h2 id="requirements">Requirements</h2></div>
    <p class="head-note">What you need depends on the skill. All of them run in a <a href="{{ '/harnesses' | relative_url }}">harness</a>, such as Claude Code or OpenCode.</p>
  </div>
  <div class="grid grid--2">
    <a class="cell cell--link" href="{{ '/grill-board' | relative_url }}"><span class="k">to decide</span><h3>/grill-board <i aria-hidden="true">→</i></h3><p>Node 22 or later, which runs the page, and the <code>grilling</code> and <code>prototype</code> skills from mattpocock/skills. Neither Orca nor <code>gh</code>.</p></a>
    <a class="cell cell--link" href="{{ '/route-tickets' | relative_url }}"><span class="k">to order</span><h3>/route-tickets <i aria-hidden="true">→</i></h3><p>Read access to your tracker, which is <code>gh</code> for GitHub issues. No Orca either.</p></a>
  </div>
  <p class="grid-note">To ship, <code>/ship-tickets</code> needs all four of these. <code>/setup-ship-tickets</code> checks them for you and tells you how to fix what's missing.</p>
  <div class="grid grid--4">
    <a class="cell cell--link" href="{{ '/harnesses' | relative_url }}"><span class="k">harness</span><h3>Claude Code, OpenCode… <i aria-hidden="true">→</i></h3><p>Runs the skills. Your session is the coordinator, and each worker can run in its own harness.</p></a>
    <a class="cell cell--link" href="https://github.com/stablyai/orca" target="_blank" rel="noopener"><span class="k">worktrees</span><h3>Orca <i aria-hidden="true">↗</i></h3><p>Gives each ticket its own worktree and runs the workers. Use 1.4.282 or later, and start the coordinator session from an Orca terminal.</p></a>
    <a class="cell cell--link" href="https://cli.github.com/" target="_blank" rel="noopener"><span class="k">github</span><h3>GitHub CLI <i aria-hidden="true">↗</i></h3><p>Reads issues, opens and merges PRs, watches CI. Run <code>gh auth login</code> first.</p></a>
    <a class="cell cell--link" href="https://github.com/mattpocock/skills" target="_blank" rel="noopener"><span class="k">skills</span><h3>mattpocock/skills <i aria-hidden="true">↗</i></h3><p>Workers build with its <code>tdd</code> skill and review with <code>code-review</code>.</p></a>
  </div>
</div>
</section>

<section class="block block--band">
<div class="wrap">
  <div class="head-row">
    <div><p class="eyebrow">Then</p><h2 id="installation">Installation</h2></div>
    <p class="head-note">Install the skills once in your harness. Only shipping needs a setup, once per repo.</p>
  </div>
  <div class="grid grid--2">
    <div class="cell">
      <span class="k">once · per harness</span>
      <h3>Install the skills</h3>
      <p>In Claude Code, as a plugin, one command at a time:</p>
      <div class="install"><code>/plugin marketplace add samfaina/agent-skills</code><button class="copy-button" type="button" aria-label="Copy the marketplace add command">copy</button></div>
      <div class="install"><code>/plugin install agent-skills@samfaina</code><button class="copy-button" type="button" aria-label="Copy the plugin install command">copy</button></div>
      <p>In OpenCode and other harnesses:</p>
      <div class="install"><code>npx skills add samfaina/agent-skills#v0.15.0</code><button class="copy-button" type="button" aria-label="Copy the skills.sh install command">copy</button></div>
      <p>One or the other per harness, not both. <a href="{{ '/harnesses#install' | relative_url }}">Install per harness →</a></p>
    </div>
    <div class="cell">
      <span class="k">to ship · per repo · from an Orca terminal</span>
      <h3>Set up a repo to ship from</h3>
      <div class="install"><code>/setup-ship-tickets</code><button class="copy-button" type="button" aria-label="Copy the setup command">copy</button></div>
      <p>Checks the repo is ready and opens a PR with <code>docs/agents/shipping.md</code>. Merge it before the first run. <a href="{{ '/getting-started#set-up-a-repo' | relative_url }}">How setup works →</a></p>
    </div>
  </div>
</div>
</section>

<section class="block">
<div class="wrap">
  <div class="head-row">
    <div><p class="eyebrow">How shipping works</p><h2 id="the-loop">The loop, one ticket at a time</h2></div>
    <a class="more" href="{{ '/how-it-works' | relative_url }}">Every step in detail →</a>
  </div>
  <ol class="grid grid--4 steps">
    <li class="cell"><span class="k"><b>01</b> / pick</span><h3>Next ready ticket</h3><p>The first open issue whose blockers are all closed and that no other worktree, open PR or assignee holds, in the order of your arguments, or the lowest-numbered one from <span class="gh-label">ready-for-agent</span>, or your repo's label for that role.</p></li>
    <li class="cell"><span class="k"><b>02</b> / worktree</span><h3>Its own Orca worktree</h3><p>Branched from the remote base, which already has the previous ticket merged.</p></li>
    <li class="cell"><span class="k"><b>03</b> / implement + pr</span><h3>Fresh workers</h3><p>One builds it test-first and reviews its own diff. Another opens the PR in your repo's format.</p></li>
    <li class="cell"><span class="k"><b>04</b> / ci + merge</span><h3>Green, then merged</h3><p>Red runs go to a fix worker, at most twice. Then it merges and cleans up.</p></li>
  </ol>
</div>
</section>

<section class="block">
<div class="wrap">
  <div class="head-row">
    <div><p class="eyebrow">Command reference</p><h2 id="the-skills">The skills</h2></div>
    <p class="head-note note"><span>Without <code>ask</code> or <code>auto</code>, <code>/ship-tickets</code> uses the <b>Merge approval</b> in <code>shipping.md</code>, <code>ask</code> by default. With no issue numbers, it takes every open issue labelled <span class="gh-label">ready-for-agent</span>, or your repo's label for that role in <code>docs/agents/triage-labels.md</code>.</span></p>
  </div>
  <div class="table-scroll">
    <table class="skills">
      <thead><tr><th>Skill</th><th>When to run it</th><th>Merge</th></tr></thead>
      <tbody>
        <tr><td class="cmd">/setup-ship-tickets</td><td>Once per repo. Checks the repo is ready and opens a PR with <code>docs/agents/shipping.md</code>, the file the loop reads.</td><td><span class="mode mode--setup">setup</span></td></tr>
        <tr><td class="cmd">/ship-tickets ask <span>[#n…]</span></td><td>To ship tickets and approve each merge yourself, or ask for changes first.</td><td><span class="mode mode--human">you approve</span></td></tr>
        <tr><td class="cmd">/ship-tickets auto <span>[#n…]</span></td><td>To ship tickets and merge each PR as soon as its checks are green.</td><td><span class="mode mode--auto">on green checks</span></td></tr>
        <tr><td class="cmd">/route-tickets <span>[--full] [direction]</span></td><td>To see the order to take the open tickets in, triaged or not, from the project's state right now, in waves you can launch in parallel. By default, only what to do next; <code>--full</code> for the whole route. Reads only; needs neither Orca nor <code>shipping.md</code>. <a href="{{ '/route-tickets' | relative_url }}">More</a></td><td><span class="mode mode--setup">never</span></td></tr>
        <tr><td class="cmd">/grill-board <span>[idea|name]</span></td><td>To be questioned about an idea until it is decided, on a local page where you answer, discuss and ask for prototypes. Saves each grilling on your computer, so you can pause it and resume it. Needs neither Orca nor <code>gh</code>. <a href="{{ '/grill-board' | relative_url }}">More</a></td><td><span class="mode mode--setup">never</span></td></tr>
      </tbody>
    </table>
  </div>
</div>
</section>

<section class="block">
<div class="wrap">
  <p class="eyebrow">Who does what when shipping</p>
  <h2 id="coordinator-and-workers">Coordinator and workers</h2>
  <p class="lead">Your session is the <b>coordinator</b>. It picks the order, waits for CI and merges. The coding happens in <b>workers</b>: fresh Orca agents, each started for one job in the ticket's worktree, with a written spec of what to do and how the coordinator will check it. <code>shipping.md</code> says which harness each worker runs in.</p>
  <div class="coord">
    <span class="tag">coordinator</span>
    <div><h3>Your session</h3><p>Picks the order, starts the workers, checks their work, waits for CI and merges.</p></div>
  </div>
  <div class="workers">
    <div class="worker worker--implement"><span class="k">worker 01</span><h3>Implement</h3><p>Builds the ticket test-first, commits, reviews its own diff, commits the fixes.</p><div class="accept"><small>accepted when</small>The branch has commits and a clean working tree.</div></div>
    <div class="worker worker--pr"><span class="k">worker 02</span><h3>PR</h3><p>Pushes the branch and opens the PR in your repo's format.</p><div class="accept"><small>accepted when</small>The PR exists on the ticket's branch and its body says <code>Closes #&lt;n&gt;</code>.</div></div>
    <div class="worker worker--fix"><span class="k">worker 03</span><h3>Fix</h3><p>Fixes a red CI run, or the changes you asked for in review.</p><div class="accept"><small>accepted when</small>The fix is pushed.</div></div>
  </div>
  <p class="callout"><b>Empty context.</b> Each worker starts with an empty context, so the PR worker writes from the commits and the ticket, not from the implementer's reasoning.</p>
</div>
</section>

<section class="block">
<div class="wrap">
  <p class="eyebrow">Docs</p>
  <h2 id="next">Next</h2>
  <div class="next">
    <a href="{{ '/getting-started' | relative_url }}"><span class="k">01<i aria-hidden="true">→</i></span><h3>Getting started</h3><p>Requirements, install, and setting up a repo.</p></a>
    <a href="{{ '/how-it-works' | relative_url }}"><span class="k">02<i aria-hidden="true">→</i></span><h3>How the loop works</h3><p>Every step, from picking a ticket to cleaning up.</p></a>
    <a href="{{ '/shipping-md' | relative_url }}"><span class="k">03<i aria-hidden="true">→</i></span><h3>shipping.md reference</h3><p>The per-repo settings file.</p></a>
    <a href="{{ '/grill-board' | relative_url }}"><span class="k">04<i aria-hidden="true">→</i></span><h3>grill-board</h3><p>Deciding an idea on the board, and where grillings are saved.</p></a>
    <a href="{{ '/harnesses' | relative_url }}"><span class="k">05<i aria-hidden="true">→</i></span><h3>Harnesses</h3><p>Claude Code, OpenCode and the rest.</p></a>
    <a href="{{ '/troubleshooting' | relative_url }}"><span class="k">06<i aria-hidden="true">→</i></span><h3>Troubleshooting</h3><p>Why the loop stops and what to do.</p></a>
  </div>
</div>
</section>

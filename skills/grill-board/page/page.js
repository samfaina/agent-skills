// The page of the board. The server says what the board holds; this file only
// shows it and keeps what the user prepares until they send it.
let board = null, selected = null, reviewing = false, failed = false, sending = false;
// What is prepared, by question: { option } or { text }. The browser keeps it
// until it is sent, so a reload loses nothing.
let prepared = {};

// ── Pieces ──
const $ = id => document.getElementById(id);
const t = (key, values = {}) => board.texts[key].replace(/\{(\w+)\}/, (gap, name) => values[name] ?? gap);
const question = id => board.questions.find(q => q.id === id);
const open = () => board.questions.filter(q => q.state === 'open');
const answerable = q => q.state === 'open' && !q.sent;
const toAnswer = () => open().filter(q => answerable(q) && !prepared[q.id]).sort((a, b) => a.round - b.round || a.number - b.number);
const opensWith = id => board.questions.filter(q => q.dependsOn.includes(id));
const waitsFor = q => q.dependsOn.map(question).filter(d => d.state !== 'decided');
const words = (q, answer) => answer.option ? q.options.find(o => o.key === answer.option).title : answer.text;

// Everything the agent or the user writes goes in as text, never as HTML.
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (value !== false && value != null) element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.flat().filter(child => child !== null && child !== false));
  return element;
}

const ICONS = {
  prepared: 'M3 8.5l3.2 3.2L13 4.8',
  decided: 'M14.2 8A6.2 6.2 0 111.8 8a6.2 6.2 0 0112.4 0M5.2 8.3l2 2 3.7-4.2',
  sent: 'M14 2L7 9M14 2L9.6 14 7 9 2 6.4z',
  undo: 'M4 4l8 8M12 4l-8 8',
};
function icon(name, label) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `icon i-${name}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return h('span', { title: label }, svg);
}
function stateIcon(q) {
  const name = q.sent ? 'sent' : q.state === 'decided' ? 'decided' : prepared[q.id] ? 'prepared' : null;
  return name && icon(name, t(name));
}

// Fills a part of the page again without losing the focus inside it.
function fill(id, ...children) {
  const focused = $(id).contains(document.activeElement) && document.activeElement.dataset.key;
  $(id).replaceChildren(...children.flat().filter(Boolean));
  if (focused) [...$(id).querySelectorAll('[data-key]')].find(e => e.dataset.key === focused)?.focus({ preventScroll: true });
}

// ── The list ── Rounds in order and, apart, what can't be asked yet.
function showList() {
  const current = question(selected), related = [...current.dependsOn, ...opensWith(selected).map(q => q.id)];
  const item = q => h('button', { class: `item ${q.state}${related.includes(q.id) ? ' related' : ''}`, 'data-key': q.id, 'aria-current': q.id === selected && 'true', onclick: () => select(q.id) },
    h('b', {}, `Q${q.number}`), h('span', {}, q.title, q.state === 'foreseen' && h('small', {}, t('waitsFor', { questions: waitsFor(q).map(d => `Q${d.number}`).join(', ') }))), stateIcon(q));
  const rounds = Map.groupBy(board.questions.filter(q => q.round), q => q.round), foreseen = board.questions.filter(q => q.state === 'foreseen');
  fill('list',
    [...rounds.keys()].sort((a, b) => a - b).map(n => h('section', {}, h('h2', {}, t('round', { n })), rounds.get(n).map(item))),
    foreseen.length > 0 && h('section', { class: 'foreseen' }, h('h2', {}, t('foreseen')), h('p', {}, t('foreseenHint')), foreseen.map(item)));
}

// ── The question ──
const link = q => h('button', { class: 'link', 'data-key': `to-${q.id}`, onclick: () => select(q.id) }, `Q${q.number} ${q.title}`);
const spaced = (nodes, gap) => nodes.flatMap((node, i) => i ? [gap, node] : [node]);

function origin(q) {
  const from = q.dependsOn.map(question), to = opensWith(q.id);
  const decision = d => d.decision && h('strong', {}, `: ${words(d, d.decision)}`);
  return h('div', { class: 'origin' },
    from.length ? h('p', {}, `${t('comesFrom')} `, spaced(from.map(d => h('span', {}, link(d), decision(d))), ' · ')) : h('p', {}, t('independent')),
    to.length > 0 && h('p', {}, `${t('leadsTo')} `, spaced(to.map(link), ' · ')));
}

function showQuestion() {
  const q = question(selected), given = q.decision ?? q.sent, locked = !answerable(q);
  const option = o => h('button', { class: 'option', 'data-key': `option-${o.key}`, 'data-option': o.key, disabled: locked, onclick: () => prepare(q.id, prepared[q.id]?.option === o.key ? null : { option: o.key }) },
    h('b', {}, o.key), h('span', {}, h('strong', {}, o.title), o.key === q.recommended && h('em', {}, t('recommended')), o.detail && h('span', { class: 'detail' }, o.detail)));
  fill('question',
    h('div', { class: 'scroll' }, h('div', { class: 'column' },
      h('p', { class: 'number' }, `Q${q.number}`), h('h2', {}, q.title), q.body && h('p', { class: 'body' }, q.body), origin(q),
      q.state === 'foreseen' ? h('p', { class: 'body' }, `${t('missing')} `, spaced(waitsFor(q).map(link), ' · '))
        : [given && h('p', { class: `given ${q.state}` }, icon(q.sent ? 'sent' : 'decided', t(q.sent ? 'sent' : 'decided')), words(q, given)),
          h('div', { class: 'options' }, q.options.map(option))])),
    h('div', { class: 'actions' }, h('div', { class: 'column' },
      answerable(q) && h('textarea', { id: 'own', 'data-key': 'own', rows: 1, placeholder: t('ownWords'), 'aria-label': t('ownWords'), oninput: e => prepare(q.id, e.target.value.trim() ? { text: e.target.value } : null, true) }),
      q.sent && h('p', {}, t('sent')),
      h('p', { id: 'next' }))));
  if ($('own')) $('own').value = prepared[q.id]?.text ?? '';
  shown = signature();
  showAnswer();
}

// What changes in the question while it is being answered. The box the user
// types in isn't touched.
function showAnswer() {
  const q = question(selected), chosen = (q.decision ?? q.sent ?? prepared[q.id])?.option, next = toAnswer().find(other => other.id !== selected);
  for (const button of document.querySelectorAll('.option')) button.setAttribute('aria-pressed', button.dataset.option === chosen);
  fill('next', next && h('button', { class: 'link', 'data-key': 'next', onclick: () => select(next.id) }, t('next', { title: next.title })));
}

// An update of the board fills the question again only if it changes it.
let shown = null;
const signature = () => JSON.stringify([selected, question(selected), ...[...question(selected).dependsOn.map(question), ...opensWith(selected)].map(q => [q.number, q.title, q.state])]);

// ── The footer and the review ──
function showSend() {
  const rows = Object.keys(prepared).map(question).sort((a, b) => a.number - b.number), left = toAnswer().length;
  reviewing &&= rows.length > 0;
  $('status').textContent = t(open().some(q => q.sent) ? 'agentHasSend' : 'agentWaits');
  fill('footer',
    h('span', { class: failed && 'failed', role: failed && 'alert' }, failed ? t('sendFailed') : left ? t('unanswered', { n: left }) : t('allAnswered')),
    rows.length > 0 && h('button', { class: 'link', 'data-key': 'review', 'aria-expanded': String(reviewing), onclick: () => { reviewing = !reviewing; showSend(); } }, t('toSend', { n: rows.length })),
    h('button', { class: 'send', 'data-key': 'send', disabled: sending || !rows.length, onclick: send }, t('sendAll')));
  $('review').hidden = !reviewing;
  $('review').setAttribute('aria-label', t('review'));
  fill('review', h('h2', {}, t('review')), rows.map(q => h('div', { class: 'row' },
    h('button', { 'data-key': `row-${q.id}`, onclick: () => select(q.id) }, h('small', {}, `Q${q.number} ${q.title}`), h('strong', {}, words(q, prepared[q.id]))),
    h('button', { class: 'undo', 'data-key': `undo-${q.id}`, onclick: () => { prepare(q.id, null); } }, icon('undo', t('undo'))))));
}

// ── What the user does ──
function select(id) {
  selected = id;
  showQuestion();
  showList();
}

const store = () => localStorage.setItem(`grill-board ${board.id}`, JSON.stringify(prepared));

function prepare(id, answer, typing = false) {
  if (answer) prepared[id] = answer; else delete prepared[id];
  failed = false;
  store();
  if (id === selected && !typing && $('own')) $('own').value = '';
  showAnswer();
  showList();
  showSend();
}

async function send() {
  const answers = Object.entries(prepared).map(([id, answer]) => ({ question: id, ...answer }));
  sending = true;
  showSend();
  const response = await fetch('sends', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answers }) }).catch(() => null);
  // Once sent, the board comes back with these answers in it, which is what
  // takes them out of what is prepared.
  sending = false;
  failed = !response?.ok;
  showSend();
}

function update(next) {
  const first = !board, was = !first && question(selected)?.state;
  board = next;
  document.documentElement.lang = board.language;
  document.documentElement.dir = new Intl.Locale(board.language).getTextInfo?.().direction ?? 'ltr';
  document.title = $('title').textContent = board.title;
  $('list').setAttribute('aria-label', t('questions'));
  if (first) prepared = JSON.parse(localStorage.getItem(`grill-board ${board.id}`)) ?? {};
  for (const id of Object.keys(prepared)) if (!question(id) || !answerable(question(id))) delete prepared[id];
  store();
  // Once the question on screen is decided, the next one to answer takes its place.
  if (!question(selected) || (was === 'open' && question(selected).state !== 'open')) selected = (toAnswer()[0] ?? question(selected) ?? board.questions[0]).id;
  if (signature() === shown) showAnswer(); else showQuestion();
  showList();
  showSend();
}

document.addEventListener('keydown', e => { if (e.key === 'Escape' && reviewing) { reviewing = false; showSend(); } });
document.addEventListener('click', e => { if (reviewing && e.target.isConnected && !e.target.closest('#review, #footer')) { reviewing = false; showSend(); } });

new EventSource('events').addEventListener('message', e => update(JSON.parse(e.data)));

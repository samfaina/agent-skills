// The page of the board. The server says what the board holds; this file only
// shows it and keeps what the user prepares until they send it.
import { canAsk, canCorrect, canJudge, hasNone, inWords, isAboutPrototype, isAnswer, isLeft, lastVersion, merge, stillGives, titleIn, variantFor } from './drafts.mjs';
import { chain, layout } from './graph.mjs';

let board = null, selected = null, reviewing = false, failed = false;
// What is on screen over the question and its thread: the 'decisions', what there
// is to see before the 'end', the 'brief' the grilling started with, the 'graph' of
// what depends on what, or null.
let over = null;
// Whether its prototype is on screen, over the question and beside its thread;
// the variant the user switched to, by question; and what they say that their next
// comment is about: { variant }, with null for all of them, or null for the
// question. Until they do, it is about what is on screen.
let looking = false, aim;
const picked = Object.create(null);
// Whether the panel that says what the agent is preparing takes the place of the
// question; whether the user sent an answer to all that was open and the agent
// isn't done yet; and whether they opened the question on screen after the last
// answers they sent, which keeps it there.
let panelOn = false, allSent = false, openedByUser = false;
// What is prepared, by question: { option, text }, with one of the two or both, { defer }, { reopen }, { split, with },
// and on its prototype { build, inPage }, { discard } or { accept, version }, which a text can qualify too. Asking for one keeps
// the option and the text, which is then what the user wants to see in it. The browser and the
// server keep it until it is sent, so neither closing the tab nor opening the
// board in another browser loses anything.
let prepared = Object.create(null);
// The comments not sent, by question and id: { text, added, on }. One that wasn't
// added to the thread yet is in the box. One on a prototype says in `on` the
// version and the variant it is about, or null for all of them.
let comments = Object.create(null);
// The terms the user corrected and what they said of the ADRs, by id, not sent:
// what changes of { name, definition, avoid }, and { version, approve } or { version, discard }.
let corrections = Object.create(null), verdicts = Object.create(null);
// The assumptions they want to decide, by id, not sent.
let asks = Object.create(null);
// The axes the user changed and hasn't sent, if any.
let preparedAxes = null;
// The changes to it that the server may lack, as it takes them, or null; and
// whether it is being told.
let untold = null, telling = false;
// The questions whose answer, those whose thread, and the terms, ADRs and
// assumptions that are on their way to the server, if any. Until they get there,
// or fail to, they can't be edited.
let sending = null;
// Whether the user asked to go on with a finished grilling that no agent listens to,
// and sees beside the button what to type to bring one back.
let howToGoOn = false;
// The blocks of the list the user folded or unfolded, and whether they hid it all.
const unfolded = new Map();
let listHidden = false;
// Whether the body of the question on screen is shown, as it is when the question opens.
let bodyShown = true;

// ── Pieces ──
const $ = id => document.getElementById(id);
const t = (key, values = {}) => board.texts[key].replace(/\{(\w+)\}/g, (gap, name) => values[name] ?? gap);
const question = id => board.questions.find(q => q.id === id);
// Once the user finishes, the board is only read.
const isClosed = () => board.finished || Boolean(board.finishing);
const answerable = q => q.state === 'open' && !q.sent && !isClosed();
// As in the list, with the ones that were never asked at the end.
const inOrder = questions => questions.toSorted((a, b) => (a.round ?? Infinity) - (b.round ?? Infinity) || a.number - b.number);
const toAnswer = () => inOrder(board.questions.filter(q => answerable(q) && !prepared[q.id]));
// The next one without an answer: forward from the one on screen and, with none there, the first that was skipped.
function nextToAnswer() {
  const order = inOrder(board.questions).map(q => q.id), left = toAnswer().filter(q => q.id !== selected);
  return left.find(q => order.indexOf(q.id) > order.indexOf(selected)) ?? left[0];
}
const unsent = id => Object.entries(comments[id] ?? {}).map(([commentId, comment]) => ({ id: commentId, ...comment }));
const inBox = id => unsent(id).findLast(c => !c.added) ?? { id: crypto.randomUUID(), text: '' };
// Another browser can have left one in its box, which isn't in this one.
const added = id => { const box = inBox(id); return unsent(id).filter(c => c.id !== box.id); };
const written = id => unsent(id).filter(c => c.text.trim());
const commented = () => board.questions.filter(q => written(q.id).length);
const toSend = () => Object.keys(prepared).length + commented().flatMap(q => written(q.id)).length + Object.keys(corrections).length + Object.keys(verdicts).length + Object.keys(asks).length + (preparedAxes ? 1 : 0);
const canSend = () => board.connected && !sending && !isClosed();
// Since when the agent works and on what, or null. Nobody waits for it in a pause.
const work = () => board?.paused ? null : board?.working;
// Why nothing can be sent without an agent.
const away = () => t(board.paused ? 'isPaused' : 'noAgent');
const opensWith = id => board.questions.filter(q => q.dependsOn.includes(id));
const waitsFor = q => q.dependsOn.map(question).filter(d => d.state !== 'decided');
const unhandled = q => q.thread.filter(m => m.progress);
// How much was sent and the agent hasn't handled.
const onItsWay = () => [...board.questions, ...board.terms, ...board.adrs, ...board.assumptions].filter(one => one.sent).length + board.questions.flatMap(unhandled).length + [board.sentAxes, board.finishing, board.reopening].filter(Boolean).length;
// What the user asks of a prototype answers nothing. Once it starts, it lasts while something they sent is on its way.
const isAllSent = () => !isClosed() && !board.questions.some(answerable) && (board.questions.some(q => q.state === 'open' && q.sent && !isAboutPrototype(q.sent)) || (allSent && onItsWay() > 0));
// Whether a question is decided, or can come to be with what was sent: not if it, or one it depends on, is put off or split off.
const canBeDecided = q => q.sent ? isAnswer(q.sent) : q.state === 'decided' || (q.state === 'foreseen' && q.dependsOn.map(question).every(canBeDecided));
const isWriting = () => Boolean(inBox(selected).text) || document.activeElement === $('comment');
const withNewReply = questions => inOrder(questions.filter(q => q.newReply));
// The ADRs the user hasn't answered, which finishing leaves unwritten: the ones they can
// approve now, and the ones on hold until their question is decided again.
const unanswered = () => board.adrs.filter(a => !isClosed() && a.state === 'proposed' && !a.sent && !verdicts[a.id]);
const adrsToAnswer = () => unanswered().filter(a => !a.onHold);
const adrsOnHold = () => unanswered().filter(a => a.onHold);
// Deferring, reopening and splitting off are prepared and sent like an answer, and so is asking for a prototype or discarding it.
const moveIn = answer => answer?.defer ? 'willDefer' : answer?.reopen ? 'willReopen' : answer?.split ? 'willSplit' : answer?.build ? 'willBuild' : answer?.discard ? 'willDiscardPrototype' : null;
const words = (q, answer) => answer.with ? t('willJoin', { question: `Q${question(answer.with).number}` }) : moveIn(answer) ? t(moveIn(answer)) : inWords(q, answer);

// Everything the agent or the user writes goes in as text, never as HTML.
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (value !== false && value != null) element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.flat().filter(child => child != null && child !== false));
  return element;
}

const ICONS = {
  prepared: 'M3 8.5l3.2 3.2L13 4.8',
  decided: 'M14.2 8A6.2 6.2 0 111.8 8a6.2 6.2 0 0112.4 0M5.2 8.3l2 2 3.7-4.2',
  working: 'M13.8 8A5.8 5.8 0 118 2.2',
  queued: 'M14 2L7 9M14 2L9.6 14 7 9 2 6.4z',
  saved: 'M8 2v7.5M4.8 6.6L8 9.8l3.2-3.2M2.2 10.5v3.3h11.6v-3.3',
  deferred: 'M14.2 8A6.2 6.2 0 111.8 8a6.2 6.2 0 0112.4 0M8 4.4V8l2.4 1.8',
  willReopen: 'M5.6 2.8L2.6 5.8l3 3M2.6 5.8h6.6a3.7 3.7 0 010 7.4H5.4',
  split: 'M2 8h4.5l4-4H14M11.8 1.8L14 4l-2.2 2.2M6.5 8l4 4H14M11.8 9.8L14 12l-2.2 2.2',
  lost: 'M14.2 8A6.2 6.2 0 111.8 8a6.2 6.2 0 0112.4 0M3.6 3.6l8.8 8.8',
  comment: 'M2.8 13.2l.7-3.2 7.3-7.3 2.5 2.5L6 12.5zM9 4.5L11.5 7',
  replied: 'M2 2.8h12v8.4H8.2L5 13.8v-2.6H2zM4.9 5.7h6.2M4.9 8.3h3.8',
  waits: 'M11.6 8a3.6 3.6 0 11-7.2 0 3.6 3.6 0 017.2 0',
  undo: 'M4 4l8 8M12 4l-8 8',
  fold: 'M6 3.5L10.5 8 6 12.5',
  next: 'M2.5 8h11M9.5 4l4 4-4 4',
  list: 'M2 3h12v10H2zM6.5 3v10',
  hasPrototype: 'M2 3h12v10H2zM2 6h12',
  paused: 'M5.5 3.5v9M10.5 3.5v9',
  locked: 'M3.5 7.2h9v6.3h-9zM5.4 7.2V5a2.6 2.6 0 015.2 0v2.2',
};
ICONS.willDefer = ICONS.deferred;
ICONS.willSplit = ICONS.split;
ICONS.willBuild = ICONS.willDiscardPrototype = ICONS.hasPrototype;
function icon(name, label = '', kind = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `icon i-${name} ${kind}`.trim());
  // Made again with each update, the one that spins goes on from where it was: each one starts as far into its turn as the page is old.
  if (name === 'working') svg.style.animationDelay = `-${Math.round(performance.now())}ms`;
  if (label) svg.setAttribute('role', 'img'), svg.setAttribute('aria-label', label);
  else svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return h('span', { title: label || null }, svg);
}
// How much a question matters. A normal one has no pill.
const pill = q => q.importance !== 'normal' && h('span', { class: `pill p-${q.importance}`, title: t(`${q.importance}Hint`) }, t(q.importance));
// The state of a question, in the list and in the graph.
function stateIcon(q) {
  const progress = [q.progress, ...unhandled(q).map(m => m.progress)].filter(Boolean);
  const name = progress.find(p => p === 'working') ?? progress[0]
    ?? (prepared[q.id] ? moveIn(prepared[q.id]) ?? 'prepared' : written(q.id).length ? 'comment' : ['decided', 'deferred', 'split'].includes(q.state) ? q.state : q.state === 'open' && lastVersion(q.prototype) ? 'hasPrototype' : null);
  return name && icon(name, t(name));
}
// A question the agent has replied to has a mark beside its state, quiet once all is
// read, and a block counts the questions that have something new.
function replyMark(q) {
  if (!q.thread.some(m => m.from === 'agent')) return false;
  return icon('replied', t(q.newReply ? 'newReply' : 'replied'), q.newReply ? '' : 'read');
}
function repliesIn(questions) {
  const n = withNewReply(questions).length, label = t('newReplies', { n });
  return n > 0 && h('span', { class: 'replies', title: label }, icon('replied', label), h('span', { 'aria-hidden': 'true' }, n));
}

// What the user prepared and hasn't sent is taken back with a cross, right after the
// state it takes back. It says Undo only in its tooltip, which is then its name too.
const cross = (key, onclick) => h('button', { class: 'undo', 'data-key': key, title: t('undo'), onclick }, icon('undo'));

// What takes the focus, in some parts of the page, when what had it is gone: the
// first button at the end of the footer; another one about the same term, ADR or
// assumption, such as the one that undoes it; the next thing to undo; or, under a
// question and beside its prototype, the cross or the button that prepared it.
const firstEnd = () => $('footer').querySelector('.ends button');
const aboutWhat = key => key.match(/-.*/)?.[0] ?? key;
// The cross of something on a question has the key of the button that prepared it, after undo-.
const pairOf = (keyed, gone) => keyed.find(e => e.dataset.key === (gone.startsWith('undo-') ? gone.slice('undo-'.length) : `undo-${gone}`));
// With no such button, such as for a variant accepted with the prototype closed, the first way left to see the prototype, or the box to answer.
const onPrototype = (keyed, gone) => pairOf(keyed, gone) ?? ['accept', 'build', 'discard-prototype', 'see-prototype'].map(key => keyed.find(e => e.dataset.key === key)).find(Boolean) ?? $('own');
const INSTEAD = {
  footer: firstEnd,
  decisions: (keyed, gone) => keyed.find(e => aboutWhat(e.dataset.key) === aboutWhat(gone)),
  review: () => $('review').querySelector('.undo'),
  next: pairOf,
  proto: onPrototype,
  'prototype-actions': onPrototype,
};
// Fills a part of the page again without losing the focus inside it, or moving what scrolls.
let refocusing = false;
function fill(id, ...children) {
  const focused = $(id).contains(document.activeElement) && document.activeElement.dataset.key;
  $(id).replaceChildren(...children.flat().filter(Boolean));
  if (!focused) return;
  const keyed = [...$(id).querySelectorAll('[data-key]')];
  refocusing = true;
  (keyed.find(e => e.dataset.key === focused) ?? INSTEAD[id]?.(keyed, focused))?.focus({ preventScroll: true });
  refocusing = false;
}

// ── The list ── Rounds in order and, apart, what can't be asked yet and what was
// split off before it was asked. Each block folds. Until the user says otherwise,
// a round is unfolded while something in it is open or on screen.
function block(key, title, questions, { mark = null, byDefault, hint = null }, item) {
  const isOpen = unfolded.get(key) ?? byDefault;
  return h('section', { class: `block${isOpen ? ' unfolded' : ''}`, 'data-block': key },
    h('h2', {}, h('button', { class: 'fold', 'data-key': `fold-${key}`, 'aria-expanded': String(isOpen), 'aria-controls': `block-${key}`, onclick: () => { unfolded.set(key, !isOpen); showList(); } },
      icon('fold'), h('span', {}, title), h('small', {}, questions.length), repliesIn(questions), mark)),
    h('div', { class: 'body', id: `block-${key}` }, h('div', {}, hint, questions.map(item))));
}

function showList() {
  const current = question(selected), related = [...current.dependsOn, ...opensWith(selected).map(q => q.id)];
  const item = q => h('button', { class: `item ${q.state}${related.includes(q.id) ? ' related' : ''}`, 'data-key': q.id, 'aria-current': q.id === selected && 'true', onclick: () => select(q.id) },
    h('b', {}, `Q${q.number}`), h('span', {}, q.title, q.state === 'foreseen' && h('small', {}, t('waitsFor', { questions: waitsFor(q).map(d => `Q${d.number}`).join(', ') }))), pill(q), stateIcon(q), replyMark(q));
  const foreseen = inState('foreseen'), apart = inState('split').filter(q => !q.round), before = unfoldedBlocks();
  fill('list',
    board.rounds.map(round => {
      const questions = board.questions.filter(q => q.round === round.number);
      return block(round.number, t('round', { n: round.number }), questions, { mark: round.finished && icon('decided', t('finished')), byDefault: questions.some(q => q.state === 'open' || q.id === selected) }, item);
    }),
    apart.length > 0 && block('split', t('splitOff'), apart, { byDefault: apart.some(q => q.id === selected) }, item),
    foreseen.length > 0 && block('foreseen', t('foreseen'), foreseen, { byDefault: true, hint: h('p', {}, t('foreseenHint')) }, item));
  animate(before);
}

// The list is made again each time, so a block that folds or unfolds starts from
// how it was and the style sheet animates the change.
const unfoldedBlocks = () => new Map([...document.querySelectorAll('.block')].map(b => [b.dataset.block, b.classList.contains('unfolded')]));
function animate(before) {
  const changed = [...document.querySelectorAll('.block')].filter(b => before.has(b.dataset.block) && before.get(b.dataset.block) !== b.classList.contains('unfolded'));
  for (const element of changed) element.classList.toggle('unfolded');
  $('list').getBoundingClientRect();
  for (const element of changed) element.classList.toggle('unfolded');
}

function showToggle() {
  document.body.classList.toggle('list-hidden', listHidden);
  $('toggle').replaceChildren(icon('list'));
  $('toggle').setAttribute('aria-expanded', String(!listHidden));
  for (const name of ['aria-label', 'title']) $('toggle').setAttribute(name, t('toggleList'));
}
$('toggle').addEventListener('click', () => { listHidden = !listHidden; showToggle(); });

// ── The question ──
const link = q => h('button', { class: 'link', 'data-key': `to-${q.id}`, onclick: () => select(q.id) }, `Q${q.number} ${q.title}`);
const spaced = (nodes, gap) => nodes.flatMap((node, i) => i ? [gap, node] : [node]);

// What a question comes from, what it helps open and the decisions that depend on it. The first
// two are where it comes from, which is hidden with its body.
function relations(q) {
  const from = q.dependsOn.map(question), to = opensWith(q.id);
  const decision = d => d.decision ? h('strong', {}, `: ${words(d, d.decision)}`) : d.split ? `: ${t('split')}` : q.state !== 'foreseen' && `: ${t('undecided')}`;
  return h('div', { class: 'origin' },
    h('div', { id: 'question-origin' },
      from.length ? h('p', {}, `${t('comesFrom')} `, spaced(from.map(d => h('span', {}, link(d), decision(d))), ' · ')) : h('p', {}, t('independent')),
      to.length > 0 && h('p', {}, `${t('leadsTo')} `, spaced(to.map(link), ' · '))),
    h('p', { id: 'affects' }, affected(q)));
}

// Why each option is recommended, or isn't, and what the user said of theirs. Each text starts with what it is.
const part = (name, text) => text && h('span', { class: name }, h('strong', {}, t(name)), ' ', text);
const reasons = (q, o) => h('span', { class: 'reasons' }, o.key === q.recommended ? [part('why', q.why), part('weakPoint', q.weakPoint), part('wouldChange', q.wouldChange)] : part('whyNot', o.whyNot));
const rating = ([axis, value]) => h('span', { class: `rating r-${value}`, title: t(value) }, axis, h('span', { role: 'img', 'aria-label': t(value) }, h('i'), h('i'), h('i')));
const ratings = o => Object.keys(o.ratings).length > 0 && h('span', { class: 'ratings' }, Object.entries(o.ratings).map(rating));

// The option that an answer picks, if any. A variant accepted is one only if it
// is still called the same, since the options can change.
const optionIn = (q, given) => isAnswer(given) && (given.option ?? (given.accept && q.options.find(o => o.key === given.accept && o.title === titleIn(q, given))?.key));

let filled = null;
function showQuestion() {
  const another = filled !== selected;
  filled = selected;
  // No question is answered without reading it: each one opens with its body shown.
  if (another) bodyShown = true;
  const q = question(selected), locked = !answerable(q);
  // What the user answered is the card of its option or, with none, one of its own before
  // them. Either says whether it is decided or on its way, even as the question is being reopened.
  const given = q.decision ?? (isAnswer(q.sent) ? q.sent : null), picked = optionIn(q, given), state = q.decision ? 'decided' : q.progress;
  const yours = () => h('div', { class: 'yours' }, h('span', {}, h('strong', {}, t('yourAnswer')), h('span', { class: 'words' }, words(q, given))), icon(state, t(state)));
  const option = o => h('button', { class: 'option', 'data-key': `option-${o.key}`, 'data-option': o.key, disabled: locked, onclick: e => pickOption(q.id, o.key, e.detail > 1), onkeydown: notHeld },
    h('b', {}, o.key), h('span', {}, h('strong', {}, o.title), o.key === q.recommended && h('em', {}, t('recommended')), o.key === picked && part('yourNuance', given.text), o.detail && h('span', { class: 'detail' }, o.detail), ratings(o), reasons(q, o)), o.key === picked ? icon(state, t(state)) : locked && icon('locked'));
  fill('ask',
    h('div', { class: 'head' }, h('p', { class: 'number' }, `Q${q.number}`, pill(q), q.importance !== 'normal' && t(`${q.importance}Hint`)),
      h('div', { class: 'title' }, h('h2', { tabindex: -1, 'data-key': 'question' }, q.title),
        h('button', { class: 'toggle-body', 'data-key': 'body', 'aria-controls': q.body ? 'question-body question-origin' : 'question-origin', title: t('toggleBody'), onclick: toggleBody }, icon('fold')))),
    q.body && h('p', { class: 'body', id: 'question-body' }, q.body));
  fill('answers', relations(q),
    q.state === 'foreseen' ? h('p', { class: 'body' }, `${t('missing')} `, spaced(waitsFor(q).map(link), ' · '))
      : [q.state === 'open' && q.sent && !given && !isAboutPrototype(q.sent) && h('p', { class: 'given' }, icon(q.progress, t(q.progress)), words(q, q.sent)),
        q.state === 'deferred' && h('p', { class: 'given deferred' }, icon(q.progress ?? 'deferred', t(q.progress ?? 'deferred')), t('deferred')),
        ...(q.split ? apartLines(q) : []),
        q.previous && h('p', { class: 'previous' }, t('previous', { answer: q.previous })),
        h('div', { class: 'options' }, given && !picked && yours(), q.options.map(option))]);
  // The box the user types in stays the same one while they can type in it. A new
  // one would lose the cursor, what can be undone and a letter half composed.
  if (another || locked || !$('own')) {
    fill('actions',
      !locked && h('div', { class: 'own' }, h('label', { id: 'own-is', for: 'own' }),
        h('textarea', { id: 'own', 'data-key': 'own', rows: 1, oninput: e => prepareAnswer(q.id, { text: e.target.value.trim() && e.target.value }, true), onkeydown: doneWithKeys }),
        h('div', { id: 'done' })),
      q.progress && !(q.sent?.build && q.progress === 'working') && h('p', {}, moveIn(q.sent) && `${words(q, q.sent)}. `, t(q.progress)),
      h('div', { id: 'proto' }, prototypeLine(q)),
      h('p', { id: 'takes' }, taken(q)),
      h('p', { id: 'next' }, moves(q)));
    fillOwn();
  }
  showBody();
  if (another) $('asking').scrollTop = 0;
  pin();
  shown = signature();
  showAnswer();
}

// The question stays pinned at the top of what scrolls while it fits in half of it, and of a
// longer one only its first line and title, so it never covers the options. Whatever the user
// goes to is kept out from under it, with some room to spare.
const ROOM = 8;
const pinnedPart = () => $('ask').classList.contains('long') ? $('ask').querySelector('.head') : $('ask');
// How far the pinned part sticks out of the top of what scrolls: part of its padding goes up there.
const tucked = pinned => parseFloat(getComputedStyle(pinned).top);
function pin() {
  const area = $('asking'), ask = $('ask');
  if (!ask.querySelector('.head')) return;
  ask.classList.toggle('long', [...ask.children].reduce((height, part) => height + part.offsetHeight, 0) > area.clientHeight / 2);
  const pinned = pinnedPart();
  area.style.setProperty('--pinned', `${pinned.offsetHeight + tucked(pinned) + ROOM}px`);
  showEdge();
}
// The edge under the question shows once it is pinned, as what follows starts to pass under it.
function showEdge() {
  const pinned = pinnedPart();
  if (pinned) $('ask').classList.toggle('under', pinned.getBoundingClientRect().top - $('asking').getBoundingClientRect().top <= tucked(pinned) + 0.5);
}
$('asking').addEventListener('scroll', showEdge, { passive: true });
for (const box of [$('asking'), $('asking').firstElementChild]) new ResizeObserver(pin).observe(box);
// Going up to an option taller than the room under the question, the browser would show its
// end. Its start comes out from under the question first, and the browser then leaves it there.
// The focus the page gives back as it redraws moves nothing.
$('answers').addEventListener('focusin', ({ target }) => {
  if (refocusing) return;
  const area = $('asking'), clear = area.getBoundingClientRect().top + parseFloat(getComputedStyle(area).scrollPaddingTop), { top } = target.getBoundingClientRect();
  if (top < clear) area.scrollTop -= clear - top;
});

// The body of the question and where it comes from are hidden, leaving its first line and title,
// to give the options more room, and come back on a second press.
function showBody() {
  for (const hidden of [$('question-body'), $('question-origin')]) if (hidden) hidden.hidden = !bodyShown;
  document.querySelector('[data-key=body]').setAttribute('aria-expanded', String(bodyShown));
}
// What the user saw of the first option in sight, from right under what is pinned of the question,
// stays in sight with the room to spare: hidden, what follows comes up into the room it leaves; shown,
// the body takes as much room as that leaves it.
function toggleBody() {
  const area = $('asking'), clear = () => area.getBoundingClientRect().top + parseFloat(getComputedStyle(area).scrollPaddingTop), end = () => area.getBoundingClientRect().bottom;
  const under = clear() - ROOM, seen = [...$('answers').children].filter(child => !child.matches('.origin')).flatMap(child => child.matches('.options') ? [...child.children] : [child])
    .find(one => one.getBoundingClientRect().bottom > under && one.getBoundingClientRect().top < end());
  // How much of it was under the question, from its top, and how much of it was in sight below that.
  const was = seen?.getBoundingClientRect(), covered = was && Math.max(was.top, under) - was.top, inSight = was && Math.min(was.bottom, end()) - was.top - covered;
  bodyShown = !bodyShown;
  showBody();
  pin();
  if (!seen) return;
  const top = seen.getBoundingClientRect().top;
  area.scrollTop += top - Math.max(clear() - covered, Math.min(top, end() - inSight - covered));
}

// What changes in the question while it is being answered.
function showAnswer() {
  const q = question(selected), chosen = optionIn(q, q.decision ?? q.sent ?? prepared[q.id]);
  for (const button of document.querySelectorAll('.option')) button.setAttribute('aria-pressed', button.dataset.option === chosen);
  if ($('own')) {
    const given = prepared[q.id], { text, build, accept } = given ?? {}, option = optionIn(q, given);
    $('own-is').textContent = build ? t('directions') : option ? t('nuance', { option }) : accept ? t('nuanceVariant', { variant: titleIn(q, given) }) : t('ownWords');
    $('own').classList.toggle('chosen', Boolean(text));
    $('own').readOnly = Boolean(sending?.answers.includes(q.id));
    fill('done', isAnswer(prepared[q.id]) && h('button', { class: 'main', 'data-key': 'done', title: DONE_KEYS, 'aria-keyshortcuts': 'Control+Enter Meta+Enter', onclick: toNext }, t(nextToAnswer() ? 'doneNext' : 'done')));
  }
  fill('proto', prototypeLine(q));
  fill('takes', taken(q));
  fill('affects', affected(q));
  fill('next', moves(q));
  showPrototype();
}

const moves = q => [moveButtons(q), nextButton()];
// What the user can do with a question besides answering it, by the key of its
// button: defer it or reopen it, take it to a grilling of its own, or to that of
// one it depends on. Each says what it does in full in its tooltip.
function movesOf(q) {
  const move = q.state === 'open' ? 'defer' : 'reopen';
  return [
    ['open', 'deferred', 'decided'].includes(q.state) && { key: 'move', label: t(move), hint: t(`${move}Hint`), move: { [move]: true } },
    isLeft(q.state) && { key: 'split', label: t('splitIt'), hint: t('splitItHint'), move: { split: true } },
    ...q.joins.map(root => {
      const named = { question: `Q${question(root).number}` };
      return { key: `join-${root}`, label: t('join', named), hint: t('joinHint', named), move: { split: true, with: root } };
    }),
  ].filter(Boolean);
}
// The one that is prepared takes the place of the rest, with the cross that takes it back.
function moveButtons(q) {
  if (q.sent || isClosed()) return null;
  const all = movesOf(q), given = prepared[q.id], ready = all.find(({ move }) => given && same(move, given));
  if (ready) return h('span', { class: 'move' }, icon(moveIn(given)), h('span', {}, words(q, given)), cross(`undo-${ready.key}`, () => prepare(q.id, null)));
  return all.length ? h('span', { class: 'move' }, all.map(({ key, label, hint, move }) => h('button', { class: 'action', 'data-key': key, title: hint, onclick: () => prepare(q.id, move) }, label))) : null;
}

// What goes with a question that is about to be split off.
function taken(q) {
  const ids = q.takes.filter(id => !prepared[id] || prepared[id].split);
  return ids.length > 0 && (q.sent ?? prepared[q.id])?.split ? [`${t('takes')} `, ...spaced(ids.map(question).map(link), ' · ')] : null;
}

// Of one that was split off, why, what went with it and how its grilling starts,
// or the one it went with.
function apartLines(q) {
  const { with: root, why, grilling } = q.split, along = board.questions.filter(other => other.split?.with === q.id);
  return [h('p', { class: 'given split' }, icon('split'), t('split')), h('div', { class: 'apart' },
    root ? h('p', {}, `${t('wentWith')} `, link(question(root))) : [h('p', {}, why),
      along.length > 0 && h('p', {}, `${t('tookAlong')} `, spaced(along.map(link), ' · ')),
      commandToType(grilling ? 'splitGoesOn' : 'splitStart', grilling ?? `${board.grilling}/q${q.number}`)])];
}

// The decisions left in the air while the question they come from has no answer,
// or is about to lose it.
function affected(q) {
  if (!q.affects.length || (q.state === 'decided' && !(q.sent ?? prepared[q.id])?.reopen)) return null;
  return [`${t('affects')} `, ...spaced(q.affects.map(question).map(d => h('span', {}, link(d), h('strong', {}, `: ${words(d, d.decision)}`))), ' · ')];
}

// The way to the next question without an answer, the same one as Done, next. The list
// already shows which one it is, so only its tooltip and its name say it, and a screen
// reader doesn't read it again as what the button does.
function nextButton() {
  const next = nextToAnswer(), named = next && t('nextHint', { title: next.title });
  return next ? h('button', { class: 'link to-next', 'data-key': 'next', title: named, 'aria-label': named, 'aria-description': '', onclick: () => select(next.id) }, t('next'), icon('next')) : null;
}

// ── The prototype ── Under the question, the way to ask for one, to see it and to
// give it up. Seen, it takes the place of the question, with its thread beside it.
function variantOf(q) {
  const { variants } = lastVersion(q.prototype), named = key => variants.find(v => v.key === key);
  return named(picked[q.id]) ?? named((q.decision ?? q.sent ?? prepared[q.id])?.accept) ?? named(q.recommended) ?? variants[0];
}
function buildingLine(q) {
  const name = q.sent?.build && q.progress === 'working' ? 'building' : q.state === 'open' && lastVersion(q.prototype) && q.thread.some(m => m.on && m.progress === 'working') ? 'changing' : null;
  return name && h('p', { class: 'building' }, icon('working'), t(name));
}
// What changes in an answer as the user accepts a variant of the version on show.
const accepting = (q, { key }) => ({ option: null, accept: key, version: lastVersion(q.prototype).version });
const discardButton = q => h('button', { class: 'action', 'data-key': 'discard-prototype', onclick: () => prepare(q.id, { discard: true }) }, t('discardPrototype'));

// What the user prepared about it, with the cross that takes it back, or null. What they wrote to
// qualify a variant stays in the box, as it does when they take back an option.
function preparedOn(q) {
  const given = prepared[q.id];
  if (q.sent || !(isAboutPrototype(given) || given?.accept)) return null;
  return h('p', {}, icon(moveIn(given) ?? 'prepared'), h('span', {}, given.accept ? t('willAccept', { variant: words(q, given) }) : words(q, given)),
    cross(`undo-${given.build ? 'build' : given.discard ? 'discard-prototype' : 'accept'}`, () => given.accept ? prepareAnswer(q.id, { accept: null }) : takeBack(q.id)),
    given.build && h('label', {}, h('input', { type: 'checkbox', 'data-key': 'in-page', checked: given.inPage, onchange: e => prepareRequest(q.id, { inPage: e.target.checked }) }), t('inPage')));
}

function prototypeLine(q) {
  const version = lastVersion(q.prototype), see = version && h('button', { class: 'link', 'data-key': 'see-prototype', onclick: () => look(true) }, t('seePrototype', { n: version.version }));
  const given = preparedOn(q);
  const ask = () => h('button', { class: 'action', 'data-key': 'build', title: t(q.proposal ? 'prototypeProposedHint' : 'prototypeHint'), onclick: () => prepareRequest(q.id) }, t('prototype'));
  return [buildingLine(q), see, given, !given && answerable(q) && (hasNone(q.prototype) ? h('p', {}, q.proposal && h('span', {}, h('strong', {}, t('proposes')), ' ', q.proposal), ask())
    : !version && h('p', {}, t('askedFor'), discardButton(q)))].filter(Boolean);
}

function look(open) {
  const focused = $('prototype').contains(document.activeElement);
  leavePanel();
  looking = open;
  aim = undefined;
  showAnswer();
  showThread();
  if (focused) document.querySelector('[data-key=see-prototype]')?.focus();
  markRead();
}

// The frame is made again only for another version or variant, so that an update
// doesn't start over what the user is trying.
let framed = null;
function showPrototype(again = false) {
  const q = question(selected), version = lastVersion(q.prototype);
  looking &&= Boolean(version);
  document.body.classList.toggle('looking', looking);
  $('prototype').hidden = !looking;
  if (!looking) return;
  const variant = variantOf(q), given = preparedOn(q), name = t('prototypeVersion', { n: version.version });
  $('prototype').setAttribute('aria-label', name);
  fill('prototype-bar',
    h('div', { class: 'variants', role: 'group', 'aria-label': t('variants') }, version.variants.map(v => h('button', { 'data-key': `variant-${v.key}`, 'aria-pressed': String(v === variant), onclick: () => { picked[q.id] = v.key; aim = undefined; showPrototype(true); showThread(); } }, h('b', {}, v.key), ` ${v.title}`))),
    h('span', {}, name));
  fill('prototype-actions', buildingLine(q), given,
    q.sent && h('p', {}, icon(q.progress), `${words(q, q.sent)}. `, t(q.progress)), q.decision && h('p', {}, icon('decided'), words(q, q.decision)),
    !given && answerable(q) && [h('button', { class: 'main', 'data-key': 'accept', onclick: () => prepareAnswer(q.id, accepting(q, variant)) }, t('accept', { variant: variant.title })), discardButton(q)],
    h('button', { class: 'link', 'data-key': 'close-prototype', onclick: () => look(false) }, t('back')));
  const shows = `${q.number}/${version.version}?variant=${encodeURIComponent(variant.key)}`;
  if (framed === shows && !again) return;
  framed = shows;
  // Its code runs with an origin of its own, and can't reach this page, open another or send a form.
  if (!version.url) return fill('frame', h('iframe', { sandbox: 'allow-scripts', title: `${name}: ${variant.title}`, src: `prototypes/${shows}` }));
  const address = new URL(version.url);
  address.searchParams.set('variant', variant.key);
  fill('frame', h('p', {}, t('inApp'), ' ', h('a', { class: 'link', href: address.href, target: '_blank', rel: 'noreferrer' }, t('openVariant', { variant: variant.title }))));
}

// ── The settings of the board ── What the options of every question are rated on,
// and whether picking one goes to the next question, in every grilling. They are in
// the header while the grilling can be answered, whatever is on screen, each with a
// short name and its full sentence as its tooltip and its description. They are
// made once, so that neither the focus nor a click is lost on them as the board changes.
function showSettings() {
  const focused = document.activeElement, axes = board.sentAxes ?? preparedAxes, state = board.axesProgress ?? 'prepared', coming = axes && t('axesNew', { axes: axes.join(', ') });
  $('settings').hidden = isClosed();
  $('settings').setAttribute('aria-label', t('settings'));
  $('next-on-pick').checked = board.settings.nextOnPick;
  $('next-on-pick-name').textContent = t('nextOnPick');
  $('next-on-pick-is').title = $('next-on-pick').title = t('nextOnPickHint');
  // While the axes sent are being applied, they can't be changed.
  $('edit-axes').hidden = Boolean(board.sentAxes);
  $('edit-axes').textContent = t('editAxes');
  $('edit-axes').title = t('editAxesHint');
  // The axes that are coming, with their state. Cut short, they are whole in the tooltip.
  fill('axes-new', coming && [icon(state, t(state)), h('span', {}, coming)]);
  if (coming) $('axes-new').title = coming; else $('axes-new').removeAttribute('title');
  // A control that goes with the focus leaves it on the switch or, with none of them left, on the footer.
  if ($('settings').contains(focused) && !focused.checkVisibility()) ($('settings').hidden ? firstEnd() : $('next-on-pick'))?.focus();
}
$('next-on-pick').addEventListener('change', chooseNextOnPick);
$('edit-axes').addEventListener('click', () => editAxes());

// What opened the dialog of the axes, by its key, if it had one.
let axesFrom = null;
function editAxes() {
  axesFrom = document.activeElement?.dataset.key ?? null;
  const box = h('textarea', { rows: 6, required: true, 'aria-label': t('axes') });
  box.value = (preparedAxes ?? board.axes).join('\n');
  fill('axes', h('form', { method: 'dialog', onsubmit: () => prepareAxes(box.value.split('\n')) }, h('h2', {}, t('axes')), h('p', {}, t('axesHint')), box,
    h('div', {}, h('button', { class: 'action', type: 'button', onclick: () => $('axes').close() }, t('cancel')), h('button', { class: 'main' }, t('useAxes')))));
  $('axes').setAttribute('aria-label', t('axes'));
  $('axes').showModal();
}
// Closed, it gives the focus back to what opened it, which the browser does unless that was
// made again meanwhile, as a row of what is about to be sent is: then it leaves it in the dialog. Or else to the button in the header.
$('axes').addEventListener('close', () => {
  if (document.activeElement === document.body || $('axes').contains(document.activeElement)) ((axesFrom && document.querySelector(`[data-key="${axesFrom}"]`)) || $('edit-axes')).focus();
});

// An update of the board fills the question again only if it changes it.
let shown = null;
const signature = () => JSON.stringify([selected, isClosed(), { ...question(selected), thread: null, newReply: null }, ...[...question(selected).dependsOn.map(question), ...opensWith(selected)].map(q => [q.number, q.title, q.state])]);

// ── The thread ── What was said about the question, what the user adds before
// sending it, and the box they write in, which stays the same one. With a
// prototype, the user says whether each comment is about the question or about it.
// An answer that the agent replied to is there too, as an answer, and so is what
// they wanted to see in a prototype, as its directions.
const onWhat = on => on ? `v${on.version} · ${on.variant ?? t('aboutAll')}` : null;
function aimOf(q) {
  const box = inBox(q.id), last = lastVersion(q.prototype);
  if (box.text) return box.on ?? null;
  if (!last || aim === null || !(aim || looking)) return null;
  // The one they chose, if this version still has it.
  const isThere = aim && (aim.variant === null || last.variants.some(v => v.key === aim.variant));
  return { version: last.version, variant: isThere ? aim.variant : variantOf(q).key };
}
function aimAt(q, on) {
  const { id, text } = inBox(q.id);
  aim = on && { variant: on.variant };
  if (text) prepareComments(q.id, { [id]: { text, ...(on && { on }) } }); else showThread();
}
function aims(q, locked) {
  const last = lastVersion(q.prototype), now = aimOf(q);
  if (!last) return null;
  const choice = (key, label, on) => h('button', { 'data-key': `about-${key}`, disabled: locked, 'aria-pressed': String(on ? now?.variant === on.variant : !now), title: on?.variant ? last.variants.find(v => v.key === on.variant).title : null, onclick: () => aimAt(q, on) }, label);
  const { version } = last;
  return [h('span', {}, t('about')), choice('question', t('aboutQuestion'), null), ...last.variants.map(({ key }) => choice(`variant-${key}`, key, { version, variant: key })), choice('all', t('aboutAll'), { version, variant: null })];
}

// Reading a reply doesn't take it out of `fresh`: it is seen as new until the user
// goes to another question.
let talk = { question: null, shows: null, ids: [], fresh: [] };
function showThread() {
  const q = question(selected), another = talk.question !== q.id, fresh = q.thread.filter(m => m.unread || (!another && talk.fresh.includes(m.id))).map(m => m.id);
  const locked = isClosed() || Boolean(sending?.threads.includes(q.id)), shows = JSON.stringify([q.thread.map(m => ({ ...m, unread: null })), fresh, added(q.id), locked, looking, lastVersion(q.prototype)?.version]);
  const ids = [...q.thread, ...added(q.id)].map(m => m.id);
  // Without its question on screen, the thread says which one it is of.
  fill('thread-title', h('span', {}, t('thread')), panelOn && link(q));
  if (another) {
    $('comment').dataset.key = 'comment';
    for (const name of ['placeholder', 'aria-label']) $('comment').setAttribute(name, t('commentBox'));
  }
  // Filling the box moves the cursor, even with the same text.
  if ($('comment').value !== inBox(q.id).text) $('comment').value = inBox(q.id).text;
  $('comment').readOnly = locked;
  if (another || talk.shows !== shows) {
    fill('thread', !ids.length && h('p', {}, t('threadHint')), q.thread.map(m => message(m, q, fresh.includes(m.id))), added(q.id).map(c => pending(q.id, c, locked)));
    // What is new comes into view: the reply, or else the last thing said.
    const last = q.newReply ? q.thread.findLast(m => m.from === 'agent').id : ids.at(-1);
    if (another || ids.some(id => !talk.ids.includes(id))) $('thread').querySelector(`[data-message="${last}"]`)?.scrollIntoView({ block: 'nearest' });
    talk = { question: q.id, shows, ids, fresh };
  }
  $('about').setAttribute('aria-label', t('about'));
  fill('about', aims(q, locked));
  const n = written(q.id).length, ready = canSend() && n > 0, canAdd = !locked && Boolean(inBox(q.id).text.trim());
  fill('thread-actions',
    h('button', { class: 'action', 'data-key': 'add', 'aria-disabled': String(!canAdd), onclick: () => { if (canAdd) addComment(q.id); } }, t('addComment')),
    h('button', { class: 'action', 'data-key': 'draw', title: t('sketchHint'), 'aria-disabled': String(locked), onclick: () => addComment(q.id, { [crypto.randomUUID()]: { text: t('sketchIt'), added: true } }) }, t('sketch')),
    h('button', { class: 'main', 'data-key': 'send-only', 'aria-disabled': String(!ready), onclick: () => { if (ready) send(q.id); } }, board.connected ? t('sendOnly') : away(), board.connected && n > 1 && ` (${n})`));
}

const message = (m, q, isFresh) => h('div', { class: `message by-${m.from}${isFresh ? ' fresh' : ''}`, 'data-message': m.id },
  h('b', {}, t(m.answerIn ? 'yourAnswer' : m.directionsIn ? 'yourDirections' : m.from), isFresh && h('span', { class: 'new' }, t('newMessage')), m.progress && icon(m.progress, t(m.progress))), m.on && h('small', {}, onWhat(m.on)),
  m.version && h('strong', {}, t('prototypeVersion', { n: m.version })), m.title && h('strong', {}, [m.option, m.title].filter(Boolean).join(' · ')), m.text && h('p', {}, m.text), m.drawing ? picture(m.drawing) : null,
  !looking && m.version && m.version === lastVersion(q.prototype)?.version && h('button', { class: 'link', 'data-key': 'see-version', onclick: () => look(true) }, t('seePrototype', { n: m.version })));
const pending = (id, c, locked) => h('div', { class: 'message pending', 'data-message': c.id },
  h('p', {}, c.on && h('small', {}, onWhat(c.on)), c.text), !locked && cross(`remove-${c.id}`, () => { removeComment(id, c); $('comment').focus(); }));

// A drawing is the agent's SVG as an image: its code doesn't run, and it loads nothing.
function picture(svg) {
  const [, , width, height] = svg.match(/\sviewBox=["']([^"']*)/)[1].trim().split(/[\s,]+/).map(Number);
  const image = () => h('img', { src: `data:image/svg+xml,${encodeURIComponent(svg)}`, alt: t('drawing'), style: `aspect-ratio:${width}/${height}` });
  const small = image(), button = h('button', { class: 'drawing', title: t('enlarge'), onclick: () => {
    fill('drawing', image(), h('form', { method: 'dialog' }, h('button', { class: 'link' }, t('close'))));
    $('drawing').setAttribute('aria-label', t('drawing'));
    $('drawing').showModal();
  } }, small);
  small.addEventListener('error', () => button.replaceWith(h('p', { class: 'failed' }, t('drawingFailed'))));
  return button;
}

// What is new in a thread is read once its question is on screen.
function markRead() {
  if (!over && !panelOn && question(selected).newReply && document.visibilityState === 'visible') post('read', { question: selected });
}
document.addEventListener('visibilitychange', () => { if (board) markRead(); });

// ── The decisions, the end and the brief ── What was decided, in cards by topic.
// Beside it, the ADRs and the glossary or, before the user finishes, what the agent
// took as given and what is left. In a grilling that was split off, the brief is how
// what it brought compares with the repo. They take the place of the question and
// its thread.
const term = id => board.terms.find(one => one.id === id);
const adr = id => board.adrs.find(one => one.id === id);
const assumption = id => board.assumptions.find(one => one.id === id);
const asCorrected = id => ({ ...term(id), ...(term(id).sent ?? corrections[id]) });
const verdictIn = verdict => verdict.approve ? 'willApprove' : 'willDiscard';

function see(what) {
  const focused = ['decisions', 'graph'].some(id => $(id).contains(document.activeElement)), inFooter = $('footer').contains(document.activeElement), from = over;
  if (over === what) return;
  over = what;
  showSend();
  // What there is to review takes the focus from the button that opens it, to be read and
  // scrolled, and so that pressing the same key again doesn't use what comes in its place.
  if (inFooter && what === 'end') $('decisions').focus();
  else if (focused) document.querySelector(from === 'end' ? '[data-key=to-end]' : `#to-${from}`)?.focus();
  markRead();
}
const toggle = what => see(over === what ? null : what);
const VIEWS = ['brief', 'decisions', 'graph'];
for (const what of VIEWS) $(`to-${what}`).addEventListener('click', () => { if (board) toggle(what); });

const card = (name, title, n, ...children) => h('section', { class: `card ${name}` }, h('h3', {}, title, h('small', {}, n)), ...children);
// Filled again only when it changes, so that a text being selected stays so.
let decided = null;
function showDecisions() {
  const questions = board.questions.filter(q => q.state === 'decided'), waits = adrsToAnswer().length > 0;
  document.body.classList.toggle('deciding', Boolean(over));
  $('decisions').hidden = !over || over === 'graph';
  for (const what of VIEWS) $(`to-${what}`).setAttribute('aria-expanded', String(over === what));
  $('to-brief').hidden = !board.brief;
  $('to-brief').textContent = t('brief');
  $('to-decisions').replaceChildren(t('decisions'), h('small', {}, questions.length), ...(waits ? [icon('waits', t('adrWaits'))] : []));
  const shows = JSON.stringify([over, board.questions.map(q => [q.id, q.state, q.progress, q.title]), questions.map(q => q.decision), board.terms, board.adrs, corrections, verdicts, board.assumptions, asks, questions.map(q => prepared[q.id]), board.connected, board.finished, board.finishing, board.reopening, board.paused, toSend(), onItsWay()]);
  if ($('decisions').hidden || decided === shows) return;
  decided = shows;
  if (over === 'brief') return showBrief();
  const topics = [...new Set(questions.map(q => q.topic))].sort((a, b) => !a - !b);
  // The ones that wait for the user go first.
  const adrs = [...board.adrs].sort((a, b) => (b.state === 'proposed') - (a.state === 'proposed')), name = over === 'end' ? endName() : t('decisions');
  $('decisions').setAttribute('aria-label', name);
  fill('decisions',
    h('header', {}, h('h2', {}, name), over === 'decisions' && [h('p', {}, t(board.writes ? 'written' : 'notWritten')), h('button', { class: 'link', 'data-key': 'back', onclick: () => see(null) }, t('back'))], over === 'end' && ending()),
    h('div', { class: 'topics' }, !questions.length && h('p', {}, t('nothingDecided')),
      topics.map(topic => { const some = questions.filter(q => q.topic === topic); return card('topic', topic || t('otherTopics'), some.length, some.map(decision)); })),
    h('div', { class: 'papers' }, over === 'end' ? leftovers() : [
      adrs.length > 0 && card('adrs', t('adrs'), adrs.length, adrs.map(showAdr)),
      board.terms.length > 0 && card('terms', t('glossary'), board.terms.length, board.terms.map(showTerm))]));
}

function showBrief() {
  const { origin: from, brief } = board, where = one => one.where && h('p', {}, h('code', {}, one.where));
  const group = (name, item) => brief[name].length > 0 && card(name, t(`brief_${name}`), brief[name].length, brief[name].map(one => h('article', {}, item(one), where(one))));
  const says = one => h('p', { class: 'text' }, one.text);
  $('decisions').setAttribute('aria-label', t('brief'));
  fill('decisions',
    h('header', {}, h('h2', {}, t('brief')), h('p', {}, t('briefHint')), h('button', { class: 'link', 'data-key': 'back', onclick: () => see(null) }, t('back'))),
    h('div', { class: 'topics' }, group('changed', one => [h('p', { class: 'text' }, h('s', {}, one.text)), h('p', { class: 'text' }, h('strong', {}, t('now')), ' ', one.now)]), group('unsaid', says), group('same', says)),
    h('div', { class: 'papers' }, card('', t('comesFrom'), '', h('article', {}, h('h4', {}, from.question), h('p', {}, from.title), h('p', { class: 'text' }, from.why)))));
}

const inState = state => board.questions.filter(q => q.state === state);
// What there is to see before finishing, and the button that opens it. Paused, it can't be paused again.
const endName = () => t(board.finished ? 'isFinished' : board.finishing ? 'finishing' : inState('open').length && !board.paused ? 'pauseOrFinish' : 'reviewAndFinish');
// What has to come before finishing, or null.
const beforeFinish = () => toSend() ? t('unsentFirst', { n: toSend() }) : onItsWay() ? t('handledFirst') : null;
const canFinish = () => canSend() && !beforeFinish();

// What finishing does and what has to come before it. Once finished, what comes
// next. What the user can do with the grilling is in the footer.
function ending() {
  const open = inState('open').length, key = inState('open').filter(q => q.importance === 'key').length, first = beforeFinish();
  if (board.finished) return h('div', { class: 'ending' }, h('p', {}, t(inState('split').length ? 'finishedSplit' : 'finishedWhy')), h('p', {}, t('goOnHint')), !board.connected && resumeCommand());
  if (board.finishing) return h('div', { class: 'ending' }, h('p', {}, icon(board.finishing), t(board.finishing)));
  const adrs = (key, name, { length: n }) => n > 0 && h('p', { class: 'warning' }, h('span', {}, t(name, { n })), seeThem(key));
  return h('div', { class: 'ending' },
    h('p', {}, open ? t(board.paused ? 'openPaused' : 'openNow', { n: open }) : t('nothingOpen')),
    key > 0 && h('p', { class: 'warning' }, t('keyOpen', { n: key })),
    adrs('see-adrs', 'adrsUnanswered', adrsToAnswer()), adrs('see-held', 'adrsOnHold', adrsOnHold()),
    first && h('p', { class: 'warning' }, first));
}
// What takes the user to the ADRs they haven't approved, further down in the review.
const seeThem = key => h('button', { class: 'link', 'data-key': key, onclick: toUnapproved }, t('seeThem'));
function toUnapproved() {
  $('unapproved')?.scrollIntoView({ block: 'start' });
  $('unapproved')?.focus({ preventScroll: true });
}

function leftovers() {
  const left = (name, title, questions) => questions.length > 0 && card(name, t(title), questions.length, questions.map(pointer)), adrs = board.adrs.filter(a => a.state === 'proposed');
  const unapproved = adrs.length > 0 && card('adrs', t('unapproved'), adrs.length, !isClosed() && h('p', {}, t('unapprovedHint')), adrs.map(showAdr));
  // The summary and what asks before finishing take the user here.
  if (unapproved) Object.assign(unapproved, { id: 'unapproved', tabIndex: -1 }).dataset.key = 'unapproved';
  return [
    left('still-open', 'stillOpen', inState('open')),
    board.assumptions.length > 0 && card('assumptions', t('assumptions'), board.assumptions.length, board.assumptions.map(showAssumption)),
    unapproved,
    left('', 'neverAsked', inState('foreseen')), left('', 'deferred', inState('deferred')), left('', 'splitOff', inState('split'))];
}
const pointer = q => h('button', { class: 'decision', 'data-key': `left-${q.id}`, onclick: () => select(q.id) }, h('span', {}, h('small', {}, `Q${q.number}`), q.title), pill(q));

function showAssumption(one) {
  return h('article', { class: 'assumption' }, h('h4', {}, one.text), h('p', {}, one.why),
    (one.sent || asks[one.id]) ? h('div', { class: 'moves' }, said(one, t('willAsk'), () => prepareAsk(one.id, null)))
      : !isClosed() && h('div', { class: 'moves' }, h('button', { class: 'action', 'data-key': `ask-${one.id}`, onclick: () => prepareAsk(one.id, true) }, t('decideIt'))));
}

function decision(q) {
  const name = q.progress ?? moveIn(prepared[q.id]);
  return h('button', { class: 'decision', 'data-key': `decision-${q.id}`, onclick: () => select(q.id) }, h('span', {}, h('small', {}, `Q${q.number} ${q.title}`), h('strong', {}, words(q, q.decision))), name && icon(name, t(name)));
}

const source = from => h('p', { class: 'origin' }, `${t('comesFrom')} `, spaced(from.map(question).map(link), ' · '));
const file = one => one.file && h('p', {}, h('code', {}, one.file));
// What the user said of it, on its way or, with the cross that takes it back, still to be sent.
const said = (one, label, undo) => [icon(one.progress ?? 'prepared', t(one.progress ?? 'prepared')), h('span', {}, label), !one.sent && cross(`undo-${one.id}`, undo)];

const ADR_STATES = { proposed: 'adrProposed', approved: 'adrApproved', written: 'adrWritten', discarded: 'adrDiscarded' };
function showAdr(a) {
  const verdict = a.sent ?? verdicts[a.id], { version } = a;
  const answer = (name, given) => h('button', { class: 'action', 'data-key': `${name}-${a.id}`, onclick: () => prepareVerdict(a.id, { version, ...given }) }, t(name));
  return h('article', { class: `adr ${a.state}` },
    h('p', { class: 'state' }, t(ADR_STATES[a.state])), h('h4', {}, a.title),
    // Once written, it is in its file.
    a.state !== 'written' && [h('p', { class: 'text' }, a.text), h('p', {}, h('strong', {}, t('adrWhy')), ' ', a.why)],
    source(a.from), file(a),
    a.onHold && h('p', {}, `${t('missing')} `, spaced(a.from.map(question).filter(q => q.state !== 'decided').map(link), ' · ')),
    verdict ? h('div', { class: 'moves' }, said(a, t(verdictIn(verdict)), () => prepareVerdict(a.id, null)))
      : ['proposed', 'discarded'].includes(a.state) && !isClosed() && h('div', { class: 'moves' }, !a.onHold && answer('approve', { approve: true }), a.state === 'proposed' && answer('discard', { discard: true })));
}

function showTerm(one) {
  const changed = one.sent ?? corrections[one.id], { name, definition, avoid } = asCorrected(one.id);
  return h('article', { class: 'term' }, h('h4', {}, name), h('p', { class: 'text' }, definition),
    avoid.length > 0 && h('p', { class: 'avoid' }, t('avoid'), avoid.map(word => h('s', {}, word))),
    source(one.from), file(one),
    h('div', { class: 'moves' }, changed && said(one, t(one.sent ? one.progress : 'corrected'), () => prepareCorrection(one.id, null)),
      !one.sent && !isClosed() && h('button', { class: 'action', 'data-key': `correct-${one.id}`, onclick: () => editTerm(one.id) }, t('correct'))));
}

function editTerm(id) {
  const was = term(id), { name, definition, avoid } = asCorrected(id);
  const input = h('input', { required: true, pattern: '.*\\S.*', 'data-key': 'name' }), box = h('textarea', { rows: 3, required: true }), avoided = h('input');
  Object.assign(input, { value: name }), Object.assign(box, { value: definition }), Object.assign(avoided, { value: avoid.join(', ') });
  // A name or a definition left blank changes nothing of it.
  const use = () => {
    const given = { name: input.value.trim() || name, definition: box.value.trim() || definition, avoid: avoided.value.split(',').map(word => word.trim()).filter(Boolean) };
    prepareCorrection(id, Object.fromEntries(Object.entries(given).filter(([part, value]) => !same(value, was[part]))));
  };
  const field = (label, control) => h('label', {}, t(label), control);
  fill('term', h('form', { method: 'dialog', onsubmit: use }, h('h2', {}, t('correctionOf', { term: term(id).name })), field('termName', input), field('termDefinition', box), field('termAvoid', avoided),
    h('div', {}, h('button', { class: 'action', type: 'button', onclick: () => $('term').close() }, t('cancel')), h('button', { class: 'main' }, t('useTerm')))));
  $('term').setAttribute('aria-label', t('correct'));
  $('term').showModal();
}

// ── The graph ── Every question and what depends on what, in the place of the
// question and its thread. Each node and each line stays the same one while it is
// on the board, so that the style sheet animates what changes of it.
const QUESTION_STATES = { foreseen: 'isForeseen', open: 'isOpen', decided: 'decided', deferred: 'deferred', split: 'split' };
const nodes = new Map(), edges = new Map();
const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
lines.setAttribute('aria-hidden', 'true');
lines.innerHTML = '<defs><marker id="tip" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 .5L8 4 0 7.5z" fill="context-stroke"/></marker></defs>';
$('canvas').append(lines);
// The question that the user points at, with the mouse or the keyboard.
let pointed = null;

function showGraph() {
  const appears = $('graph').hidden;
  $('to-graph').textContent = t('graph');
  $('graph').hidden = over !== 'graph';
  if (over !== 'graph') { pointed = null; return; }
  $('graph').setAttribute('aria-label', t('graph'));
  if (appears) fill('graph-head', h('h2', {}, t('graph')), h('p', {}, t('graphHint')), h('button', { class: 'link', 'data-key': 'leave-graph', onclick: () => see(null) }, t('back')));
  const { width, height, nodes: places, edges: paths } = layout(board.questions, $('map').clientWidth);
  Object.assign($('canvas').style, { width: `${width}px`, height: `${height}px` });
  for (const [name, value] of Object.entries({ width, height })) lines.setAttribute(name, value);

  keepOnly(nodes, places.map(({ id }) => id));
  for (const { id, x, y, width, height } of places) {
    const q = question(id), state = [t(QUESTION_STATES[q.state]), q.decision && words(q, q.decision)].filter(Boolean).join(': ');
    const node = nodes.get(id)?.element ?? h('button', { 'data-key': `node-${id}`, onclick: () => select(id) });
    node.className = `node ${q.state}`;
    node.title = `${q.title}\n${state}`;
    if (id === selected) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    Object.assign(node.style, { insetInlineStart: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    node.replaceChildren(h('span', {}, h('b', {}, `Q${q.number}`), h('small', {}, state), stateIcon(q), replyMark(q)), h('strong', {}, q.title));
    if (!nodes.has(id)) nodes.set(id, { element: node }), $('canvas').append(node);
  }

  // A line that comes to cross more columns, or fewer, has another shape, which
  // can't be reached by moving: it is drawn again.
  const key = ({ from, to, columns }) => JSON.stringify([from, to, columns]);
  keepOnly(edges, paths.map(key));
  for (const path of paths) {
    const { element } = edges.get(key(path)) ?? { element: document.createElementNS(lines.namespaceURI, 'path') };
    for (const [name, value] of Object.entries({ d: path.d, pathLength: 1, 'marker-end': 'url(#tip)', class: `edge${question(path.from).state === 'decided' ? ' met' : ''}` })) element.setAttribute(name, value);
    if (!edges.has(key(path))) edges.set(key(path), { element, from: path.from, to: path.to }), lines.append(element);
  }
  light(pointed);
  if (appears) nodes.get(selected).scrollIntoView({ block: 'center', inline: 'center' });
}

function keepOnly(shown, keys) {
  for (const [key, { element }] of shown) if (!keys.includes(key)) element.remove(), shown.delete(key);
}

// Leaves lit the question the user points at, all that it comes from and all that it opens, or everything with null.
function light(id) {
  pointed = nodes.has(id) ? id : null;
  $('canvas').classList.toggle('following', Boolean(pointed));
  const { before, after } = pointed ? chain(board.questions, pointed) : { before: new Set(), after: new Set() };
  for (const [one, { element }] of nodes) element.classList.toggle('lit', before.has(one) || after.has(one));
  for (const { from, to, element } of edges.values()) element.classList.toggle('lit', [before, after].some(side => side.has(from) && side.has(to)));
}
const nodeAt = target => [...nodes].find(([, { element }]) => element === target?.closest?.('.node'))?.[0] ?? null;
for (const [event, isOn] of [['pointerover', true], ['pointerleave', false], ['focusin', true], ['focusout', false]]) $('canvas').addEventListener(event, e => light(isOn ? nodeAt(e.target) : null));
new ResizeObserver(() => { if (over === 'graph') showGraph(); }).observe($('map'));

// ── What the agent is doing ── The line under the header moves while it works, and
// so does the icon of each question it is on. Screen readers hear that it works, and not each thing it does.
function showAgent() {
  const working = work(), waits = onItsWay() > 0, ends = board.finishing ? 'finishing' : board.reopening ? 'goingOn' : board.finished ? 'isFinished' : null;
  const status = board.paused ? t('isPaused') : ends && (board.connected || ends === 'isFinished') ? t(ends) : !board.connected ? t('noAgent') : t(working ? 'agentWorking' : waits ? 'unread' : board.proposesFinish ? 'proposesFinish' : 'waiting');
  $('progress').hidden = !working;
  // Screen readers say it each time it is filled, so only when it changes.
  if ($('status').textContent !== status) $('status').textContent = $('status').title = status;
  $('doing').textContent = $('doing').title = (!ends && working?.text) || '';
  showPreparing();
  showClock();
}
function showClock() {
  const working = work(), seconds = working && Math.max(0, Math.floor((Date.now() - working.since) / 1000));
  for (const clock of document.querySelectorAll('.clock')) clock.textContent = working ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
}
setInterval(showClock, 1000);

// With nothing left to answer, what comes next, in the place of the question. It
// promises a round only if a foreseen question can open.
function showPreparing() {
  document.body.classList.toggle('preparing', panelOn);
  $('preparing').hidden = !panelOn;
  if (!panelOn) return;
  const working = work(), foreseen = inState('foreseen').filter(canBeDecided), title = t(!working ? 'unread' : foreseen.length ? 'preparing' : 'goingOver');
  $('preparing').setAttribute('aria-label', title);
  fill('preparing', h('div', { class: 'column' },
    h('h2', {}, title),
    working && h('p', { class: 'doing' }, working.text && h('span', {}, working.text), h('span', { class: 'clock' })),
    foreseen.length > 0 && h('div', { class: 'coming' }, h('h3', {}, t('foreseen')), h('p', {}, t('foreseenHint')), h('ul', {}, foreseen.map(q => h('li', {}, link(q))))),
    h('p', {}, t('meanwhile'))));
}
// The user opens a question or its prototype, in the place of the panel if it is there.
function leavePanel() {
  openedByUser = true;
  panelOn = false;
  showPreparing();
}

// What to type to the agent: to go on with the grilling, or for one that was split off.
const resumeCommand = () => commandToType('resume', board.grilling);
function commandToType(hint, grilling) {
  const command = h('code', {}, `/grill-board ${grilling}`);
  const copy = h('button', { class: 'action', onclick: async () => {
    // If the browser doesn't let it be copied, it is left selected.
    getSelection().selectAllChildren(command);
    if (await navigator.clipboard.writeText(command.textContent).then(() => true, () => false)) copy.textContent = t('copied');
  } }, t('copy'));
  return h('div', { class: 'resume' }, h('p', {}, t(hint)), h('div', {}, command, copy));
}

// With no agent, what happened, what becomes of the user's work and how to go
// on. Once the grilling is finished, an agent that goes isn't missed. Paused, it
// is the user who sent it away, so nothing has failed.
let warned = null;
function showLost() {
  const why = board.paused ? 'isPaused' : !board.connected && board.unfinished ? 'noAgent' : null, appears = why !== warned;
  warned = why;
  $('lost').hidden = !why;
  $('lost').classList.toggle('paused', why === 'isPaused');
  if (!why) return;
  const sent = onItsWay(), n = toSend();
  fill('lost-work', sent > 0 && h('p', {}, icon('saved'), t('sentSaved', { n: sent })), n > 0 && h('p', {}, icon('prepared'), t('notSent', { n })));
  // Screen readers say the warning each time it is filled, so only when it appears.
  if (!appears) return;
  fill('lost-what', icon(board.paused ? 'paused' : 'lost'), h('p', {}, h('strong', {}, t(why)), ' ', t(board.paused ? 'pausedWhy' : 'noAgentWhy')));
  fill('resume', resumeCommand());
}

// ── The footer and what is about to be sent ── Before finishing, the user also
// sees what is prepared, so all of it changes together.

// A button at the end of the footer: the main one, an action, or a link to the review or
// back from it. One comes in the place of another, so the second click of a double click
// does nothing. One that isn't ready says why, in its name or its title, unless it is only
// while something is being sent. It isn't disabled for the browser, which would take the focus off it.
const endButton = (key, name, act, { kind = 'action', ready = true, why = null, ...more } = {}) =>
  h('button', { class: kind, 'data-key': key, title: !ready && why, 'aria-disabled': String(!ready), ...more, onclick: e => { if (ready && e.detail < 2) act(); } }, name);

// What the user can do with the whole grilling now, with the main one last.
function footerButtons() {
  const n = toSend(), open = inState('open').length, inReview = over === 'end';
  const first = inReview ? endButton('leave-end', t('leaveReview'), () => see(null), { kind: 'link' })
    : endButton('to-end', endName(), () => see('end'), { kind: !n && !open && !isClosed() ? 'main' : 'link' });
  if (board.finished) return [first, goOnButton()];
  if (board.finishing) return [first];
  const toPause = inReview && !board.paused && endButton('pause', t('pause'), pause);
  if (n || (open && !inReview)) return [first, toPause, endButton('send', board.connected ? t('sendAll') : away(), () => send(), { kind: 'main', ready: canSend() && n > 0, why: n ? null : t('nothingToSend') })];
  if (!inReview) return [first];
  return [first, toPause, endButton('finish', !board.connected ? away() : finishName(open), askToFinish, { kind: 'main', ready: canFinish(), why: beforeFinish() })];
}
// Going on needs an agent. Without one, the button says so and can still be pressed: it
// sends nothing, and says beside it how to bring one back instead of doing nothing.
function goOnButton() {
  if (board.connected) return endButton('go-on', t('goOn'), () => end({ reopen: true }), { kind: 'main', ready: !sending && !board.reopening, why: t('goingOn') });
  return endButton('go-on', t('goOnWithAgent'), () => setHowToGoOn(!howToGoOn), { kind: 'main', 'aria-expanded': String(howToGoOn), 'aria-controls': 'go-on-how' });
}
function setHowToGoOn(on) {
  howToGoOn = on;
  showSend();
}
// It goes once an agent is back, and the focus that was in it goes to the button.
function fillHowToGoOn() {
  if (howToGoOn === Boolean($('go-on-how').firstChild)) return;
  const focused = $('go-on-how').contains(document.activeElement);
  // Screen readers say it as it is filled, so the part of the page that holds it is always there.
  if (howToGoOn) fill('go-on-how', h('div', { class: 'popover' }, h('p', {}, h('strong', {}, t('noAgent'))), resumeCommand()));
  else $('go-on-how').replaceChildren();
  if (focused) ($('footer').querySelector('[data-key=go-on]') ?? firstEnd()).focus();
}

// What finishing leaves: the questions open, which it defers, and the ADRs the user can still answer, which it leaves unwritten.
function finishName(open) {
  const adrs = adrsToAnswer().length;
  return adrs ? t(open ? 'finishDeferringLeaving' : 'finishLeaving', { open, n: adrs }) : open ? t('finishDeferring', { n: open }) : t('finish');
}

// With ADRs the user can still answer, finishing asks first, with the focus on what takes
// them to the ADRs, so that a key pressed again doesn't finish. It warns, and doesn't block.
function askToFinish() {
  if (!adrsToAnswer().length) return end({ finish: true });
  showUnwritten();
  $('unwritten').returnValue = '';
  $('unwritten').showModal();
}
// It changes with the board while it is open, and goes once there is nothing to ask or finishing has to wait.
// It counts all that finishing leaves unwritten, with the ones on hold apart.
function showUnwritten() {
  const adrs = adrsToAnswer(), held = adrsOnHold(), name = t('unwritten', { n: adrs.length + held.length });
  if (!adrs.length || !canFinish()) return $('unwritten').close();
  const titles = some => h('ul', {}, some.map(a => h('li', {}, a.title)));
  // The second click of a double click lands on the backdrop, or on what finishes if the dialog is there.
  fill('unwritten', h('form', { method: 'dialog' }, h('h2', {}, name), h('p', {}, t('unwrittenHint')), titles(adrs), held.length > 0 && [h('p', {}, t('unwrittenOnHold')), titles(held)],
    h('div', {}, h('button', { class: 'action', value: 'finish', 'data-key': 'finish-anyway', onclick: e => { if (e.detail > 1) e.preventDefault(); } }, t('finishAnyway')),
      h('button', { type: 'button', class: 'main', 'data-key': 'see-them', autofocus: true, onclick: leaveForUnapproved }, t('seeThem')))));
  $('unwritten').setAttribute('aria-label', name);
}
// As it closes, the browser gives the focus back to Finish, and says that it closed only later. The focus
// goes on to the ADRs at once, so that a key pressed again in between doesn't press Finish.
function leaveForUnapproved() {
  $('unwritten').close('see');
  toUnapproved();
}
// Closed with Escape, or by the board, it goes back to the review, on Finish, which stays while
// something is on its way. Finishing anyway leaves it there, as if Finish itself finished,
// so that the focus goes where it would, unless finishing can't be done any more.
$('unwritten').addEventListener('close', () => {
  if ($('unwritten').returnValue === 'see') return;
  ($('footer').querySelector('[data-key=finish]') ?? firstEnd()).focus();
  if ($('unwritten').returnValue === 'finish' && canFinish()) end({ finish: true });
});

function showSend() {
  showDecisions();
  showGraph();
  const rows = Object.keys(prepared).map(question).sort((a, b) => a.number - b.number), left = toAnswer().length, replied = withNewReply(board.questions), n = toSend();
  reviewing &&= n > 0;
  howToGoOn &&= board.finished && !board.connected;
  showLost();
  fill('footer',
    h('span', { class: failed && 'failed', role: failed && 'alert' }, failed ? t('sendFailed') : isClosed() ? t('readOnly') : left ? t('unanswered', { n: left }) : t(adrsToAnswer().length ? 'adrWaits' : 'allAnswered')),
    replied.length > 0 && h('button', { class: 'link replies', 'data-key': 'new-reply', onclick: () => select(replied[0].id) }, icon('replied'), t('newReplies', { n: replied.length })),
    n > 0 && h('button', { class: 'link', 'data-key': 'review', 'aria-expanded': String(reviewing), onclick: () => { reviewing = !reviewing; showSend(); } }, t('toSend', { n })),
    h('div', { class: 'ends' }, footerButtons()));
  if ($('unwritten').open) showUnwritten();
  fillHowToGoOn();
  showSettings();
  // As it goes, it leaves the focus on what opens it or, with nothing left in it, on the first button.
  if (!reviewing && $('review').contains(document.activeElement)) ($('footer').querySelector('[data-key=review]') ?? firstEnd()).focus();
  $('review').hidden = !reviewing;
  $('review').setAttribute('aria-label', t('review'));
  const row = (key, name, value, go, undo) => h('div', { class: 'row' },
    h('button', { 'data-key': `row-${key}`, onclick: go }, h('small', {}, name), h('strong', { title: value }, value)),
    cross(`undo-${key}`, undo));
  const inReview = q => [words(q, prepared[q.id]), prepared[q.id].build && prepared[q.id].text?.trim()].filter(Boolean).join(': ');
  fill('review', h('h2', {}, t('review')),
    rows.map(q => row(`q-${q.id}`, `Q${q.number} ${q.title}`, inReview(q), () => select(q.id), () => takeBack(q.id))),
    commented().sort((a, b) => a.number - b.number).flatMap(q => written(q.id).map(c => row(`c-${c.id}`, [t('commentOn', { question: `Q${q.number} ${q.title}` }), onWhat(c.on)].filter(Boolean).join(' · '), c.text, () => select(q.id), () => removeComment(q.id, c)))),
    Object.keys(corrections).map(id => ({ id, ...asCorrected(id) })).map(({ id, name, definition }) => row(`t-${id}`, t('correctionOf', { term: term(id).name }), `${name}: ${definition}`, () => see('decisions'), () => prepareCorrection(id, null))),
    Object.entries(verdicts).map(([id, verdict]) => row(`a-${id}`, t('adrNamed', { title: adr(id).title }), t(verdictIn(verdict)), () => see('decisions'), () => prepareVerdict(id, null))),
    Object.keys(asks).map(id => row(`s-${id}`, assumption(id).text, t('willAsk'), () => see('end'), () => prepareAsk(id, null))),
    preparedAxes && row('axes', t('axes'), preparedAxes.join(', '), editAxes, () => prepareAxes(board.axes)));
}

// ── What the user does ──
function goTo(id) {
  cancelMove();
  selected = id;
  looking = false;
  aim = undefined;
}

function select(id) {
  leavePanel();
  goTo(id);
  see(null);
  showQuestion();
  showThread();
  showList();
  markRead();
}

const storeKey = () => `grill-board ${board.id}`;
const keepHere = () => localStorage.setItem(storeKey(), JSON.stringify({ answers: prepared, axes: preparedAxes, comments, corrections, adrs: verdicts, asks, untold }));
const keptHere = () => JSON.parse(localStorage.getItem(storeKey()));

function keep(change) {
  untold = merge(untold, change);
  keepHere();
  tellServer();
}

const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);

// One request at a time, so that an old text never arrives after a newer one.
// What the server can't be told now goes with the next change or the next
// update of the board.
async function tellServer() {
  if (telling) return;
  telling = true;
  while (untold) {
    const told = untold;
    const response = await post('drafts', told);
    if (!response?.ok) break;
    if (untold !== told) continue;
    untold = null;
    // Another tab may have kept something newer here.
    if (same(keptHere()?.untold, told)) keepHere();
  }
  telling = false;
}

function usePrepared({ answers, axes, comments: kept, corrections: terms, adrs, asks: wanted }) {
  comments = Object.assign(Object.create(null), kept);
  for (const id of Object.keys(comments)) leaveComments(id, (commentId, comment) => comment);
  // What the user undid is kept as null.
  const given = all => Object.assign(Object.create(null), Object.fromEntries(Object.entries(all ?? {}).filter(([, one]) => one)));
  [prepared, corrections, verdicts, asks] = [answers, terms, adrs, wanted].map(given);
  preparedAxes = axes;
}

function prepare(id, answer, typing = false) {
  if (sending?.answers.includes(id)) return;
  if (answer) prepared[id] = answer; else delete prepared[id];
  failed = false;
  keep({ answers: { [id]: answer } });
  if (id === selected && !typing) fillOwn();
  showAnswer();
  showList();
  showSend();
}

// The option picked, or the variant accepted, and what the user writes are one answer,
// so changing either leaves the other as it was. Anything else they had prepared goes, except a request
// for a prototype as they write, since the text is then for it.
const ownIn = ({ option, accept, version, text }) => option || accept || text ? { ...(option && { option }), ...(accept && { accept, version }), ...(text && { text }) } : null;
function prepareAnswer(id, change, typing) {
  if (prepared[id]?.build && !change.option) prepareRequest(id, change, typing);
  else prepare(id, ownIn({ ...prepared[id], ...change }), typing);
}

// With the setting on, an option picked in a question with nothing prepared is seen as
// chosen for a moment, and then the board goes on to the next one without an answer. The
// timer of that moment, or null, and whether the last click was the one that led to the move.
const MOMENT = 500;
let leaving = null, movedOn = false;
function cancelMove() {
  clearTimeout(leaving);
  leaving = null;
}
// The user picks an option, or takes it back if it is the one they had. One that the version
// on show of the prototype has as a variant accepts it, as its button does. With the setting
// on, the second click of a double click does nothing, and neither does anything done
// again to the option that was just picked.
function pickOption(id, option, again) {
  const { nextOnPick } = board.settings, q = question(id), isPicked = optionIn(q, prepared[id]) === option, isNew = !prepared[id];
  if (nextOnPick && (again || (leaving && isPicked))) return;
  cancelMove();
  const variant = !isPicked && variantFor(q, q.options.find(o => o.key === option));
  // The prototype opens on what the user accepts.
  if (variant) picked[id] = option;
  prepareAnswer(id, variant ? accepting(q, variant) : { option: isPicked ? null : option, accept: null });
  if (nextOnPick && isNew) leaving = setTimeout(goOn, MOMENT, id, option);
}
// Held down, Enter would go on clicking the option.
function notHeld(e) {
  if (e.key === 'Enter' && e.repeat && board.settings.nextOnPick) e.preventDefault();
}
// Not if the user went to do something else meanwhile, which takes the focus off the
// option. Some browsers don't give it to a button that is clicked. The focus goes to the
// question, so that a key pressed again doesn't answer it.
function goOn(id, option) {
  leaving = null;
  const next = nextToAnswer(), { activeElement } = document;
  if (!next || over || looking || optionIn(question(id), prepared[id]) !== option || (activeElement !== document.body && activeElement?.dataset.key !== `option-${option}`)) return;
  select(next.id);
  movedOn = true;
  document.querySelector('#ask h2').focus();
}
// The second click of a slow double click comes once the next question is there, on
// whatever is in that spot.
document.addEventListener('click', e => {
  if (movedOn && e.detail > 1) e.preventDefault(), e.stopPropagation();
  else movedOn = false;
}, true);

// The server keeps it for every grilling. If it can't, the switch goes back.
async function chooseNextOnPick({ target }) {
  const nextOnPick = target.checked, was = board.settings;
  board.settings = { nextOnPick };
  if ((await post('settings', { nextOnPick }))?.ok) return;
  board.settings = was;
  showSettings();
}

// Asks for a prototype, with the answer that was there, so that it is one again
// if the request is taken back. Taking back anything else leaves nothing,
// but the cross of a variant accepted, beside it, leaves what qualified it.
function prepareRequest(id, change, typing) {
  const { inPage, ...given } = { ...prepared[id], ...change };
  prepare(id, { build: true, ...(inPage && { inPage }), ...ownIn(given) }, typing);
}
const takeBack = id => prepare(id, prepared[id].build ? ownIn(prepared[id]) : null);

// The user says that their answer is done. It was already kept, so this only goes on
// to the next question, with its box ready, or stays if there is none.
const DONE_KEYS = /Mac/.test(navigator.platform) ? '⌘ Enter' : 'Ctrl+Enter';
function toNext() {
  const next = nextToAnswer();
  if (next) select(next.id);
  (next ? $('own') : document.querySelector('[data-key=done]')).focus();
}
function doneWithKeys(e) {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
  e.preventDefault();
  if (isAnswer(prepared[selected])) toNext();
}

// Filling the box moves the cursor, even with the same text.
function fillOwn() {
  const text = prepared[selected]?.text ?? '';
  if ($('own') && $('own').value !== text) $('own').value = text;
}

// Leaves only some of the comments on a question.
function leaveComments(id, stays) {
  comments[id] = Object.fromEntries(Object.entries(comments[id]).filter(([commentId, comment]) => stays(commentId, comment)));
  if (!Object.keys(comments[id]).length) delete comments[id];
}

// Takes the comments that change, by id, with null for one taken away.
function prepareComments(id, change) {
  if (sending?.threads.includes(id)) return;
  comments[id] = { ...comments[id], ...change };
  leaveComments(id, (commentId, comment) => comment);
  failed = false;
  keep({ comments: { [id]: change } });
  showThread();
  showList();
  showSend();
}
$('comment').addEventListener('input', e => {
  const on = aimOf(question(selected));
  prepareComments(selected, { [inBox(selected).id]: e.target.value ? { text: e.target.value, ...(on && { on }) } : null });
});
// What was in the box goes up to the thread, before any other, and the box is
// ready for the next one.
function addComment(id, others) {
  const { id: box, text, on } = inBox(id);
  prepareComments(id, { [box]: text.trim() ? { text, added: true, ...(on && { on }) } : null, ...others });
  $('comment').focus();
}
const removeComment = (id, comment) => prepareComments(id, { [comment.id]: null });

const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);

function prepareAxes(names) {
  const axes = [...new Set(names.map(name => name.trim()).filter(Boolean))];
  preparedAxes = !axes.length || same(axes, board.axes) ? null : axes;
  failed = false;
  keep({ axes: preparedAxes });
  showSend();
}

// What the user says of a term, an ADR or an assumption, or null to take it back.
function prepareOn(kind, kept, id, given) {
  if (sending?.[kind].includes(id)) return;
  if (given) kept[id] = given; else delete kept[id];
  failed = false;
  keep({ [kind]: { [id]: given } });
  showSend();
}
const prepareCorrection = (id, changed) => prepareOn('corrections', corrections, id, changed && canCorrect(term(id), changed) ? changed : null);
const prepareVerdict = (id, verdict) => prepareOn('adrs', verdicts, id, verdict);
const prepareAsk = (id, asked) => prepareOn('asks', asks, id, asked);

// What was written as a prototype was asked for goes as its directions, and the option doesn't go.
const asSent = answer => answer.build ? { build: true, inPage: answer.inPage, directions: answer.text } : answer;
// Everything prepared, or only the thread of one question.
async function send(only) {
  const answers = only ? [] : Object.entries(prepared).map(([id, answer]) => ({ question: id, ...asSent(answer) })), threads = only ? [only] : commented().map(q => q.id);
  const toSay = threads.flatMap(id => written(id).map(c => ({ question: id, id: c.id, text: c.text, on: c.on })));
  const corrected = only ? [] : Object.entries(corrections).map(([id, changed]) => ({ term: id, ...changed })), judged = only ? [] : Object.entries(verdicts).map(([id, verdict]) => ({ adr: id, ...verdict }));
  const wanted = only ? [] : Object.keys(asks);
  // With answers sent, what comes next is up to the board.
  if (answers.length) openedByUser = false;
  await deliver('sends', { answers, comments: toSay, corrections: corrected, adrs: judged, asks: wanted, axes: (!only && preparedAxes) || undefined },
    { answers: answers.map(a => a.question), threads, corrections: corrected.map(c => c.term), adrs: judged.map(a => a.adr), asks: wanted });
}
// Once sent, the board comes back with all of it, which is what takes it out of
// what is prepared.
async function deliver(path, body, parts) {
  const show = () => { showAnswer(); showThread(); showSend(); };
  sending = { answers: [], threads: [], corrections: [], adrs: [], asks: [], ...parts };
  show();
  const response = await post(path, body);
  sending = null;
  failed = !response?.ok;
  show();
}
// Finishes the grilling, or opens it again.
const end = given => deliver('sends', given);
async function pause() {
  await deliver('pause', {});
  if (!failed) see(null);
}

function update(next) {
  const first = !board, was = !first && question(selected)?.state, hadToAnswer = !first && board.questions.some(answerable), hadPanel = panelOn;
  // Once it goes on, the question is back on screen.
  if (board?.finished && !next.finished && over === 'end') see(null);
  board = next;
  document.documentElement.lang = board.language;
  document.documentElement.dir = new Intl.Locale(board.language).getTextInfo?.().direction ?? 'ltr';
  document.title = $('title').textContent = board.title;
  $('list').setAttribute('aria-label', t('questions'));
  if (first) {
    const here = keptHere();
    untold = here?.untold ?? null;
    // What the server has, with the changes it never got. Without its answer, what is here.
    if (drafts) usePrepared(merge(drafts, untold));
    else if (here) usePrepared(here);
  }
  // The server takes out what was sent by itself.
  if (board.sentAxes || same(preparedAxes, board.axes)) preparedAxes = null;
  for (const id of Object.keys(prepared)) if (!(prepared[id] = stillGives(question(id), prepared[id]))) delete prepared[id];
  for (const id of Object.keys(comments)) leaveComments(id, commentId => question(id) && !question(id).thread.some(m => m.id === commentId));
  for (const id of Object.keys(corrections)) if (!canCorrect(term(id), corrections[id])) delete corrections[id];
  for (const id of Object.keys(verdicts)) if (!canJudge(adr(id), verdicts[id])) delete verdicts[id];
  for (const id of Object.keys(asks)) if (!canAsk(assumption(id))) delete asks[id];
  tellServer();
  // Once the question on screen is decided, the next one to answer takes its
  // place, now or when there is one, and so it does with the panel. Not if the user opened the question, is
  // in its thread or something there is still seen as new. One that was split off stays, with its command.
  const talking = () => question(selected).newReply || talk.fresh.length || isWriting();
  const givesWay = () => hadPanel ? !isWriting() : !['open', 'split'].includes(question(selected).state) && !talking();
  if (!question(selected) || (!openedByUser && (was === 'open' || (!hadToAnswer && board.questions.some(answerable))) && givesWay())) goTo((toAnswer()[0] ?? question(selected) ?? board.questions[0]).id);
  // While the user writes in the thread the panel doesn't come, but it stays if it was there.
  allSent = isAllSent();
  panelOn = allSent && board.connected && !board.paused && !openedByUser && (hadPanel || !isWriting());
  if (panelOn) looking = false;
  if (signature() === shown) showAnswer(); else showQuestion();
  showThread();
  showToggle();
  showAgent();
  showList();
  // One that is finished opens on how it ended, and one that was split off, until something is decided, on what it brought.
  if (first && (board.finished || (board.brief && !inState('decided').length))) over = board.finished ? 'end' : 'brief';
  showSend();
  markRead();
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (howToGoOn) setHowToGoOn(false); else if (reviewing) { reviewing = false; showSend(); } else if (over) see(null); else if (looking) look(false);
});
document.addEventListener('click', e => {
  if (reviewing && e.target.isConnected && !e.target.closest('#review, #footer, #axes, #term')) { reviewing = false; showSend(); }
  if (howToGoOn && e.target.isConnected && !e.target.closest('#go-on-how, [data-key=go-on]')) setHowToGoOn(false);
});

// Another tab of this board changed what is prepared.
addEventListener('storage', e => {
  if (!board || e.key !== storeKey() || !e.newValue) return;
  const here = keptHere();
  untold = here.untold;
  usePrepared(here);
  fillOwn();
  showAnswer();
  showThread();
  showList();
  showSend();
});

// What the server has of what was prepared, read once, when the page opens.
const drafts = await fetch('drafts').then(response => response.ok ? response.json() : null).catch(() => null);
const events = new EventSource('events');
events.addEventListener('message', e => update(JSON.parse(e.data)));
// Without the server there is no agent either, until one starts it again at the
// same address. The browser goes on trying by itself.
events.addEventListener('error', () => {
  const saved = all => all.map(one => ({ ...one, progress: one.progress && 'saved' }));
  if (board?.connected) update({ ...board, connected: false, working: null, ...Object.fromEntries(['axesProgress', 'finishing', 'reopening'].map(name => [name, board[name] && 'saved'])), questions: saved(board.questions).map(q => ({ ...q, thread: saved(q.thread) })), terms: saved(board.terms), adrs: saved(board.adrs), assumptions: saved(board.assumptions) });
});

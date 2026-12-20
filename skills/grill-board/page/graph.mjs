// Where each question and each dependency goes in the graph. The questions are in
// columns, each one after all that it depends on, so every line goes forwards.
// Between two columns there are no nodes, and a line that skips a column passes
// through a lane kept for it there, so none crosses a node.
const HEIGHT = 70, NARROW = 160, WIDE = 240, BETWEEN = 44, APART = 20, MARGIN = 24;

const mean = numbers => numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
const clamp = (low, n, high) => Math.round(Math.max(low, Math.min(n, high)));

export function layout(questions, space) {
  const links = questions.flatMap(q => [...new Set(q.dependsOn)].map(from => ({ from, to: q.id })));
  const columns = [], spots = new Map();
  const place = (column, height) => {
    const spot = { column, height, before: [], after: [] };
    (columns[column] ??= []).push(spot);
    return spot;
  };
  const join = (one, next) => { one.after.push(next); next.before.push(one); return next; };
  // The column of a question is the length of the longest chain that leads to it.
  const depths = new Map();
  const depth = id => {
    if (!depths.has(id)) depths.set(id, Math.max(-1, ...links.filter(l => l.to === id).map(l => depth(l.from))) + 1);
    return depths.get(id);
  };
  for (const { id } of questions) if (links.some(l => l.from === id || l.to === id)) spots.set(id, place(depth(id), HEIGHT));

  // The lines that leave the same question share their lanes.
  const lanes = new Map();
  const paths = links.map(({ from, to }) => {
    const path = [spots.get(from)], own = lanes.get(from) ?? [];
    lanes.set(from, own);
    for (let column = depth(from) + 1; column < depth(to); column++) path.push(own[column] ??= join(path.at(-1), place(column, 0)));
    join(path.at(-1), spots.get(to));
    return { from, to, path: [...path, spots.get(to)] };
  });

  // Each one near those it is joined to: first in which order, so that few lines
  // cross, and then how high.
  const pulled = (spot, side, key) => spot[side].length ? mean(spot[side].map(other => other[key])) : spot[key];
  const sweep = settle => {
    columns.slice(1).forEach(column => settle(column, 'before'));
    columns.slice(0, -1).reverse().forEach(column => settle(column, 'after'));
  };
  const number = column => column.forEach((spot, i) => { spot.order = (i + .5) / column.length; });
  columns.forEach(number);
  for (let i = 0; i < 8; i++) sweep((column, side) => {
    const wanted = new Map(column.map(spot => [spot, pulled(spot, side, 'order')]));
    number(column.sort((a, b) => wanted.get(a) - wanted.get(b)));
  });
  // The middle between as low and as high as they go in their order keeps them apart too.
  const spread = (column, wanted) => {
    const gap = i => (column[i - 1].height + column[i].height) / 2 + APART, low = [], high = [];
    for (let i = 0; i < column.length; i++) low[i] = i ? Math.max(wanted[i], low[i - 1] + gap(i)) : wanted[i];
    for (let i = column.length - 1; i >= 0; i--) high[i] = i < column.length - 1 ? Math.min(wanted[i], high[i + 1] - gap(i + 1)) : wanted[i];
    column.forEach((spot, i) => { spot.y = (low[i] + high[i]) / 2; });
  };
  columns.forEach(column => spread(column, column.map(() => 0)));
  for (let i = 0; i < 8; i++) sweep((column, side) => spread(column, column.map(spot => pulled(spot, side, 'y'))));

  const last = Math.max(0, columns.length - 1), room = space - 2 * MARGIN;
  const width = clamp(NARROW, (room - BETWEEN * last) / (last + 1), WIDE), step = last ? clamp(width + BETWEEN, (room - width) / last, 1.5 * width) : width + APART;
  const x = column => MARGIN + column * step;
  // A lane can be over the first node or under the last one.
  const joined = columns.flat(), bottom = all => Math.max(0, ...all.map(spot => spot.y + spot.height / 2));
  const top = Math.min(...joined.map(spot => spot.y - spot.height / 2)) - MARGIN;
  for (const spot of joined) spot.y = Math.round(spot.y - top);
  const end = joined.length ? bottom(joined) + 2 * APART : MARGIN;

  // The ones that nothing joins go below, in rows.
  const alone = questions.filter(q => !spots.has(q.id)), inRow = Math.max(last, Math.floor((room - width) / step)) + 1;
  alone.forEach(({ id }, i) => spots.set(id, { column: i % inRow, height: HEIGHT, y: end + HEIGHT / 2 + Math.floor(i / inRow) * (HEIGHT + APART) }));

  const line = path => path.slice(1).reduce((drawn, spot, i) => {
    const from = x(path[i].column) + width, to = x(spot.column), half = (from + to) / 2;
    return `${drawn}C${half} ${path[i].y} ${half} ${spot.y} ${to} ${spot.y}${spot.height ? '' : `H${to + width}`}`;
  }, `M${x(path[0].column) + width} ${path[0].y}`);
  const all = [...joined, ...spots.values()];
  return {
    width: x(Math.max(0, ...all.map(spot => spot.column))) + width + MARGIN,
    height: bottom(all) + MARGIN,
    nodes: questions.map(({ id }) => ({ id, x: x(spots.get(id).column), y: spots.get(id).y - HEIGHT / 2, width, height: HEIGHT })),
    edges: paths.map(({ from, to, path }) => ({ from, to, columns: path.length - 1, d: line(path) })),
  };
}

// Everything a question comes from and everything it opens, with itself.
export function chain(questions, id) {
  const follow = next => {
    const found = new Set([id]);
    for (const one of found) next(one).forEach(other => found.add(other));
    return found;
  };
  return { before: follow(one => questions.find(q => q.id === one).dependsOn), after: follow(one => questions.filter(q => q.dependsOn.includes(one)).map(q => q.id)) };
}

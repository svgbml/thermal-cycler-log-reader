'use strict';
// The screen. log.js reads the file, calc.js compares, chart.js draws.
let file = null;     // { name, run, table, choice, source }
let cmp = null, view = null, drawn = null, message = null, picked = null;
const clone = (o) => JSON.parse(JSON.stringify(o));
const defaults = () => ({ temp: 0.5, time: file?.table ? 5 : 1, lid: 3 });
let limits = defaults();
const signed = (n, d = 1) => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n), d);
const secs = (s) => (s < 120 ? `${num(s, s < 20 ? 1 : 0)} s` : `${Program.time(s)} min`);

// ---------- opening ----------
function show(name, run, extra = {}) {
  file = { name, run, ...extra };
  limits = defaults();
  $('program').value = run.method.length ? Program.format(Program.tidy(run.method), lang) : extra.program ?? recall('program', '');
  file.source = run.method.length ? 'programFile' : extra.program ? 'programExample' : $('program').value ? 'programKept' : 'programTyped';
  if (extra.lid) run.lidTarget = extra.lid;
  message = ['opened', { name }];
  compare(true);
}
async function open(f) {
  try {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return show(f.name, await Log.readEds(bytes));
    const text = await readText(f);
    if (Log.isMessages(text)) return show(f.name, Log.parseMessages(text));
    openTable(f.name, text);
  } catch (e) {
    message = [['noReadings', 'noTable'].includes(e.message) ? e.message : 'bad', { name: f.name }];
    file = cmp = null;
    render();
  }
}
function openTable(name, text, extra) {
  const table = Log.parseTable(text), choice = { ...table.guess };
  show(name, Log.fromTable(table, choice), { table, choice, ...extra });
}
// reset: also show the whole run again
function compare(reset) {
  const { stages, bad } = Program.parse($('program').value);
  file.bad = bad;
  cmp = Calc.compare(file.run, bad ? [] : stages, limits);
  file.stages = bad ? [] : stages;
  if (reset) { view = whole(); picked = null; }
  render();
}

// ---------- the result ----------
const cycleOf = (r) => { const s = file.stages[r.want.stage - 1]; return s.repeat > 1 ? t('cycleList', { list: r.want.cycle }) : t('where', { stage: r.want.stage, step: r.want.step, temp: num(r.want.temp, 1) }).toLowerCase(); };
function sentence(i) {
  const v = { n: i.count ?? i.rows?.length, of: i.of };
  if (i.stage && i.step) v.where = t('where', { stage: i.stage, step: i.step, temp: num(i.rows[0].want.temp, 1) + (i.rows[0].want.parts?.length > 1 ? ' …' : '') });
  if (i.worst?.want) { v.cycle = cycleOf(i.worst); v.off = signed(i.worst.off ?? 0); v.time = secs(i.worst.time ?? 0); v.want = secs(i.worst.want.time); }
  if (i.kind === 'extra') v.temp = num(i.rows[0].got.target, 1);
  if (i.kind === 'cycles') Object.assign(v, { stage: i.stage, done: i.done });
  if (i.kind === 'event') v.text = i.text;
  if (i.kind === 'gap') { v.n = i.count; v.size = secs(i.size); }
  if (i.kind === 'lid') { v.size = secs(i.seconds); v.temp = num(i.temp, 1); }
  if (i.kind === 'slow') { v.ramp = num(Math.abs(i.worst.ramp), 1); v.usual = num(i.usual, 1); }
  if (i.kind === 'coarse') { v.every = num(i.every, 1); v.shortest = num(i.shortest, 0); }
  return t('i_' + i.kind, v);
}
function facts() {
  const { run } = file, out = [], cycles = cmp.stages.filter((s) => s.repeat > 1), judged = cmp.rows.filter((r) => r.want && r.got && !r.short && r.off !== undefined);
  if (cycles.length) out.push(['fCycles', cycles.map((s) => t('ofCycles', s)).join(' + ')]);
  if (judged.length) out.push(['fOff', `${signed(judged.reduce((m, r) => (Math.abs(r.off) > Math.abs(m) ? r.off : m), 0))} °C`]);
  const [a, b] = cmp.rows.length ? [cmp.from, cmp.to] : [0, run.t[run.t.length - 1]];
  out.push(['fTime', Program.time(b - a)]);
  if (run.lid) {
    let lo = Infinity, hi = -Infinity;
    run.lid.forEach((x, i) => { if (x !== null && run.t[i] >= a && run.t[i] <= b) { lo = Math.min(lo, x); hi = Math.max(hi, x); } });
    if (hi >= lo) out.push(['fLid', t('toC', { lo: num(lo, 1), hi: num(hi, 1) })]);
  }
  out.push(['fEvery', `${num(Calc.interval(run.t), 1)} s`]);
  // the instrument writes seconds since 1970; a table holds the time of the day, without a time zone
  if (run.clock) out.push(['fStart', new Date(run.clock).toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', ...(run.kind === 'table' && { timeZone: 'UTC' }) })]);
  if (run.instrument) out.push(['fMachine', run.instrument.replace('_', '/')]);
  return out;
}
const what = (r) => { const list = [...(r.want ? r.bad : ['extra']), ...(r.hole ? ['hole'] : [])]; return list.length ? list.map((k) => t('n_' + k) + (k === 'temp' ? ` ${signed(r.off)} °C` : '')).join(', ') : t('n_ok'); };
const sign = (r) => (r.bad.includes('missing') ? '×' : r.bad.includes('temp') ? (r.off > 0 ? '▲' : '▼') : r.bad.includes('short') || r.bad.includes('cut') ? '−' : r.bad.includes('long') ? '+' : '');

function maps() {
  const out = [];
  for (const [i, s] of file.stages.entries()) {
    if (s.repeat < 2) continue;
    const grid = el('div', { className: 'map' });
    grid.style.setProperty('--n', s.repeat);
    for (let k = 1; k <= s.steps.length; k++) {
      const cells = cmp.rows.filter((r) => r.want?.parts.some((p) => p.stage === i + 1 && p.step === k)).map((r) => {
        const p = r.want.parts.find((q) => q.stage === i + 1 && q.step === k), text = t('cell', { cycle: p.cycle, step: k, what: what(r) });
        const b = el('button', { type: 'button', className: r.bad.length ? 'cell off' : 'cell', title: text, ariaLabel: text, onclick: () => r.got && look(r), tabIndex: r.bad.length ? 0 : -1 }, sign(r));
        if (r === picked) b.classList.add('picked');
        return b;
      });
      grid.append(el('span', { className: 'dim' }, `${t('mapStep', { step: k })}, ${num(s.steps[k - 1].temp, 1)} °C`), el('div', { className: 'cells' }, ...cells));
    }
    out.push(el('h3', {}, t('mapTitle', { stage: i + 1, repeat: s.repeat })), grid);
  }
  if (out.length) out.push(el('p', { className: 'dim' }, t('mapLegend')));
  return out;
}
function render() { // called at the start, after a change of language and after every comparison
  $('start').hidden = !!file;
  $('work').hidden = !file;
  $('clear').disabled = !file;
  $('formats').replaceChildren(...TEXT[lang].formats.map((x) => el('li', {}, x)));
  $('method').replaceChildren(...TEXT[lang].method.map((x) => el('li', {}, x)));
  $('status').textContent = message ? t(...message) + (file?.run.dropped ? ` ${t('dropped', { n: file.run.dropped })}` : '') : '';
  if (!file) return;
  const verdict = file.stages.length ? cmp.verdict : 'empty';
  $('result').className = verdict;
  $('verdict').textContent = t('v_' + verdict);
  $('facts').replaceChildren(...facts().map(([k, v]) => el('div', {}, el('dt', {}, t(k)), el('dd', {}, v))));
  $('issues').replaceChildren(...(cmp.issues.length ? cmp.issues.map((i) => {
    const text = sentence(i), body = i.at === null || i.at === undefined ? el('span', {}, text) : el('button', { type: 'button', onclick: () => (i.worst?.got ? look(i.worst) : focus(i.at - 120, i.at + 120)) }, text);
    const li = el('li', { className: i.level }, body);
    if (i.level === 'note') li.prepend(el('small', {}, t('levelNote')));
    return li;
  }) : [el('li', { className: 'fine' }, file.stages.length ? t('noIssues', { n: cmp.wanted }) : t('noProgram'))]));
  $('maps').replaceChildren(...maps());
  $('save').disabled = !cmp.rows.length;

  $('programFrom').textContent = t(file.source);
  $('programBad').textContent = file.bad ? t('programBad', { n: file.bad }) : '';
  $('program').setAttribute('aria-invalid', String(!!file.bad));
  $('programReset').hidden = !file.run.method.length || file.source === 'programFile';
  for (const [id, v] of [['tolTemp', limits.temp], ['tolTime', limits.time], ['tolLid', limits.lid], ['lidTarget', file.run.lidTarget]]) if (document.activeElement !== $(id)) $(id).value = num(v, 2);
  for (const id of ['lidTarget', 'tolLid']) $(id).disabled = !file.run.lid;
  $('columns').hidden = !file.table;
  if (file.table) {
    const names = file.table.columns.map((c) => [c.index, c.name || t('unnamed', { n: c.index + 1 })]), fill = (id, list, v) => { $(id).replaceChildren(...list.map(([k, s]) => el('option', { value: k }, s))); $(id).value = v; };
    fill('colTime', names, file.choice.time);
    fill('colUnit', ['s', 'min', 'h', 'ms'].map((u) => [u, t('u_' + u)]), file.choice.unit);
    fill('colTemp', [...(file.table.sample.length > 1 ? [['all', t('allColumns', { n: file.table.sample.length })]] : []), ...names], file.choice.temp);
    fill('colLid', [['', t('noColumn')], ...names], file.choice.lid);
    $('colUnit').disabled = !!file.table.columns.find((c) => c.index === Number(file.choice.time))?.clock;
    $('fahrenheit').checked = !!file.choice.fahrenheit;
  }
  if ($('all').open) table();
  chart();
}
function tableRows() {
  return cmp.rows.map((r) => [r.want?.stage ?? null, r.want?.cycle ?? null, r.want ? [...new Set(r.want.parts.map((p) => p.step))].join(' + ') : null, r.got ? Program.time(r.start) : null, r.want?.temp ?? null, r.got ? r.temp : null, r.got && r.want ? r.off : null,
    r.want ? (r.want.time === Infinity ? '∞' : r.want.time) : null, r.got ? r.time : null, r.ramp ?? null, what(r)]);
}
function table() {
  const digits = [0, 0, 0, 0, 2, 2, 2, 0, 1, 1];
  $('rows').replaceChildren(...tableRows().map((row, i) => el('tr', { className: cmp.rows[i].bad.length || !cmp.rows[i].want ? 'off' : '' }, ...row.map((v, k) => el('td', { className: k > 2 && k < 10 ? 'n' : '' }, typeof v === 'number' ? num(Math.round(v * 100) / 100 + 0, digits[k]) + (k === 7 || k === 8 ? ' s' : '') : v ?? '')))));
}

// ---------- the graph ----------
const end = () => file.run.t[file.run.t.length - 1];
const whole = () => { const [a, b] = cmp.rows.some((r) => r.got) ? [cmp.from, cmp.to] : [0, end()], m = (b - a) * 0.01; return { from: Math.max(0, a - 60 - m), to: Math.min(end(), b + m) }; };
function focus(from, to) {
  const size = Math.min(end(), Math.max(20, to - from));
  from = Math.min(Math.max(0, from), end() - size);
  view = { from, to: from + size };
  chart();
}
function look(r) {
  picked = r;
  const m = Math.max(40, (r.end - r.start) * 0.8);
  focus(r.start - m, r.end + m);
  $('maps').replaceChildren(...maps());
  $('recorder').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  read(r.start + (r.end - r.start) / 2);
}
const zoom = (k, at = (view.from + view.to) / 2) => focus(at - (at - view.from) * k, at + (view.to - at) * k), move = (k) => { const d = (view.to - view.from) * k; focus(view.from + d, view.to + d); };
function chart() {
  drawn = Chart.draw($('paper'), file.run, cmp, view, limits, (n) => num(n + 0, 1));
  $('paper').setAttribute('aria-label', t('chartLabel', { a: Program.time(view.from), b: Program.time(view.to) }));
  $('legend').replaceChildren(...[['pen', file.table ? 'lSensor' : 'lSample'], ['plan', 'lProgram'], ...(file.run.lid ? [['lid', 'lLid']] : []), ['fault', 'lBad']].map(([c, k]) => el('li', { className: c }, t(k))));
  $('readout').textContent = t('readoutHint');
}
function read(at) {
  const { run } = file;
  let i = Math.min(run.t.length - 1, Calc.lower(run.t, at));
  if (i > 0 && at - run.t[i - 1] < run.t[i] - at) i--;
  const x = drawn.x(run.t[i]), r = cmp.rows.find((q) => q.got && q.want && run.t[i] >= q.start && run.t[i] <= q.end);
  drawn.hair.setAttribute('x1', x); drawn.hair.setAttribute('x2', x);
  $('readout').textContent = t('readout', { time: Program.time(run.t[i]), temp: num(run.means[i], 1) }) + (run.lid?.[i] ? t('readoutLid', { lid: num(run.lid[i], 1) }) : '')
    + (r ? t('readoutStep', { stage: r.want.stage, cycle: r.want.cycle, step: r.want.step, want: num(r.want.temp, 1) }) : '');
}
let drag = null;
const place = (e) => drawn.time(e.clientX - $('paper').getBoundingClientRect().left);
$('paper').onpointerdown = (e) => { drag = { x: e.clientX, view: { ...view }, size: drawn.right - drawn.left }; $('paper').setPointerCapture(e.pointerId); };
$('paper').onpointermove = (e) => {
  if (drag && Math.abs(e.clientX - drag.x) > 3) { const d = (drag.x - e.clientX) / drag.size * (drag.view.to - drag.view.from); focus(drag.view.from + d, drag.view.to + d); }
  else if (!drag) read(place(e));
};
$('paper').onpointerup = $('paper').onpointercancel = (e) => { if (drag && Math.abs(e.clientX - drag.x) <= 3) read(place(e)); drag = null; };
// scrolling the page over the graph stays scrolling; with Ctrl (or a pinch on a touchpad) it zooms
$('paper').addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(e.deltaY > 0 ? 1.25 : 0.8, place(e)); } }, { passive: false });
$('paper').onkeydown = (e) => { const f = { ArrowLeft: () => move(-0.25), ArrowRight: () => move(0.25), '+': () => zoom(0.5), '=': () => zoom(0.5), '-': () => zoom(2), Home: () => { view = whole(); chart(); } }[e.key]; if (f) { e.preventDefault(); f(); } };
$('earlier').onclick = () => move(-0.5);
$('further').onclick = () => move(0.5);
$('nearer').onclick = () => zoom(0.5);
$('wider').onclick = () => zoom(2);
$('whole').onclick = () => { view = whole(); picked = null; render(); };
let width = innerWidth;
addEventListener('resize', () => { if (file && innerWidth !== width) { width = innerWidth; chart(); } });

// ---------- the settings ----------
$('program').oninput = () => {
  seal(); // a typed protocol can be private too
  file.source = 'programMine';
  compare(true);
  if (!file.bad) remember('program', $('program').value);
};
$('programReset').onclick = () => { $('program').value = Program.format(Program.tidy(file.run.method), lang); file.source = 'programFile'; compare(true); };
for (const [id, key] of [['tolTemp', 'temp'], ['tolTime', 'time'], ['tolLid', 'lid']]) $(id).onchange = () => { const n = Kit.number($(id).value); if (n !== null && n > 0) limits[key] = n; $(id).value = num(limits[key], 2); compare(); };
$('lidTarget').onchange = () => { const n = Kit.number($('lidTarget').value); file.run.lidTarget = n !== null && n > 0 ? n : null; $('lidTarget').value = num(file.run.lidTarget, 2); compare(); };
for (const [id, key] of [['colTime', 'time'], ['colUnit', 'unit'], ['colTemp', 'temp'], ['colLid', 'lid'], ['fahrenheit', 'fahrenheit']]) $(id).onchange = () => {
  const choice = { ...file.choice, [key]: id === 'fahrenheit' ? $(id).checked : $(id).value }, lidTarget = file.run.lidTarget;
  try { file.run = { ...Log.fromTable(file.table, choice), lidTarget }; file.choice = choice; message = ['opened', { name: file.name }]; } catch { message = ['noTable', { name: file.name }]; }
  compare(true);
};
$('all').ontoggle = () => { if ($('all').open && file) table(); };
$('save').onclick = () => download(t('outFile'), Kit.toCsv([['hStage', 'hCycle', 'hStep', 'hAt', 'hWant', 'hGot', 'hOff', 'hWantTime', 'hTime', 'hRamp', 'hNote'].map((k) => t(k) + (/Time/.test(k) ? ' (s)' : '')), ...tableRows().map((r) => r.map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)))], lang));
$('print').onclick = () => print();
$('example').onclick = () => openTable(Example.name, Example.text, { program: Example.program, lid: Example.lid });
onFiles(async ([f]) => { await open(f); });
start();

// node --test    (only invented data)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const TOOL = require('./tool.js');
for (const f of ['kit-text', 'kit', 'zip', 'log', 'calc', 'example', 'text']) require(`./${f}.js`);
const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');

// ---------- the programme ----------

const LIMITS = { temp: 0.5, time: 5, lid: 3 }, PLAN = Program.parse(Example.program).stages;
const steps = (text) => Program.parse(text).stages.map((s) => [s.repeat, ...s.steps.map((p) => [p.temp, p.time])]);

test('a programme can be typed in several ways', () => {
  assert.deepEqual(steps('95 10:00\n40x 95 0:15, 60 1:00\n4 ∞'), [[1, [95, 600]], [40, [95, 15], [60, 60]], [1, [4, Infinity]]]);
  assert.deepEqual(steps('95°C 10 min\n\n35 × 95 15s; 62,5 °C 30 | 72 @ 1m # extension\n72 1:00:00\n10 hold'), [[1, [95, 600]], [35, [95, 15], [62.5, 30], [72, 60]], [1, [72, 3600]], [1, [10, Infinity]]]);
  for (const [text, line] of [['95', 1], ['95 1:00\nwarm 20', 2], ['0x 95 10', 1], ['95 10 extra', 1], ['300 10', 1]]) assert.equal(Program.parse(text).bad, line, text);
  assert.deepEqual(Program.parse(''), { stages: [], bad: 0 });
});

test('a change per cycle, and writing a programme back as text', () => {
  const text = '95 2:00\n10x 94 0:15, 65 0:30 -0.5/c, 72 0:45 +2s/c@4\n4 ∞', { stages } = Program.parse(text);
  assert.equal(Program.format(stages, 'en'), text);
  assert.deepEqual(Program.parse(Program.format(stages, 'nl')).stages, stages);
  const all = Program.expand(stages);
  assert.deepEqual(all.filter((s) => s.step === 2).map((s) => s.temp).slice(0, 3), [65, 64.5, 64]);
  assert.deepEqual(all.filter((s) => s.step === 3).map((s) => s.time).slice(0, 5), [45, 45, 45, 47, 49]);
});

// ---------- tables ----------

const load = (faults, every, stages = PLAN) => { const table = Log.parseTable(Example.csv(Example.make(faults, every))), run = Log.fromTable(table, table.guess); run.lidTarget = 105; return Calc.compare(run, stages, LIMITS); };
const kinds = (c) => c.issues.map((i) => i.kind).sort();

test('a run that follows the programme gives no findings', () => {
  for (const every of [0.5, 1, 2, 3]) { const c = load({}, every); assert.deepEqual([c.verdict, c.matched, kinds(c)], ['ok', c.wanted, []], every); }
});

test('the example: every fault is found in the right cycle, and nothing else', () => {
  const c = load({ warm: { 18: 2.6, 19: 3.1, 20: 1.4 }, short: { 24: 9 }, slow: [11], lid: [17, 21] });
  assert.deepEqual(kinds(c), ['lid', 'short', 'slow', 'temp']);
  const of = (k) => c.issues.find((i) => i.kind === k), cycles = (k) => of(k).rows.map((r) => r.want.cycle);
  assert.deepEqual([cycles('temp'), cycles('short'), cycles('slow')], [[18, 19, 20], [24], [11]]);
  assert.ok(Math.abs(of('temp').worst.off - 3.1) < 0.3 && Math.abs(of('short').worst.late + 9) < 1.5 && Math.abs(of('slow').worst.ramp + 1.1) < 0.1);
});

test('missing, extra and lost cycles', () => {
  assert.deepEqual(load({ skip: [29, 30] }).stages[1], { stage: 2, repeat: 30, done: 28 });
  assert.deepEqual(kinds(load({ skip: [29, 30] })), ['cycles']);
  const stopped = load({ stop: 12 });
  assert.equal(stopped.stages[1].done, 12);
  assert.ok(kinds(stopped).includes('missing')); // the storage step at the end
  const more = load({}, 1, Program.parse(Example.program.replace('30x', '28x')).stages);
  assert.deepEqual([kinds(more), more.issues[0].rows.length], [['extra'], 6]);
  const loose = Program.parse('28x 95 0:15, 58 0:20, 72 0:30').stages; // cycles after the end of the programme
  assert.ok(load({}, 1, loose).issues.some((i) => i.kind === 'extra' && i.rows.length >= 6));
  const gap = load({ gap: 9 });
  assert.ok(gap.stages[1].done < 30 && kinds(gap).includes('gap') && gap.verdict === 'check');
  assert.ok(!kinds(gap).includes('long') && !kinds(gap).includes('short')); // not logged is not the same as wrong
});

test('a log with too few readings gets no verdict, and another programme is noticed', () => {
  assert.equal(load({}, 10).verdict, 'none');
  assert.ok(load({}, 1, Program.parse('37 60:00\n45x 98 0:05, 40 5:00').stages).verdict !== 'ok');
  assert.equal(load({}, 1, []).verdict, 'none');
});

test('columns are recognised in different layouts', () => {
  const lines = (head, row) => [head, ...Array.from({ length: 8 }, (_, i) => row(i))].join('\n');
  const run = (text) => { const table = Log.parseTable(text); return { ...Log.fromTable(table, table.guess), guess: table.guess }; };
  const a = run(lines('Elapsed (min),Cycle,Setpoint,Block temp,Lid', (i) => `${i / 2},1,95,${90 + i}.5,105`));
  assert.deepEqual([a.t[2], a.temps[2], a.lid[2]], [60, [92.5], 105]);
  const b = run(lines('Date\tTime\tT1 (°C)\tT2 (°C)', (i) => `28-12-2026\t23:59:5${i + 2 > 9 ? 9 : i + 2}\t${60 + i},1\t${61 + i},3`));
  assert.deepEqual(b.temps[1], [61.1, 62.3]);
  const c = run(lines('Datum;Temperatuur', (i) => `28-12-2026 13:05:0${i};${50 + i},5`));
  assert.deepEqual([c.t[1], c.temps[1]], [1, [51.5]]);
  const d = run(lines('Time;Sample', (i) => `${i < 4 ? `23:59:${56 + i}` : `00:00:0${i - 4}`};${50 + i}`));
  assert.deepEqual(d.t, [0, 1, 2, 3, 4, 5, 6, 7]); // past midnight
  const e = run(Array.from({ length: 8 }, (_, i) => `${i * 2}, ${20 + i * 3}.5`).join('\n')); // no names
  assert.deepEqual([e.t[3], e.temps[3]], [6, [29.5]]);
  const f = Log.parseTable(lines('Time (s),Temp (°F)', (i) => `${i},${203 + i}`));
  assert.ok(Math.abs(Log.fromTable(f, f.guess).temps[0][0] - 95) < 1e-9);
  for (const text of ['', 'hello', 'a,b\n1,2\n', '<html><p>1,2</p></html>']) assert.throws(() => Log.parseTable(text), /noTable/);
});

test('clocks and dates', () => {
  assert.deepEqual(['13:05:10', '5:10', '1:05:10 PM', '12:00:00 am', '0:00:01,5', '5', 'x'].map(Log.clock), [47110, 310, 47110, 0, 1.5, null, null]);
  assert.equal(Log.clock('28-12-2026 13:05'), Date.UTC(2026, 11, 28, 13, 5) / 1000);
  assert.equal(Log.clock('12/28/2026 13:05'), Log.clock('2026-12-28T13:05:00Z'));
});

// ---------- the log of the instrument ----------

// An invented messages.log with the same kinds of lines as the real ones.
function messages({ repeat = 3, late = {}, off = {}, stop = false, sampleFrom = 0 } = {}) {
  const out = [`Info 1000000000.000 <quote.message>`, '\tSTAGe -repeat=1 1 _HOLD_1 <multiline.stage>', '\t\tSTEP 1 <multiline.step>', '\t\t\tRAMP  -rate=99.1 95.0 95.0', '\t\t\tHOLD  20 ', '\t\t</multiline.step>', '\t</multiline.stage>',
    `\tSTAGe -repeat=${repeat} 2 _PCR_2 <multiline.stage>`, '\t\tSTEP 1 <multiline.step>', '\t\t\tRAMP  -rate=99.2 95.0 95.0', '\t\t\tHOLD  15 ', '\t\t</multiline.step>', '\t\tSTEP 2 <multiline.step>', '\t\t\tRAMP -increment=-1.0 -incrementCycle=1 -rate=99.3 60.0 60.0', '\t\t\tHACFILT  m1,x1,quant', '\t\t\tHoldAndCollect -pcr=true -Quant=True -Tiff=False 30 -increment=0', '\t\t</multiline.step>', '\t</multiline.stage>', '</quote.message>',
    'Info 1000000000.100 Instrument Properties: -product=QuantStudio3_5 -serialNumber=000 -hostname=x'];
  let at = 1000000001, T = 25, n = 0;
  const run = (s) => out.push(`Run ${at.toFixed(3)} ${s}`);
  const read = () => { at += 1; const s = n++ < sampleFrom ? '0.0,0.0' : `${T.toFixed(1)},${T.toFixed(1)}`; out.push(`Temperature ${at.toFixed(3)} -sample=${s} -heatsink=30.0 -cover=105.0 -block=${T.toFixed(1)},${T.toFixed(1)}`); };
  run('Starting "invented"'); run('Stage PRERUN'); run('Cycle 1'); run('Ramping -zones=Cover -targets=105.0 -rates=0.049');
  const step = (k, aim, time, key) => {
    run(`Step ${k}`); run(`Ramping -zones=Zone1,Zone2,EdgeHeater1 -targets=${aim}.0,${aim}.0,${aim}.0 -rates=1.6,1.6,`);
    while (Math.abs(aim - T) > 1) { T += Math.sign(aim - T) * Math.min(2, Math.abs(aim - T)); read(); }
    run(`Holding -time=${time}`);
    T = aim + (off[key] ?? 0);
    for (let i = 0; i < time + (late[key] ?? 0); i++) read();
  };
  run('Stage 1'); run('Cycle 1'); step(1, 95, 20, 'first');
  run('Stage 2');
  for (let c = 1; c <= repeat; c++) { run(`Cycle ${c}`); step(1, 95, 15, `${c}.1`); if (stop && c === 2) return out.join('\n'); step(2, 60 - c, 30, `${c}.2`); }
  run('Completed "invented"'); run('Stage POSTRun'); run('Ended "invented"');
  return out.join('\n');
}
const judge = (options) => { const run = Log.parseMessages(messages(options)); return { run, c: Calc.compare(run, Program.tidy(run.method), { ...LIMITS, time: 1 }) }; };

test('messages.log: programme, holds and verdict', () => {
  const { run, c } = judge();
  assert.equal(Program.format(Program.tidy(run.method), 'en'), '95 0:20\n3x 95 0:15, 59 0:30 -1/c');
  assert.deepEqual([run.instrument, run.holds.length, run.lidTarget, run.completed], ['QuantStudio3_5', 7, 105, true]);
  assert.deepEqual([c.verdict, c.matched, c.wanted, c.issues], ['ok', 7, 7, []]);
  assert.ok(c.rows.every((r) => r.short === false));
  assert.equal(judge({ sampleFrom: 3 }).c.verdict, 'ok'); // the first sample temperatures can be 0
});

test('messages.log: deviations and a run that was stopped', () => {
  const { c } = judge({ late: { '2.2': 7 }, off: { '3.1': -1.2 } });
  assert.deepEqual(c.issues.map((i) => [i.kind, i.stage, i.step, i.rows[0].want.cycle]), [['long', 2, 2, 2], ['temp', 2, 1, 3]]);
  assert.ok(Math.abs(c.issues[1].worst.off + 1.2) < 1e-6);
  const cut = judge({ stop: true }).c;
  assert.deepEqual([cut.verdict, cut.stages[1].done, kinds(cut).includes('stopped')], ['check', 1, true]);
  assert.throws(() => Log.parseMessages('Run 1.0 Starting "x"\n'), /noReadings/);
});

test('messages.log is found inside an .eds file, and a damaged file is refused', async () => {
  const body = Buffer.from(messages()), name = Buffer.from('apldbio/sds/messages.log'), sum = Zip.sum(body);
  const local = Buffer.alloc(30), entry = Buffer.alloc(46), tail = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(sum, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(name.length, 26);
  entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(sum, 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(body.length, 24); entry.writeUInt16LE(name.length, 28);
  tail.writeUInt32LE(0x06054b50, 0); tail.writeUInt16LE(1, 10); tail.writeUInt32LE(46 + name.length, 12); tail.writeUInt32LE(30 + name.length + body.length, 16);
  const zip = new Uint8Array(Buffer.concat([local, name, body, entry, name, tail]));
  assert.equal((await Log.readEds(zip)).holds.length, 7);
  const broken = zip.slice();
  broken[200] ^= 1;
  await assert.rejects(Log.readEds(broken), /zip/);
  await assert.rejects(Log.readEds(zip.slice(0, 500)));
});

// ---------- the same in every tool: keep these ----------

test('tables: separators, quotes and numbers', () => {
  assert.deepEqual(Kit.parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n\r\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(Kit.parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(['12,4', '1.234,5', '1,234.5', '1.234.567', '-0.5', '1e-3', 'A1', '', '1,2,3'].map(Kit.number), [12.4, 1234.5, 1234.5, 1234567, -0.5, 0.001, null, null, null]);
  assert.equal(Kit.toCsv([['a;b', 1.5, '=1+1', '-3', null]], 'nl'), `\uFEFF"a;b";1,5;'=1+1;-3;\r\n`);
  assert.ok(Kit.isNewer('1.10.0', '1.9.3') && !Kit.isNewer('1.0.0', '1.0.0') && !Kit.isNewer('0.9.9', '1.0.0'));
});

test('Dutch and English have the same texts, and every text that is used exists', () => {
  const gaps = (s) => [...JSON.stringify(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const T of [TEXT, KIT_TEXT]) {
    assert.deepEqual(Object.keys(T.nl).sort(), Object.keys(T.en).sort());
    for (const k of Object.keys(T.nl)) {
      assert.deepEqual(gaps(T.nl[k]), gaps(T.en[k]), k);
      assert.equal(Array.isArray(T.nl[k]) && T.nl[k].length, Array.isArray(T.en[k]) && T.en[k].length, k);
    }
  }
  const source = read('index.html') + read('app.js') + read('kit.js');
  for (const [, k] of source.matchAll(/(?:data-t="|\bt\(')(\w+)["']/g)) if (!k.endsWith('_')) assert.ok(k in TEXT.nl || k in KIT_TEXT.nl, k);
});

test('every element that the code asks for is on the page', () => {
  const html = read('index.html');
  for (const [, id] of (read('app.js') + read('kit.js')).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('the build is one file that loads nothing from elsewhere', () => {
  execFileSync(process.execPath, [`${__dirname}/build.js`]);
  const html = read(`dist/${TOOL.file}`);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="(?!data:)|@import/);
});

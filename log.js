'use strict';
// Reads logs of a PCR machine, without anything from the screen. Two kinds:
//   messages.log from Applied Biosystems instruments (QuantStudio, StepOne, ViiA 7), alone or inside an .eds file
//   a table (CSV or text) with a time column and one or more temperature columns
// Both give { kind, t, temps, lid, holds, notes ... }; t is in seconds from the first reading.
const Log = {
  // ---------- messages.log ----------
  // Lines look like: Temperature 1688415632.670 -sample=33.3,33.3 -heatsink=32.6 -cover=103.7 -block=33.3,33.3
  //                  Run 1688415686.449 Holding -time=600
  parseMessages(text) {
    const t = [], temps = [], block = [], lid = [], events = [], holds = [];
    let stage = '', cycle = null, step = null, target = null, rate = null, hold = null, rampStart = null, lidTarget = null, instrument = '', completed = false, ended = false;
    const list = (s) => (s ? s.split(',').map((x) => (x.trim() === '' ? NaN : Number(x))) : []);
    const option = (line, name) => line.match(new RegExp(` -${name}=(\\S*)`))?.[1];
    const close = (at) => { if (hold) { hold.end = at; holds.push(hold); hold = null; } };
    let last = null;
    for (const line of text.split(/\r?\n/)) {
      const m = /^(Temperature|Run|Info) (\d+(?:\.\d+)?) ?(.*)$/.exec(line);
      if (!m) continue;
      const at = Number(m[2]), rest = m[3];
      if (m[1] === 'Temperature') {
        const sample = list(option(line, 'sample')), blocks = list(option(line, 'block'));
        // some files start with a few readings in which the sample temperature is still 0
        const usable = sample.length && sample.some((x) => x !== 0) ? sample : blocks;
        if (!usable.some(Number.isFinite) || (t.length && at <= t[t.length - 1])) continue;
        t.push(at); temps.push(usable); block.push(blocks); lid.push(Log.finite(option(line, 'cover')));
        last = at;
        continue;
      }
      if (m[1] === 'Info') { const p = /^Instrument Properties:.*-product=(\S+)/.exec(rest); if (p) instrument = p[1]; continue; }
      last = at;
      const word = rest.split(' ', 1)[0];
      if (word === 'Stage') { close(at); stage = rest.slice(6).trim(); cycle = step = null; }
      else if (word === 'Cycle') { close(at); cycle = Log.finite(rest.slice(6)); step = null; }
      else if (word === 'Step') { close(at); step = Log.finite(rest.slice(5)); }
      else if (word === 'Ramping') {
        const zones = (option(line, 'zones') ?? '').split(','), to = list(option(line, 'targets')), rates = list(option(line, 'rates'));
        const cover = zones.findIndex((z) => /cover/i.test(z)), own = zones.flatMap((z, i) => (/^zone/i.test(z) ? [i] : []));
        if (cover >= 0 && Number.isFinite(to[cover])) lidTarget = to[cover];
        if (own.length) { target = own.map((i) => to[i]); rate = rates[own[0]] ?? null; rampStart = at; }
      } else if (word === 'Holding' && /^\d+$/.test(stage)) {
        close(at);
        hold = { stage: Number(stage), cycle: cycle ?? 1, step: step ?? 1, target: target && Log.mean(target), targets: target, rate, rampStart, start: at, asked: Log.finite(option(line, 'time')) };
      } else if (word === 'Completed') { close(at); completed = true; }
      else if (word === 'Ended') { close(at); ended = true; }
      if (/\b(paus|resum|abort|stopp|skipp|power|fail|error)/i.test(rest) && !/Pending Pause Cancelled/i.test(rest)) events.push({ at, text: rest.slice(0, 160) });
    }
    const open = !!hold;
    if (last !== null) close(last);
    if (!t.length) throw new Error('noReadings');
    const zero = t[0], rel = (x) => (x === null ? null : x - zero);
    for (const h of holds) { h.start = rel(h.start); h.end = rel(h.end); h.rampStart = rel(h.rampStart); }
    return { kind: 'instrument', instrument, clock: zero * 1000, t: t.map((x) => x - zero), temps, block, lid: lid.some((x) => x !== null) ? lid : null, lidTarget, holds,
      events: events.map((e) => ({ ...e, at: rel(e.at) })), completed, ended, open, method: Log.stagesFromMessages(text) };
  },
  finite: (s) => { const n = s === undefined || s === null || String(s).trim() === '' ? NaN : Number(s); return Number.isFinite(n) ? n : null; },
  mean: (a) => a.reduce((x, y) => x + y, 0) / a.length,

  // The instrument also writes the programme itself in the log, as STAGe / STEP / RAMP / HOLD lines.
  stagesFromMessages(text) {
    const stages = [];
    let step = null;
    for (const line of text.split(/\r?\n/)) {
      let m;
      if (/^<\/quote\.message>/.test(line) && stages.length) break;
      if ((m = /^\s*STAGe\s+(.*)/i.exec(line))) stages.push({ repeat: Number(/-repeat=(\d+)/i.exec(m[1])?.[1] ?? 1), steps: [] });
      else if (stages.length && /^\s*STEP\b/i.test(line)) stages[stages.length - 1].steps.push(step = { temp: null, time: 0 });
      else if (step && (m = /^\s*RAMP\s+(.*)/i.exec(line))) {
        const plain = m[1].replace(/-\w+=\S+/g, ' ').trim().split(/\s+/).map(Number).filter(Number.isFinite);
        if (plain.length) step.temp = Log.mean(plain);
        const inc = Number(/-increment=(\S+)/i.exec(m[1])?.[1] ?? 0);
        if (inc) { step.inc = inc; step.incFrom = Number(/-incrementCycle=(\d+)/i.exec(m[1])?.[1] ?? 2); }
      } else if (step && (m = /^\s*(HOLD|HoldAndCollect)\b(.*)/i.exec(line))) {
        const plain = m[2].replace(/-\w+=\S+/g, ' ').trim().split(/\s+/)[0];
        step.time = Number(plain) || 0;
        const inc = Number(/-increment=(\S+)/i.exec(m[2])?.[1] ?? 0);
        if (inc) { step.incTime = inc; step.incFrom ??= Number(/-incrementCycle=(\d+)/i.exec(m[2])?.[1] ?? 2); }
      }
    }
    return stages.filter((s) => s.steps.length && s.steps.every((p) => p.temp !== null));
  },

  // ---------- .eds: a zip file with messages.log in it ----------
  async readEds(bytes) {
    const files = Zip.open(bytes), name = [...files.keys()].find((n) => n.split('/').pop() === 'messages.log');
    if (!name) throw new Error('noReadings');
    return Log.parseMessages(await files.get(name)());
  },

  // ---------- a table ----------
  isMessages: (text) => /^(Temperature|Run) \d+(\.\d+)? /m.test(text),
  // Finds the separator, the line with names and the columns; lines above the table are skipped.
  parseTable(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/), full = lines.filter((l) => l.trim());
    const split = { ';': (l) => l.split(';'), '\t': (l) => l.split('\t'), ',': (l) => l.split(','), ' ': (l) => l.trim().split(/\s{2,}/) };
    const clean = (c) => c.trim().replace(/^"(.*)"$/, '$1').replaceAll('""', '"').trim();
    const value = (c) => Kit.number(c.replace(/\s*°?\s*[CF]$/, '')), filled = (c) => value(c) !== null || Log.clock(c) !== null;
    let best = null;
    for (const [sep, cut] of Object.entries(split)) {
      const rows = full.map((l) => cut(l).map(clean)), good = rows.filter((r) => r.length > 1 && r.filter(filled).length >= 2);
      const width = Calc.median(good.map((r) => r.length)), n = good.filter((r) => r.length === width).length;
      // with a decimal comma, a comma also splits the numbers: a semicolon or tab then wins because it is tried first
      if (n >= 3 && (!best || n > best.n * 1.2)) best = { rows, n, width, sep };
    }
    if (!best) throw new Error('noTable');
    const at = best.rows.findIndex((r) => r.length >= 2 && r.filter(filled).length >= 2 && Math.abs(r.length - best.width) <= 1);
    const above = best.rows[at - 1], named = above && above.length >= 2 && above.filter((c) => c && !filled(c)).length >= 2;
    const body = best.rows.slice(at).filter((r) => r.filter(filled).length >= 2), wide = Math.max(best.width, named ? above.length : 0);
    const columns = Array.from({ length: wide }, (_, k) => {
      const cells = body.map((r) => r[k] ?? ''), numbers = cells.map(value), clocks = cells.map(Log.clock);
      const isClock = clocks.filter((x) => x !== null).length > cells.length / 2;
      const some = numbers.filter((x) => x !== null);
      return { index: k, name: (named && above[k]) || '', clock: isClock, date: isClock && cells.some((c) => /\d[-/.]\d+[-/.]\d/.test(c)), numeric: some.length > cells.length / 2, values: isClock ? clocks : numbers,
        lo: some.reduce((m, x) => Math.min(m, x), Infinity), hi: some.reduce((m, x) => Math.max(m, x), -Infinity),
        rising: some.length > 2 && some.every((x, i) => !i || x >= some[i - 1]) && some[some.length - 1] > some[0] };
    }).filter((c) => c.clock || c.numeric);
    const timeName = /time|tijd|zeit|elapsed|second|\bsec\b|\bmin\b|\bs\b/i, setName = /set|target|doel|soll|gewenst|program/i, lidName = /lid|cover|deksel|deckel/i;
    const other = /cycle|cyclus|step|stap|stage|fase|\bno\b|\bnr\b|index|ramp|rate|power|volt|\bamp|current|humid|vocht|heat ?sink|ambient|omgeving/i;
    // the time of the day alone starts again at midnight, so a column with a date is better
    const time = columns.find((c) => c.date) ?? columns.find((c) => c.clock) ?? columns.find((c) => c.rising && timeName.test(c.name)) ?? columns.find((c) => c.rising);
    const warm = columns.filter((c) => c !== time && c.numeric && !c.clock && c.hi <= 230 && c.lo >= -30 && c.hi > 30 && !setName.test(c.name) && !other.test(c.name));
    const lid = warm.find((c) => lidName.test(c.name)) ?? null, rest = warm.filter((c) => !lidName.test(c.name)), sample = rest.filter((c) => /sample|monster|probe|tube|well/i.test(c.name));
    if (!time || !rest.length) throw new Error('noTable');
    const unit = time.clock ? 's' : /\bms\b|milli/i.test(time.name) ? 'ms' : /min/i.test(time.name) ? 'min' : /\b(h|hr|hours?|uur|uren)\b/i.test(time.name) ? 'h' : 's';
    return { columns, lines: body.length, guess: { time: time.index, unit, temp: (sample.length ? sample : rest).length === 1 ? (sample[0] ?? rest[0]).index : 'all', lid: lid?.index ?? '', fahrenheit: rest.some((c) => /°\s*F\b|fahrenheit|\(F\)/i.test(c.name)) }, warm: rest.map((c) => c.index), sample: (sample.length ? sample : rest).map((c) => c.index) };
  },
  // 13:05:10, 5:10.5, 2026-12-28 13:05:10, 28-12-2026 13:05 and 1:05:10 PM become seconds
  clock(s) {
    const m = /^(?:(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})[T ,]+)?(\d{1,3}):(\d{2})(?::(\d{2}))?([.,]\d+)?\s*(am|pm)?(?:Z|[+-]\d\d:?\d\d)?$/i.exec(s.trim());
    if (!m) return null;
    let h = Number(m[4]);
    if (m[8]) h = (h % 12) + (/pm/i.test(m[8]) ? 12 : 0);
    const part = m[7] ? Number(m[7].replace(',', '.')) : 0;
    // two parts without a date are minutes and seconds, as on a timer
    const day = m[1] !== undefined, sec = m[6] !== undefined || day || m[8] ? h * 3600 + m[5] * 60 + Number(m[6] ?? 0) : h * 60 + Number(m[5]);
    if (!day) return sec + part;
    let [a, b, c] = [m[1], m[2], m[3]].map(Number);
    if (m[1].length < 3) { [a, c] = [c, a]; if (b > 12) [b, c] = [c, b]; }
    return Date.UTC(a < 100 ? a + 2000 : a, b - 1, c) / 1000 + sec + part;
  },
  fromTable(table, choice) {
    const col = (i) => table.columns.find((c) => c.index === Number(i)), time = col(choice.time), scale = time.clock ? 1 : { ms: 0.001, s: 1, min: 60, h: 3600 }[choice.unit];
    const temp = (choice.temp === 'all' ? table.sample : [choice.temp]).map(col), lidCol = choice.lid === '' ? null : col(choice.lid);
    const c = (x) => (x === null || !choice.fahrenheit ? x : (x - 32) / 1.8);
    const t = [], temps = [], lid = [];
    let plus = 0, back = 0;
    for (let i = 0; i < table.lines; i++) {
      let at = time.values[i];
      const now = temp.map((k) => c(k.values[i]));
      if (at === null || now.every((x) => x === null)) continue;
      at = at * scale + plus;
      const last = t[t.length - 1];
      if (t.length && time.clock && !time.date && last - at > 43200) { plus += 86400; at += 86400; } // past midnight
      if (t.length && at <= last) { back++; continue; }
      t.push(at); temps.push(now.map((x) => x ?? NaN)); lid.push(lidCol ? c(lidCol.values[i]) : null);
    }
    if (t.length < 3) throw new Error('noTable');
    const keep = temps.map((r) => r.filter(Number.isFinite)), zero = t[0];
    return { kind: 'table', instrument: '', clock: time.date ? zero * 1000 : null, t: t.map((x) => x - zero), temps: keep, lid: lidCol ? lid : null, lidTarget: null, holds: null, events: [], completed: false, method: [], dropped: back };
  },
};
globalThis.Log = Log;

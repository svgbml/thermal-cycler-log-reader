'use strict';
// The programme, the holds in a temperature curve, and the comparison of the two. Nothing here touches the screen.

const Program = {
  // One stage per line: "95 10:00", "40x 95 0:15, 60 1:00", "10x 65 0:30 -1/c, 72 0:45", "4 inf".
  // Gives { stages, bad }, where bad is the number of the first line that could not be read.
  parse(text) {
    const stages = [];
    let bad = 0;
    text.split(/\r?\n/).forEach((raw, i) => {
      let line = raw.replace(/#.*$/, '').trim();
      if (!line || bad) return;
      const times = /^(\d+)\s*[x×*]\s*:?\s*/i.exec(line);
      if (times) line = line.slice(times[0].length);
      const steps = line.split(/\s*(?:[;|]|,(?=\s)|,$)\s*/).filter(Boolean).map(Program.step), repeat = times ? Number(times[1]) : 1;
      if (!steps.length || steps.includes(null) || repeat < 1 || repeat > 200 || steps.length > 40) bad = i + 1;
      else stages.push({ repeat, steps });
    });
    if (!bad && stages.reduce((n, s) => n + s.repeat * s.steps.length, 0) > 3000) bad = 1;
    return { stages, bad };
  },
  step(s) {
    const n = '(\\d+(?:[.,]\\d+)?)', m = new RegExp(`^${n}(?:\\s*(?:°\\s*C|C\\b|[@=/:])\\s*|\\s+)+(?:(\\d+):(\\d\\d)(?::(\\d\\d))?|${n}\\s*(s|sec|m|min|h|u|uur)?|(∞|inf|hold|oneindig|forever))(?=\\s|$)(.*)$`, 'i').exec(s);
    if (!m) return null;
    const v = (x) => Number(x.replace(',', '.')), step = { temp: v(m[1]) };
    if (m[7]) step.time = Infinity;
    else if (m[2]) step.time = m[4] ? m[2] * 3600 + m[3] * 60 + Number(m[4]) : m[2] * 60 + Number(m[3]);
    else step.time = v(m[5]) * ({ m: 60, h: 3600, u: 3600 }[(m[6] ?? 's')[0].toLowerCase()] ?? 1);
    let rest = m[8].trim();
    while (rest) { // a change per cycle: -0.5/c for the temperature, +5s/c for the time, @3 for the first cycle that changes
      const c = /^([+-]\d+(?:[.,]\d+)?)\s*(?:°?C|(s))?\s*\/\s*c(?:y[a-z]*)?(?:@(\d+))?\s*/i.exec(rest);
      if (!c) return null;
      step[c[2] ? 'incTime' : 'inc'] = v(c[1]);
      if (c[3]) step.incFrom = Number(c[3]);
      rest = rest.slice(c[0].length);
    }
    return step.temp <= 120 ? step : null;
  },
  time(s) {
    if (s === Infinity) return '∞';
    const r = Math.round(s), two = (n) => String(n).padStart(2, '0');
    return r >= 3600 ? `${Math.floor(r / 3600)}:${two(Math.floor(r / 60) % 60)}:${two(r % 60)}` : `${Math.floor(r / 60)}:${two(r % 60)}`;
  },
  format(stages, lang) {
    const n = (x) => { const s = String(Math.round(x * 100) / 100); return lang === 'nl' ? s.replace('.', ',') : s; }, sign = (x) => (x > 0 ? '+' : '') + n(x);
    return stages.map((s) => (s.repeat > 1 ? `${s.repeat}x ` : '') + s.steps.map((p) => `${n(p.temp)} ${Program.time(p.time)}`
      + (p.inc ? ` ${sign(p.inc)}/c${p.incFrom > 2 ? `@${p.incFrom}` : ''}` : '') + (p.incTime ? ` ${sign(p.incTime)}s/c${p.incFrom > 2 ? `@${p.incFrom}` : ''}` : '')).join(', ')).join('\n');
  },
  // Instruments can change the temperature from the first cycle on; here the second cycle is the first that changes.
  tidy(stages) {
    return stages.map((s) => ({ repeat: s.repeat, steps: s.steps.map((p) => {
      const q = { ...p, from: undefined };
      if (q.incFrom === 1) { q.temp += q.inc ?? 0; q.time += q.incTime ?? 0; delete q.incFrom; }
      delete q.from;
      return q;
    }) }));
  },
  expand(stages) {
    return stages.flatMap((s, i) => Array.from({ length: s.repeat }, (_, c) => s.steps.map((p, k) => {
      const n = Math.max(0, c + 2 - (p.incFrom ?? 2));
      return { stage: i + 1, cycle: c + 1, step: k + 1, temp: p.temp + n * (p.inc ?? 0), time: Math.max(0, p.time + n * (p.incTime ?? 0)) };
    })).flat());
  },
};

const Calc = {
  BAND: 1,      // °C: a hold starts when the sample is this close, as in the logs of the instruments themselves
  SETTLE: 5,    // s: the temperature of a hold is judged after this time
  median(a) { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
  mean: (a) => a.reduce((x, y) => x + y, 0) / a.length,
  interval: (t) => Calc.median(t.slice(1).map((x, i) => x - t[i])),
  lower(t, x) { let a = 0, b = t.length; while (a < b) { const m = (a + b) >> 1; if (t[m] < x) a = m + 1; else b = m; } return a; }, // first index with t >= x

  // A longer pause between two readings than this is a gap in the log.
  wide: (every) => Math.max(5, 5 * every),

  // Finds where the temperature stands still, without knowing the programme.
  findHolds(t, y) {
    const n = t.length;
    if (n < 3) return [];
    const half = 1.5, wide = Calc.wide(Calc.interval(t)), hole = (i) => t[i] - t[i - 1] > wide, slope = new Float64Array(n);
    for (let i = 0, a = 0, b = 0; i < n; i++) {
      while (a < i && t[i] - t[a + 1] >= half) a++;
      if (b < i) b = i;
      while (b < n - 1 && t[b] - t[i] < half) b++;
      const from = Math.min(a, Math.max(0, i - 1)), to = Math.max(b, Math.min(n - 1, i + 1));
      slope[i] = (y[to] - y[from]) / (t[to] - t[from]);
    }
    const groups = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(slope[i]) > 0.15) continue;
      const g = groups[groups.length - 1];
      if (g && g.b === i - 1 && !hole(i) && Math.abs(y[i] - y[g.a]) < 0.8) g.b = i; else groups.push({ a: i, b: i });
    }
    const level = (g) => Calc.median(Array.from({ length: g.b - g.a + 1 }, (_, k) => y[g.a + k]));
    const flat = [];
    for (const g of groups) {
      g.level = level(g);
      const p = flat[flat.length - 1];
      let same = p && Math.abs(p.level - g.level) < 0.6;
      for (let i = p?.b ?? 0; same && i <= g.a; i++) if (Math.abs(y[i] - p.level) > Calc.BAND || (i > p.b && hole(i))) same = false;
      if (same) { p.b = g.b; p.level = level(p); } else flat.push(g);
    }
    // A very short hold has no still part, only a turning point.
    const turns = [];
    let low = 0, high = 0, up = 0;
    for (let i = 1; i < n; i++) {
      if (y[i] > y[high]) high = i;
      if (y[i] < y[low]) low = i;
      if (up >= 0 && y[high] - y[i] >= 3) { if (up > 0 || high > 0) turns.push(high); up = -1; low = i; high = i; }
      else if (up <= 0 && y[i] - y[low] >= 3) { if (up < 0 || low > 0) turns.push(low); up = 1; high = i; low = i; }
    }
    for (const i of turns) if (!flat.some((g) => (i >= g.a && i <= g.b) || (Math.abs(g.level - y[i]) < Calc.BAND && [Math.min(i, g.a), Math.max(i, g.b)].every((k) => Math.abs(y[k] - y[i]) < 2) && Math.min(Math.abs(t[i] - t[g.a]), Math.abs(t[i] - t[g.b])) < 5))) flat.push({ a: i, b: i, level: y[i] });
    flat.sort((p, q) => p.a - q.a);
    // Widen every hold to the moments at which the curve enters and leaves the band.
    return flat.map((g, k) => {
      const near = [flat[k - 1], flat[k + 1]].map((o) => (o ? Math.min(Calc.BAND, Math.abs(o.level - g.level) / 2) : Calc.BAND));
      const edge = (i, dir, band) => {
        while (i + dir >= 0 && i + dir < n && !hole(Math.max(i, i + dir)) && Math.abs(y[i + dir] - g.level) <= band) i += dir;
        const o = i + dir;
        if (o < 0 || o >= n || hole(Math.max(i, o))) return t[i];
        const limit = g.level + Math.sign(y[o] - g.level) * band;
        return t[i] + (t[o] - t[i]) * Math.min(1, Math.max(0, (limit - y[i]) / (y[o] - y[i])));
      };
      return { start: edge(g.a, -1, near[0]), end: edge(g.b, 1, Math.min(0.4, near[1])), target: g.level };
    }).filter((h, k, all) => k === 0 || h.end > all[k - 1].end + 1e-9);
  },

  // Steps next to each other with the same temperature look like one hold in a curve.
  merge(steps) {
    const out = [];
    for (const s of steps) {
      const p = out[out.length - 1];
      if (p && Math.abs(p.temp - s.temp) < 0.5) { p.time += s.time; p.parts.push(s); } else out.push({ ...s, parts: [s] });
    }
    return out;
  },

  // Puts the expected steps next to the measured holds, so that a skipped or extra step does not shift the rest.
  // Before the first and after the last expected step, a hold only counts as extra if the programme has that temperature:
  // the rest is waiting and cooling.
  // holes: the moments of gaps in the log; steps that are not seen are looked for there first.
  // Otherwise the last cycles count as the missing ones.
  align(want, got, holes = []) {
    const W = want.length, G = got.length, w = G + 1, cost = new Float64Array((W + 1) * w), from = new Uint8Array((W + 1) * w);
    const price = (e, h) => {
      const d = h.end - h.start, time = e.time === Infinity || !(e.time > 0) || !(d > 0) ? 0 : Math.max(0, Math.min(0.4, 0.12 * Math.abs(Math.log(d / e.time)) - 0.05));
      return Math.max(0, Math.abs(h.target - e.temp) - 0.5) / 8 + time;
    };
    const gone = Array.from({ length: w }, (_, j) => (holes.some((x) => (j === 0 || x >= got[j - 1].start) && j < G && x < got[j].end) ? 0.9 : 1));
    const known = got.map((h) => want.some((e) => Math.abs(e.temp - h.target) < 5));
    for (let i = 1; i <= W; i++) { cost[i * w] = i * gone[0]; from[i * w] = 1; }
    for (let j = 1; j <= G; j++) { cost[j] = cost[j - 1] + (known[j - 1] ? 1 : 0); from[j] = 2; }
    for (let i = 1; i <= W; i++) for (let j = 1; j <= G; j++) {
      const k = i * w + j, both = cost[k - w - 1] + price(want[i - 1], got[j - 1]), skip = cost[k - w] + gone[j], extra = cost[k - 1] + (i === W && !known[j - 1] ? 0 : 1);
      if (skip <= both + 1e-9 && skip <= extra) { cost[k] = skip; from[k] = 1; } else if (both <= extra) { cost[k] = both; from[k] = 0; } else { cost[k] = extra; from[k] = 2; }
    }
    const rows = [];
    let i = W, j = G;
    while (i > 0 || j > 0) {
      const f = from[i * w + j];
      if (f === 0) rows.push({ want: want[--i], got: got[--j] }); else if (f === 1) rows.push({ want: want[--i], got: null });
      else { j--; if (known[j] || (i > 0 && i < W)) rows.push({ want: null, got: got[j] }); }
    }
    return rows.reverse();
  },

  // run: { kind, t, temps (a list of zones or sensors per reading), lid, lidTarget, holds, completed, ended, events }
  // limits: { temp, time, lid }; gives rows (one per step), issues and a verdict: ok, check or none
  compare(run, stages, limits) {
    const { t, temps } = run, y = temps.map(Calc.mean), exact = !!run.holds, every = Calc.interval(t);
    const steps = Program.expand(stages), want = exact ? steps.map((s) => ({ ...s, parts: [s] })) : Calc.merge(steps);
    const got = exact ? run.holds : Calc.findHolds(t, y), wide = Calc.wide(every), issues = [];
    const holes = t.flatMap((x, i) => (i && x - t[i - 1] > wide ? [t[i - 1]] : [])), rows = Calc.align(want, got, holes);
    const shortest = Math.min(...want.filter((s) => s.time > 0).map((s) => s.time)), coarse = !exact && every > shortest / 5;
    if (!steps.length) return { rows: [], issues: [], verdict: 'none', stages: [] };
    let before = null;
    for (const r of rows) {
      const { want: e, got: h } = r;
      r.bad = [];
      if (h) {
        r.start = h.start; r.end = h.end; r.time = h.end - h.start;
        const aim = e?.temp ?? h.target, base = h.targets ? Calc.mean(h.targets) : 0, short = r.time <= Calc.SETTLE + every;
        const at = (z, x) => x - (h.targets ? h.targets[z] - base : 0) - aim; // a gradient is meant to differ per zone
        const worst = (i) => temps[i].reduce((m, x, z) => (Number.isFinite(x) && Math.abs(at(z, x)) > Math.abs(m) ? at(z, x) : m), 0);
        let a = Calc.lower(t, short ? h.start - 1e-6 : h.start + Calc.SETTLE), b = Calc.lower(t, h.end - (exact ? 0.05 : Math.min(1.5, r.time / 4)));
        if (b <= a) { a = Calc.lower(t, (h.start + h.end) / 2); if (a >= t.length || (a > 0 && (h.start + h.end) / 2 - t[a - 1] < t[a] - (h.start + h.end) / 2)) a--; b = a + 1; }
        const off = Array.from({ length: b - a }, (_, k) => worst(a + k));
        r.temp = Calc.mean(y.slice(a, b));
        // a short hold has no time to settle: it only has to come within the band
        r.off = short ? off.reduce((m, x) => (Math.abs(x) < Math.abs(m) ? x : m)) : off.reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m));
        r.short = short;
        r.hole = holes.some((x) => x > h.start - wide && x < h.end + 0.001); // part of this hold was not logged
        const vague = !exact && e && every > e.time / 5;
        if (e && !vague) {
          if (Math.abs(r.off) > (short ? Math.max(Calc.BAND, limits.temp) : limits.temp) + 1e-6) r.bad.push('temp');
          if (e.time !== Infinity && !r.hole) { r.late = r.time - e.time; if (r.late < -limits.time) r.bad.push('short'); else if (r.late > limits.time) r.bad.push('long'); }
        }
        if (before && Math.abs(aim - before.aim) >= 5) r.ramp = Calc.ramp(t, y, before.end, h.start, before.temp, r.temp);
        before = { end: h.end, aim, temp: r.temp };
      } else r.bad.push('missing');
    }
    const last = rows.findLast((r) => r.got), first = rows.find((r) => r.got);
    if (last && run.open && last.bad.includes('short')) last.bad = ['cut']; // the log stops halfway

    // Whole cycles that are missing are one finding; steps that are missing apart from that are counted per step.
    const done = stages.map((s, i) => ({ stage: i + 1, repeat: s.repeat, done: Math.min(...s.steps.map((_, k) => rows.filter((r) => r.got && r.want?.parts.some((p) => p.stage === i + 1 && p.step === k + 1)).length)) }));
    for (const d of done) if (d.repeat > 1 && d.done < d.repeat) issues.push({ kind: 'cycles', level: 'bad', ...d, of: d.repeat, at: rows.find((r) => !r.got && r.want.stage === d.stage) && (rows[rows.findIndex((r) => !r.got && r.want.stage === d.stage) - 1]?.end ?? null) });

    // one line per kind of problem and step, not one per cycle
    const groups = new Map();
    for (const r of rows) for (const kind of r.want ? r.bad : ['extra']) {
      const key = kind === 'extra' ? 'extra' : `${kind}/${r.want.stage}/${r.want.step}`;
      if (!groups.has(key)) groups.set(key, { kind, level: 'bad', stage: r.want?.stage, step: r.want?.step, rows: [] });
      groups.get(key).rows.push(r);
    }
    for (const g of groups.values()) {
      if (g.kind === 'missing' && stages[g.stage - 1].repeat > 1) {
        const d = done[g.stage - 1], extra = g.rows.length - (d.repeat - d.done);
        if (extra <= 0) continue;
        g.count = extra;
      }
      const size = (r) => Math.abs(g.kind === 'temp' ? r.off : r.late ?? 0);
      g.worst = g.rows.reduce((m, r) => (size(r) > size(m) ? r : m));
      g.of = rows.filter((r) => r.want?.stage === g.stage && r.want?.step === g.step).length;
      g.at = g.worst.start ?? null;
      issues.push(g);
    }
    if (run.kind === 'instrument' && !run.completed) issues.push({ kind: 'stopped', level: 'bad', at: t[t.length - 1] });
    for (const e of run.events ?? []) issues.push({ kind: 'event', level: 'note', at: e.at, text: e.text });

    if (first && last) {
      const a = Calc.lower(t, first.start), b = Calc.lower(t, last.end), gaps = [];
      for (let i = a + 1; i < Math.min(b + 1, t.length); i++) if (t[i] - t[i - 1] > wide) gaps.push(i);
      if (gaps.length) { const i = gaps.reduce((m, k) => (t[k] - t[k - 1] > t[m] - t[m - 1] ? k : m)); issues.push({ kind: 'gap', level: 'bad', at: t[i - 1], count: gaps.length, size: t[i] - t[i - 1] }); }
      if (run.lid && run.lidTarget) {
        let low = -1, seen = 0;
        for (let i = a; i < b; i++) if (run.lid[i] !== null && Math.abs(run.lid[i] - run.lidTarget) > limits.lid) { seen++; if (low < 0 || Math.abs(run.lid[i] - run.lidTarget) > Math.abs(run.lid[low] - run.lidTarget)) low = i; }
        if (low >= 0) issues.push({ kind: 'lid', level: 'bad', at: t[low], temp: run.lid[low], seconds: seen * every });
      }
    }
    // the same ramp in other cycles is the comparison: a block that gets slower shows up here
    if (!coarse) for (const [i, s] of stages.entries()) for (let k = 1; k <= s.steps.length; k++) {
      const list = rows.filter((r) => r.want?.stage === i + 1 && r.want.step === k && r.ramp && r.want.cycle > 1), usual = Calc.median(list.map((r) => Math.abs(r.ramp)));
      const slow = list.filter((r) => Math.abs(r.ramp) < 0.75 * usual);
      if (list.length >= 5 && slow.length) { const worst = slow.reduce((m, r) => (Math.abs(r.ramp) < Math.abs(m.ramp) ? r : m)); issues.push({ kind: 'slow', level: 'note', stage: i + 1, step: k, rows: slow, worst, usual, at: worst.start, of: list.length }); }
    }
    if (coarse) issues.unshift({ kind: 'coarse', level: 'limit', every, shortest, at: null });
    const merged = !exact && want.some((s) => s.parts.length > 1);
    const matched = rows.filter((r) => r.want && r.got).length;
    if (matched < want.length / 4) issues.unshift({ kind: 'other', level: 'bad', at: null });
    const verdict = issues.some((i) => i.level === 'limit') ? 'none' : issues.some((i) => i.level === 'bad') ? 'check' : 'ok';
    return { rows, issues, verdict, stages: done, merged, matched, wanted: want.length, every, from: first?.start ?? 0, to: last?.end ?? t[t.length - 1], y };
  },
  // °C per second over the middle 80% of a ramp
  ramp(t, y, from, to, a, b) {
    const cross = (level) => {
      for (let i = Math.max(1, Calc.lower(t, from)); i < t.length && t[i - 1] <= to + 2; i++) if ((y[i - 1] - level) * (y[i] - level) <= 0 && y[i] !== y[i - 1]) return t[i - 1] + (t[i] - t[i - 1]) * (level - y[i - 1]) / (y[i] - y[i - 1]);
      return null;
    };
    const p = cross(a + 0.1 * (b - a)), q = cross(a + 0.9 * (b - a));
    return p !== null && q !== null && q > p ? 0.8 * (b - a) / (q - p) : null;
  },
};
Object.assign(globalThis, { Program, Calc });

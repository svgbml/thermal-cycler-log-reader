'use strict';
// An invented log of a run that did not follow its programme, for the example button and the tests.
const Example = {
  name: 'pcr-log-24.csv',
  program: '95 3:00\n30x 95 0:15, 58 0:20, 72 0:30\n72 5:00\n4 ∞',
  lid: 105,
  // faults: { warm: {cycle: °C}, slow: [cycles], short: {cycle: s}, lid: [from, to] in cycles, skip: [cycles], stop: cycle, gap: cycle }
  make(faults = {}, every = 1) {
    let seed = 7, T = 24.5, at = 0, lid = 104.8, next = 0;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647, out = [];
    const tick = (aim, rate, cold) => {
      at += 0.1;
      const d = aim - T;
      T += Math.abs(d) > 1 ? Math.sign(d) * rate * 0.1 : d * 0.07; // the last degree goes slower
      lid += ((cold ? 96.5 : 105) - lid) * 0.004;
      if (at >= next) { next += every; out.push([at, T + (random() - 0.5) * 0.12, lid + (random() - 0.5) * 0.3]); }
    };
    const hold = (aim, time, rate = 3, cold = false) => {
      while (Math.abs(aim - T) > 1) tick(aim, rate, cold);
      for (const end = at + time; at < end;) tick(aim, rate, cold);
    };
    const done = () => out;
    hold(95, 180);
    for (let c = 1; c <= 30; c++) {
      if (faults.skip?.includes(c)) continue;
      const cold = faults.lid && c >= faults.lid[0] && c <= faults.lid[1], rate = faults.slow?.includes(c) ? 1.1 : 3;
      hold(95, 15, 3, cold);
      hold(58 + (faults.warm?.[c] ?? 0), 20 - (faults.short?.[c] ?? 0), rate, cold);
      hold(72, 30, 3, cold);
      if (faults.gap === c) next = at + 240;
      if (faults.stop === c) return done();
    }
    hold(72, 300);
    hold(4, 120);
    return done();
  },
  csv(rows) {
    const p = (n) => String(Math.floor(n)).padStart(2, '0');
    return ['PCR log;;', 'Time;Sample temperature (°C);Lid temperature (°C)', ...rows.map(([t, a, b]) => `${p(t / 3600)}:${p((t / 60) % 60)}:${p(t % 60)};${a.toFixed(1)};${b.toFixed(1)}`)].join('\r\n') + '\r\n';
  },
  get text() { return Example.csv(Example.make({ warm: { 18: 2.6, 19: 3.1, 20: 1.4 }, short: { 24: 9 }, slow: [11], lid: [17, 21] })); },
};
globalThis.Example = Example;

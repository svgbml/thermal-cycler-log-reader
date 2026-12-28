'use strict';
// Draws the run as a strip of recorder paper: the programme as a band, the measured temperature as the pen.
const Chart = {
  tag(name, attrs, ...kids) { const e = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; },
  // round steps for a time axis, in seconds
  gap(span, room) { return [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].find((s) => span / s <= room) ?? 28800; },
  // Many readings per pixel: keep the lowest and highest of each, so that no peak disappears.
  line(t, v, from, to, x, y, wide) {
    const a = Math.max(0, Calc.lower(t, from) - 1), b = Math.min(t.length - 1, Calc.lower(t, to) + 1);
    let d = '', pen = false, k = a;
    const put = (i) => { d += `${pen ? 'L' : 'M'}${x(t[i]).toFixed(1)} ${y(v(i)).toFixed(1)}`; pen = true; };
    while (k <= b) {
      const px = Math.floor(x(t[k]) * 2);
      let lo = -1, hi = -1;
      const first = k;
      for (; k <= b && Math.floor(x(t[k]) * 2) === px && (k === first || t[k] - t[k - 1] <= wide); k++) {
        const n = v(k);
        if (!Number.isFinite(n)) continue;
        if (lo < 0 || n < v(lo)) lo = k;
        if (hi < 0 || n > v(hi)) hi = k;
      }
      if (lo >= 0) { put(Math.min(lo, hi)); if (lo !== hi) put(Math.max(lo, hi)); }
      if (k <= b && t[k] - t[k - 1] > wide) pen = false; // a gap in the log stays a gap in the line
    }
    return d;
  },
  draw(box, run, cmp, view, limits, number) {
    const W = Math.max(300, box.clientWidth), H = W < 600 ? 300 : 400, L = 40, R = 12, T = 30, B = 46, { tag } = Chart, wide = Calc.wide(Calc.interval(run.t));
    const mean = run.means ??= run.temps.map(Calc.mean), i0 = Calc.lower(run.t, view.from), i1 = Math.min(run.t.length, Calc.lower(run.t, view.to) + 1);
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i < i1; i++) { lo = Math.min(lo, mean[i]); hi = Math.max(hi, mean[i]); }
    for (const r of cmp.rows) if (r.want && r.got && r.end >= view.from && r.start <= view.to) { lo = Math.min(lo, r.want.temp); hi = Math.max(hi, r.want.temp); }
    if (run.lid) for (let i = i0; i < i1; i++) if (run.lid[i] !== null) { hi = Math.max(hi, run.lid[i]); lo = Math.min(lo, run.lid[i]); }
    if (!(hi > lo)) { lo = (Number.isFinite(lo) ? lo : 50) - 5; hi = lo + 10; }
    const pad = Math.max(1, (hi - lo) * 0.05);
    lo -= pad; hi += pad;
    const x = (t) => L + (t - view.from) / (view.to - view.from) * (W - L - R), y = (v) => T + (hi - v) / (hi - lo) * (H - T - B), clip = (v) => Math.min(W - R, Math.max(L, v));
    const svg = tag('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true' });
    svg.append(tag('clipPath', { id: 'inside' }, tag('rect', { x: L, y: T, width: W - L - R, height: H - T - B })), tag('rect', { class: 'sheet', x: 0, y: 0, width: W, height: H }));
    for (let h = 9; h < W; h += 22) for (const at of [9, H - 9]) svg.append(tag('circle', { class: 'hole', cx: h, cy: at, r: 4 })); // the holes that carry the paper
    const step = [0.5, 1, 2, 5, 10, 20].find((s) => (hi - lo) / s <= 9) ?? 50;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) svg.append(tag('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }), tag('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, number(Math.round(v * 10) / 10)));
    const every = Chart.gap(view.to - view.from, Math.max(3, (W - L) / 85));
    for (let v = Math.ceil(view.from / every) * every; v <= view.to; v += every) svg.append(tag('line', { class: 'grid', x1: x(v), x2: x(v), y1: T, y2: H - B }), tag('text', { x: Math.min(x(v), W - R - 16), y: H - B + 17, 'text-anchor': 'middle' }, Program.time(v)));
    for (const r of cmp.rows) {
      if (!r.got || r.end < view.from || r.start > view.to) continue;
      const a = clip(x(r.start)), w = Math.max(1.5, clip(x(r.end)) - a);
      if (r.bad.length || !r.want) svg.append(tag('rect', { class: 'fault', x: a, y: T, width: w, height: H - T - B }), tag('path', { class: 'mark', d: `M${a + w / 2 - 5} ${T - 1}h10l-5 8z` }));
      if (r.want) { const t = Math.max(3, y(r.want.temp - limits.temp) - y(r.want.temp + limits.temp)); svg.append(tag('rect', { class: 'plan', x: a, y: y(r.want.temp) - t / 2, width: w, height: t })); }
    }
    if (run.lid) svg.append(tag('path', { class: 'lid', 'clip-path': 'url(#inside)', d: Chart.line(run.t, (i) => run.lid[i] ?? NaN, view.from, view.to, x, y, wide) }));
    svg.append(tag('path', { class: 'pen', 'clip-path': 'url(#inside)', d: Chart.line(run.t, (i) => mean[i], view.from, view.to, x, y, wide) }));
    const hair = tag('line', { class: 'hair', x1: -9, x2: -9, y1: T, y2: H - B });
    svg.append(hair);
    box.replaceChildren(svg);
    return { hair, x, time: (px) => view.from + (px - L) / (W - L - R) * (view.to - view.from), left: L, right: W - R };
  },
};

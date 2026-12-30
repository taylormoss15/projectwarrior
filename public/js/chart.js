// Dated SVG trend: points plotted at their actual dates, the current target as a
// dashed reference line, and a tick for each prior target at its completion or end date.
import { formatValue, formatWithUnit } from './units.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const dayMs = (d) => Date.parse(d + 'T00:00:00Z');

export function renderChart(container, detail) {
  container.replaceChildren();
  container.className = 'chart';
  const { points, ticks, target, metric, today, rangeDays } = detail;
  if (!points.length && !ticks.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = target !== null
      ? `No results yet in this range. Target ${formatWithUnit(metric.unit, target)} — log a first result below.`
      : 'No results yet. Log a first result below.';
    container.append(p);
    return;
  }
  const W = 640, H = 180, L = 46, R = 12, T = 12, B = 26;
  const days = [...points.map((p) => p.day), ...ticks.map((t) => t.day), today];
  let start = rangeDays ? dayMs(today) - (rangeDays - 1) * 86400000 : Math.min(...days.map(dayMs));
  let end = dayMs(today);
  if (end - start < 86400000) start = end - 86400000;
  const values = [...points.map((p) => p.value), ...points.filter((p) => p.dayBest !== undefined).map((p) => p.dayBest), ...ticks.map((t) => t.value), ...(target !== null ? [target] : [])];
  let lo = Math.min(...values), hi = Math.max(...values);
  if (metric.aggregation !== 'best' || metric.unit === 'reps') lo = Math.min(0, lo);
  if (hi === lo) hi = lo + 1;
  const pad = (hi - lo) * 0.08;
  lo -= metric.aggregation === 'best' && lo > 0 ? pad : 0; hi += pad;
  const x = (d) => L + ((dayMs(d) - start) / (end - start)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);

  const label = points.length
    ? `${metric.name} trend, ${points.length} dated results: ` + points.map((p) => `${p.day} ${formatValue(metric.unit, p.value)}`).join(', ')
    : `${metric.name}: no results in this range`;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, preserveAspectRatio: 'none' });
  const ink = 'var(--muted)';
  // Axes labels: min/max value and first/last date.
  for (const v of [lo + pad * (lo > 0 ? 1 : 0), hi - pad]) {
    const t = svgEl('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: ink });
    t.textContent = formatValue(metric.unit, Math.max(0, Math.round(v)));
    svg.append(t);
  }
  const startDay = new Date(start).toISOString().slice(0, 10);
  for (const [d, anchor] of [[startDay, 'start'], [today, 'end']]) {
    const t = svgEl('text', { x: x(d), y: H - 6, 'text-anchor': anchor, 'font-size': 11, fill: ink });
    t.textContent = d.slice(5);
    svg.append(t);
  }
  svg.append(svgEl('line', { x1: L, x2: W - R, y1: H - B, y2: H - B, stroke: 'var(--rule)' }));
  if (target !== null) {
    svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(target), y2: y(target), stroke: ink, 'stroke-dasharray': '6 5', 'stroke-width': 1.5 }));
    const t = svgEl('text', { x: W - R, y: y(target) - 5, 'text-anchor': 'end', 'font-size': 11, fill: ink });
    t.textContent = 'Target ' + formatValue(metric.unit, target);
    svg.append(t);
  }
  for (const tick of ticks) {
    const color = tick.reached ? 'var(--good)' : 'var(--muted)';
    svg.append(svgEl('line', { x1: x(tick.day), x2: x(tick.day), y1: H - B, y2: H - B + 8, stroke: color, 'stroke-width': 3 }));
    const c = svgEl('circle', { cx: x(tick.day), cy: y(tick.value), r: 5, fill: tick.reached ? color : 'var(--panel)', stroke: color, 'stroke-width': 2 });
    const title = svgEl('title');
    title.textContent = `Target ${formatValue(metric.unit, tick.value)} · ${tick.reached ? 'reached' : 'not reached'} · ${tick.day}`;
    c.append(title);
    svg.append(c);
  }
  const bestStyle = points.length && points[0].dayBest !== undefined;
  if (points.length) {
    const stroke = 'var(--progress)';
    if (bestStyle) {
      // Best so far as a staircase that only moves toward the goal, carried to today.
      const stepPts = [];
      points.forEach((p, i) => { if (i) stepPts.push(`${x(p.day)},${y(points[i - 1].value)}`); stepPts.push(`${x(p.day)},${y(p.value)}`); });
      stepPts.push(`${x(today)},${y(points.at(-1).value)}`);
      svg.append(svgEl('polyline', { points: stepPts.join(' '), fill: 'none', stroke, 'stroke-width': 3, 'stroke-linejoin': 'round' }));
      for (const p of points) {
        const dot = p.pr
          ? svgEl('circle', { cx: x(p.day), cy: y(p.dayBest), r: 6, fill: 'var(--accent)', stroke: 'var(--ink)', 'stroke-width': 1.5, class: 'pr-dot' })
          : svgEl('circle', { cx: x(p.day), cy: y(p.dayBest), r: 4, fill: 'var(--panel)', stroke: 'var(--muted)', 'stroke-width': 1.5 });
        const title = svgEl('title');
        title.textContent = `${p.day} · ${formatValue(metric.unit, p.dayBest)}${p.pr ? ' · new best' : ''}`;
        dot.append(title);
        svg.append(dot);
      }
    } else {
      if (points.length > 1) {
        svg.append(svgEl('polyline', { points: points.map((p) => `${x(p.day)},${y(p.value)}`).join(' '), fill: 'none', stroke, 'stroke-width': 3, 'stroke-linejoin': 'round' }));
      }
      for (const p of points) svg.append(svgEl('circle', { cx: x(p.day), cy: y(p.value), r: 4, fill: stroke }));
    }
  }
  container.append(svg);
  const legend = document.createElement('div');
  legend.className = 'chart-legend';
  legend.innerHTML = bestStyle
    ? '<span>━ Best so far</span><span>● New best</span><span>○ Training day</span><span>┄ Target</span>'
    : '<span>● Results</span><span>┄ Current target</span><span>| Prior target tick</span>';
  container.append(legend);
}

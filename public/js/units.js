// Shared by the Worker and the browser. Stored values are integers:
// reps -> reps, seconds -> whole seconds, hundredths_mile -> 1/100 mile, checkin -> days,
// pounds -> tenths of a pound (so 247.5 lb is stored as 2475).

export const UNIT_LABEL = { reps: 'reps', seconds: 'm:ss', hundredths_mile: 'mi', checkin: 'days', pounds: 'lb' };
export const UNITS = Object.keys(UNIT_LABEL);

export function formatValue(unit, value) {
  if (value === null || value === undefined) return '—';
  if (unit === 'seconds') return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
  if (unit === 'hundredths_mile') {
    const whole = Math.floor(value / 100), frac = value % 100;
    return frac === 0 ? String(whole) : whole + '.' + String(frac).padStart(2, '0').replace(/0$/, '');
  }
  if (unit === 'pounds') {
    const whole = Math.floor(value / 10), frac = value % 10;
    return frac === 0 ? String(whole) : `${whole}.${frac}`;
  }
  return String(value);
}

export function formatWithUnit(unit, value) {
  const text = formatValue(unit, value);
  if (unit === 'seconds') return text;
  if (unit === 'checkin') return text + (value === 1 ? ' day' : ' days');
  return text + ' ' + UNIT_LABEL[unit];
}

// Returns {ok:true, value} or {ok:false, error}. allowZero for setup baselines.
export function parseValue(unit, raw, { allowZero = false } = {}) {
  const text = String(raw ?? '').trim();
  let value = null;
  if (unit === 'seconds') {
    // m:ss, or digits only like a microwave: 45 = 0:45, 130 = 1:30, 822 = 8:22.
    const digits = /^\d{1,5}$/.test(text) ? text.padStart(3, '0') : null;
    const m = digits ? [null, digits.slice(0, -2), digits.slice(-2)] : /^(\d{1,3}):([0-5]\d)$/.exec(text);
    if (!m || Number(m[2]) > 59) return { ok: false, error: 'Enter minutes and seconds, such as 8:22 or 822 (seconds 00–59).' };
    value = Number(m[1]) * 60 + Number(m[2]);
  } else if (unit === 'hundredths_mile') {
    const m = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(text);
    if (!m) return { ok: false, error: 'Enter a distance in miles, up to two decimals, such as 2.5.' };
    value = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  } else if (unit === 'pounds') {
    const m = /^(\d{1,4})(?:\.(\d))?$/.exec(text);
    if (!m) return { ok: false, error: 'Enter a weight in pounds, such as 245 or 247.5.' };
    value = Number(m[1]) * 10 + Number(m[2] || 0);
  } else if (unit === 'reps' || unit === 'checkin') {
    if (!/^\d{1,5}$/.test(text)) return { ok: false, error: 'Enter a whole number.' };
    value = Number(text);
  } else {
    return { ok: false, error: 'Unknown unit.' };
  }
  if (value === 0 && !allowZero) return { ok: false, error: 'Enter a result greater than zero.' };
  return { ok: true, value };
}

export const isBetter = (direction, a, b) => (direction === 'lower' ? a < b : a > b);
export const reaches = (direction, value, target) =>
  value !== null && value !== undefined && (direction === 'lower' ? value <= target : value >= target);

export function percentOf(direction, current, target) {
  if (!current || !target) return 0;
  const p = direction === 'lower' ? (100 * target) / current : (100 * current) / target;
  return Math.max(0, Math.min(100, p));
}

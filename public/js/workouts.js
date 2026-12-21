// Text for saved-workout exercises and performed sets (reps or holds, optional weight).
import { formatValue } from './units.js';

const hasLoad = (x) => x.load !== null && x.load !== undefined && x.load !== '';
const amount = (x) => (x.hold ? formatValue('seconds', x.hold) : String(x.reps));
export const exSummary = (x) => `${x.exercise} ${x.sets}×${amount(x)}${hasLoad(x) ? ` @ ${x.load} ${x.unit}` : ''}`;
export const setText = (s) => `${s.exercise} ${amount(s)}${hasLoad(s) ? ` @ ${s.load} ${s.unit}` : ''}`;

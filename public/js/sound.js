// Beeps (Web Audio) and spoken callouts (speech synthesis) for timers.
// Browsers only allow sound after a tap, which every timer starts from.
const KEY = 'wk-sound';
let ctx = null;

export const soundOn = () => localStorage.getItem(KEY) !== 'off';
export function setSound(on) { localStorage.setItem(KEY, on ? 'on' : 'off'); }

export function beep(freq = 880, ms = 160, volume = 0.25) {
  if (!soundOn()) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000 + 0.02);
  } catch { /* no audio on this device */ }
}

export function say(text) {
  if (!soundOn() || !('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1;
    u.volume = 1;
    window.speechSynthesis.speak(u);
  } catch { /* no speech on this device */ }
}

// Three quick high beeps: time is up.
export function alarm() {
  beep(1046, 220); setTimeout(() => beep(1046, 220), 300); setTimeout(() => beep(1318, 420), 600);
}

export const minutesText = (m) => (m === 1 ? '1 minute' : `${m} minutes`);

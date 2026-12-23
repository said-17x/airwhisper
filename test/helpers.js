import { toSound } from '../docs/sound.js';

/** Small repeatable random numbers, so that a failing test fails again. */
export function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const noise = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

/** What a microphone in a noisy, echoing room would record. Echoes are [milliseconds, strength]. */
export function room(bytes, { rate = 48000, snr = 20, echoes = [], stretch = 1, gain = 1, clip = 0, seed = 1, before = 0.4 } = {}) {
  const random = dice(seed);
  let s = toSound(bytes, rate);
  if (stretch !== 1) s = Float32Array.from({ length: Math.floor(s.length / stretch) - 1 }, (_, i) => { const x = i * stretch, k = Math.floor(x); return s[k] + (s[k + 1] - s[k]) * (x - k); });
  const dry = s;
  s = Float32Array.from(dry);
  for (const [ms, strength] of echoes) for (let k = Math.round((ms * rate) / 1000), i = k; i < s.length; i++) s[i] += dry[i - k] * strength;
  const level = Math.sqrt(s.reduce((a, v) => a + v * v, 0) / s.length) / 10 ** (snr / 20), lead = Math.round(before * rate);
  const out = new Float32Array(lead + s.length + rate);
  out.set(s, lead);
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] + noise(random) * level) * gain;
    if (clip) out[i] = Math.max(-clip, Math.min(clip, out[i]));
  }
  return out;
}

export function wav(samples, rate) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

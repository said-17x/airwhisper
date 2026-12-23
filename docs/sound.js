// Turns bytes into sound and back.
//
// A message starts with a rising whistle, which the listener searches for to know exactly when it begins.
// After it come short chords. Each chord has four notes, and each note is one of 16, so a chord carries two bytes.
import { protect, repair } from './repair.js';

const WHISTLE = 0.16, PAUSE = 0.03, CHORD = 0.064, SETTLE = 0.0213; // seconds
const LOW = 1500, STEP = 46.875, NOTES = 16, VOICES = 4;             // hertz
const HEAD = 2, HEAD_SPARE = 8;
export const MAX_BYTES = 168;
const RINGING = 0.4;
const MARK = 0xa7; // marks our messages, version 1

const spareFor = (length) => Math.max(16, 2 * Math.ceil(length / 4));
const frequency = (voice, note) => LOW + (voice * NOTES + note) * STEP;

function whistle(rate) {
  const n = Math.round(WHISTLE * rate), out = new Float32Array(n), from = 1400, to = 4600;
  for (let i = 0; i < n; i++) {
    const t = i / rate, edge = Math.min(1, i / (0.008 * rate), (n - i) / (0.008 * rate));
    out[i] = Math.sin(2 * Math.PI * (from * t + ((to - from) * t * t) / (2 * WHISTLE))) * edge;
  }
  return out;
}

/** Mixes the byte order, so that one loud bang damages bytes spread over the message. */
const order = (length) => { const step = [7, 11, 13, 5, 3, 1].find((s) => length % s) ?? 1; return Array.from({ length }, (_, i) => (i * step) % length); };

/** Sound for up to MAX_BYTES bytes, as samples between -1 and 1. */
export function toSound(bytes, rate) {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new RangeError('Message size');
  const body = protect(bytes, spareFor(bytes.length)), mixed = order(body.length).map((i) => body[i]);
  const all = [...protect([MARK, bytes.length], HEAD_SPARE), ...mixed];
  if (all.length % 2) all.push(0);
  const intro = whistle(rate), begin = intro.length + Math.round(PAUSE * rate), chord = CHORD * rate;
  const out = new Float32Array(Math.ceil(begin + (all.length / 2) * chord + 0.05 * rate));
  out.set(intro.map((v) => v * 0.8));
  for (let c = 0; c < all.length / 2; c++) {
    const notes = [all[2 * c] >> 4, all[2 * c] & 15, all[2 * c + 1] >> 4, all[2 * c + 1] & 15];
    const from = Math.round(begin + c * chord), n = Math.round(begin + (c + 1) * chord) - from;
    for (let v = 0; v < VOICES; v++) {
      const w = (2 * Math.PI * frequency(v, notes[v])) / rate, phase = (v * v * Math.PI) / VOICES;
      for (let i = 0; i < n; i++) out[from + i] += 0.24 * Math.sin(w * i + phase) * Math.min(1, i / (0.004 * rate), (n - i) / (0.004 * rate));
    }
  }
  return out;
}
export const secondsFor = (length) => WHISTLE + PAUSE + Math.ceil((HEAD + HEAD_SPARE + length + spareFor(length)) / 2) * CHORD;

/* ---------- listening ---------- */

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size *= 2) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size, half = size / 2;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(angle * k), wi = Math.sin(angle * k);
      for (let i = k; i < n; i += size) {
        const j = i + half, xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
}

/** Feed it microphone samples with push(). It calls onStart when a message begins, then onBytes or onLost. */
export class Listener {
  constructor(rate, { onBytes, onStart, onLost }) {
    Object.assign(this, { rate, onBytes, onStart, onLost });
    const shape = whistle(rate);
    this.length = shape.length;
    this.size = 2 ** Math.ceil(Math.log2(shape.length * 2.5));
    this.hop = this.size - shape.length;
    this.shapeRe = new Float64Array(this.size);
    this.shapeIm = new Float64Array(this.size);
    this.shapeRe.set(shape);
    this.shapeEnergy = shape.reduce((s, v) => s + v * v, 0);
    fft(this.shapeRe, this.shapeIm);
    this.window = Math.round((CHORD - SETTLE) * rate) - Math.round(0.002 * rate);
    this.hann = Float64Array.from({ length: this.window }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / this.window));
    this.heard = new Float32Array(0); // samples not dealt with yet
    this.message = null;              // where a message begins, once one is found
    this.best = null;
  }

  push(samples) {
    const joined = new Float32Array(this.heard.length + samples.length);
    joined.set(this.heard);
    joined.set(samples, this.heard.length);
    this.heard = joined;
    while (this.message ? this.read() : this.search());
  }

  drop(count) {
    this.heard = this.heard.slice(count);
    if (this.message) this.message.start -= count;
  }

  /** Slides the whistle along the sound and looks for the place where it fits best. */
  search() {
    if (this.heard.length < this.size) return false;
    const re = new Float64Array(this.size), im = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) re[i] = this.heard[i];
    fft(re, im);
    for (let i = 0; i < this.size; i++) {
      const a = re[i], b = im[i], c = this.shapeRe[i], d = -this.shapeIm[i];
      re[i] = a * c - b * d;
      im[i] = a * d + b * c;
    }
    fft(re, im, true);
    let energy = 1e-9, top = 0, where = -1;
    for (let i = 0; i < this.length; i++) energy += this.heard[i] ** 2;
    for (let i = 0; i < this.hop; i++) {
      const fit = Math.abs(re[i]) / this.size / Math.sqrt(energy * this.shapeEnergy);
      if (fit > top) { top = fit; where = i; }
      energy = Math.max(1e-9, energy + this.heard[i + this.length] ** 2 - this.heard[i] ** 2);
    }
    if (top < 0.16) { this.drop(this.hop); return true; }
    // A better fit may be just past the end of this piece, so look again with it in the middle.
    if (where > this.hop - this.length / 4 && where > this.length / 4) { this.drop(where - Math.floor(this.length / 4)); return true; }
    this.message = { start: where + this.length + Math.round(PAUSE * this.rate), head: null, whistle: where };
    return true;
  }

  chord(index) {
    const from = Math.round(this.message.start + index * CHORD * this.rate + SETTLE * this.rate), notes = [], ringing = index && this.message.last === index - 1 ? this.message.powers : null, powers = [];
    for (let v = 0; v < VOICES; v++) {
      let best = 0, most = -Infinity;
      for (let k = 0; k < NOTES; k++) {
        const c = 2 * Math.cos((2 * Math.PI * frequency(v, k)) / this.rate);
        let a = 0, b = 0;
        for (let i = 0; i < this.window; i++) { const s = this.heard[from + i] * this.hann[i] + c * a - b; b = a; a = s; }
        const loud = a * a + b * b - c * a * b, power = loud - RINGING * (ringing?.[v * NOTES + k] ?? 0); // in an echoey room the last chord is still audible
        powers.push(loud);
        if (power > most) { most = power; best = k; }
      }
      notes.push(best);
    }
    this.message.powers = powers;
    this.message.last = index;
    return [(notes[0] << 4) | notes[1], (notes[2] << 4) | notes[3]];
  }

  ready = (chords) => this.heard.length >= this.message.start + Math.ceil(chords * CHORD * this.rate);
  bytes = (first, count) => Array.from({ length: Math.ceil(count / 2) }, (_, i) => this.chord(first + i)).flat().slice(0, count);

  read() {
    const m = this.message, headChords = (HEAD + HEAD_SPARE) / 2;
    if (!m.head) {
      if (!this.ready(headChords)) return false;
      m.head = repair(this.bytes(0, HEAD + HEAD_SPARE), HEAD_SPARE);
      if (!m.head || m.head[0] !== MARK || !m.head[1] || m.head[1] > MAX_BYTES) { // only something that sounded like a whistle
        this.message = null;
        this.drop(m.whistle + Math.floor(this.length / 2));
        return true;
      }
      this.onStart?.(secondsFor(m.head[1]));
    }
    const length = m.head[1], total = length + spareFor(length), chords = headChords + Math.ceil(total / 2);
    if (!this.ready(chords)) return false;
    const mixed = this.bytes(headChords, total), body = new Uint8Array(total);
    order(total).forEach((to, i) => { body[to] = mixed[i]; });
    const good = repair(body, total - length);
    const end = m.start + Math.floor(chords * CHORD * this.rate);
    this.message = null;
    this.drop(end);
    if (good) this.onBytes?.(good); else this.onLost?.();
    return true;
  }
}

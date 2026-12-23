// Reed-Solomon error correction: adds spare bytes so that a message survives when some of it is heard wrong.

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);

/** Adds `spare` bytes to the end. It can then fix up to spare / 2 wrong bytes. */
export function protect(data, spare) {
  let g = [1];
  for (let i = 0; i < spare; i++) {
    const next = new Array(g.length + 1).fill(0);
    g.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
    g = next;
  }
  const out = new Uint8Array(data.length + spare);
  out.set(data);
  for (let i = 0; i < data.length; i++) {
    const c = out[i];
    if (c) for (let j = 1; j < g.length; j++) out[i + j] ^= mul(g[j], c);
  }
  out.set(data);
  return out;
}

const at = (poly, x) => poly.reduce((sum, c) => mul(sum, x) ^ c, 0); // highest power first

/** Returns the repaired data without the spare bytes, or null when there are too many mistakes. */
export function repair(received, spare) {
  const word = Uint8Array.from(received), n = word.length;
  const syndromes = Array.from({ length: spare }, (_, i) => at([...word], EXP[i]));
  if (syndromes.every((s) => s === 0)) return word.slice(0, n - spare);
  // Berlekamp-Massey: the shortest rule that explains the mistakes (lowest power first)
  let now = [1], old = [1], size = 0, gap = 1, last = 1;
  for (let i = 0; i < spare; i++) {
    let d = syndromes[i];
    for (let j = 1; j <= size; j++) d ^= mul(now[j] ?? 0, syndromes[i - j]);
    if (!d) { gap++; continue; }
    const next = now.slice(), k = div(d, last);
    old.forEach((c, j) => { next[j + gap] = (next[j + gap] ?? 0) ^ mul(k, c); });
    for (let j = 0; j < next.length; j++) next[j] ??= 0;
    if (2 * size <= i) { old = now; size = i + 1 - size; last = d; gap = 1; } else gap++;
    now = next;
  }
  while (now.length > 1 && !now.at(-1)) now.pop();
  if (now.length - 1 !== size || size > spare / 2) return null;
  const places = [];
  for (let i = 0; i < n; i++) if (at([...now].reverse(), EXP[(255 - i) % 255]) === 0) places.push(i); // power of the wrong byte
  if (places.length !== size) return null;
  // Forney: how wrong each byte is
  const omega = Array.from({ length: spare }, (_, i) => now.slice(0, i + 1).reduce((s, c, j) => s ^ mul(c, syndromes[i - j]), 0));
  for (const p of places) {
    const inverse = EXP[(255 - p) % 255], top = at([...omega].reverse(), inverse);
    let bottom = 0;
    for (let j = 1; j < now.length; j += 2) bottom ^= mul(now[j], EXP[(LOG[inverse] * (j - 1)) % 255]);
    if (!bottom) return null;
    word[n - 1 - p] ^= mul(EXP[p], div(top, bottom));
  }
  return Array.from({ length: spare }, (_, i) => at([...word], EXP[i])).every((s) => s === 0) ? word.slice(0, n - spare) : null;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { protect, repair } from '../docs/repair.js';
import { Listener, toSound, secondsFor, MAX_BYTES } from '../docs/sound.js';
import { pack, unpack, toCode, fromCode, LOCK_BYTES } from '../docs/lock.js';
import { dice, noise, room } from './helpers.js';

const bytes = (n, random) => Uint8Array.from({ length: n }, () => random() * 256);

test('repairs as many wrong bytes as promised, and never invents an answer', () => {
  const random = dice(7);
  for (let t = 0; t < 300; t++) {
    const data = bytes(1 + random() * 160, random), spare = 2 * Math.floor(2 + random() * 30), word = protect(data, spare), at = new Set();
    const wrong = Math.min(word.length, Math.floor(random() * (spare / 2 + 1)));
    while (at.size < wrong) at.add(Math.floor(random() * word.length));
    for (const i of at) word[i] ^= 1 + Math.floor(random() * 255);
    assert.deepEqual(repair(word, spare), data);
  }
  let invented = 0;
  for (let t = 0; t < 200; t++) if (repair(bytes(120, random), 24)) invented++;
  assert.equal(invented, 0);
});

function hear(sound, rate = 48000, piece = 2048) {
  const got = { bytes: [], started: 0, lost: 0 };
  const listener = new Listener(rate, { onBytes: (b) => got.bytes.push(b), onStart: () => got.started++, onLost: () => got.lost++ });
  for (let i = 0; i < sound.length; i += piece) listener.push(sound.subarray(i, i + piece));
  return got;
}
const conditions = {
  'a quiet room': { snr: 40 },
  'noise as loud as the message': { snr: 0 },
  'noise twice as loud': { snr: -6 },
  'an echoing room': { snr: 10, echoes: [[7, 0.5], [19, 0.4], [37, 0.3], [61, 0.2], [90, 0.15]] },
  'a very echoing room': { snr: 10, echoes: [[11, 0.8], [23, 0.7], [47, 0.6], [80, 0.45], [130, 0.3]] },
  'a 44.1 kHz microphone': { rate: 44100, snr: 5 },
  'clocks that disagree': { stretch: 1.0002, snr: 10, size: 160 },
  'a faint signal': { gain: 0.001, snr: 10 },
  'a speaker that distorts': { gain: 4, clip: 1, snr: 10 },
};
for (const [name, how] of Object.entries(conditions)) test(`is heard in ${name}`, () => {
  for (let seed = 1; seed <= 6; seed++) {
    const data = bytes(how.size ?? 50, dice(seed * 31)), got = hear(room(data, { ...how, seed, before: 0.1 + seed / 9 }), how.rate);
    assert.deepEqual(got.bytes, [data]);
  }
});

test('hears two messages in a row, whatever the size of the pieces', () => {
  const a = bytes(20, dice(1)), b = bytes(MAX_BYTES, dice(2)), one = room(a), two = room(b, { seed: 3 }), both = new Float32Array(one.length + two.length);
  both.set(one);
  both.set(two, one.length);
  for (const piece of [128, 5000, both.length]) assert.deepEqual(hear(both, 48000, piece).bytes, [a, b]);
});

test('stays silent when there is only noise, and says so when a message is ruined', () => {
  const random = dice(5), quiet = hear(Float32Array.from({ length: 48000 * 20 }, () => noise(random) * 0.1));
  assert.deepEqual([quiet.started, quiet.bytes.length], [0, 0]);
  const sound = room(bytes(100, dice(9)), { snr: 30 });
  for (let i = 48000 * 2; i < 48000 * 5; i++) sound[i] = noise(random) * 0.5;
  const got = hear(sound);
  assert.deepEqual([got.started, got.bytes.length, got.lost], [1, 0, 1]);
});

test('the sound is never louder than the speaker allows, and lasts as long as promised', () => {
  const data = bytes(80, dice(4)), s = toSound(data, 48000);
  assert.ok(s.every((v) => Math.abs(v) <= 1));
  assert.ok(Math.abs(s.length / 48000 - secondsFor(80)) < 0.1);
  assert.throws(() => toSound(new Uint8Array(MAX_BYTES + 1), 48000), RangeError);
  assert.throws(() => toSound(new Uint8Array(0), 48000), RangeError);
});

test('locks and opens a message, and refuses the wrong password or a changed message', async () => {
  const text = 'Encontro às 18h na ponte 🙂', locked = await pack(text, 'três palavras boas');
  assert.equal(locked.length, new TextEncoder().encode(text).length + LOCK_BYTES);
  assert.deepEqual(await unpack(locked, 'três palavras boas'), { text, locked: true });
  assert.deepEqual(await unpack(locked, 'tre\u0302s palavras boas'), { text, locked: true }); // same letters, typed on another keyboard
  assert.deepEqual(await unpack(locked, 'wrong'), { problem: 'password' });
  assert.deepEqual(await unpack(locked, ''), { problem: 'password' });
  for (const i of [3, 12, locked.length - 1]) { const changed = locked.slice(); changed[i] ^= 1; assert.deepEqual(await unpack(changed, 'três palavras boas'), { problem: 'password' }); }
  assert.notDeepEqual(await pack(text, 'x'), await pack(text, 'x'));
  assert.deepEqual(await unpack(await pack(text, ''), 'anything'), { text, locked: false });
  assert.deepEqual(await unpack(Uint8Array.of(9, 1, 2), 'x'), { problem: 'unknown' });
  assert.deepEqual(await unpack(Uint8Array.of(0, 255), 'x'), { problem: 'unknown' });
});

test('QR text goes both ways and ignores other codes', () => {
  const data = bytes(100, dice(3));
  assert.deepEqual(fromCode(toCode(data)), data);
  assert.equal(fromCode('https://example.com'), null);
  assert.equal(fromCode('AW1:%%%'), null);
});

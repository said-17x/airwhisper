// Turns text into the bytes that get sent, locked with a password if there is one.
//
// Locked: 1, 8 random bytes, then AES-256-GCM. The key and nonce come from the password and the random bytes (PBKDF2-SHA-256).
// Open:   0, then the text.
const ROUNDS = 600000, SALT = 8, TAG = 96;
export const LOCK_BYTES = 1 + SALT + TAG / 8, OPEN_BYTES = 1;

const utf8 = new TextEncoder(), readUtf8 = new TextDecoder('utf-8', { fatal: true });
export const textBytes = (text) => utf8.encode(text).length;

async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey('raw', utf8.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, 352));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, how: { name: 'AES-GCM', iv: bits.slice(32), tagLength: TAG } };
}

export async function pack(text, password) {
  if (!password) return Uint8Array.of(0, ...utf8.encode(text));
  const salt = crypto.getRandomValues(new Uint8Array(SALT)), { key, how } = await keyFrom(password, salt);
  return Uint8Array.of(1, ...salt, ...new Uint8Array(await crypto.subtle.encrypt(how, key, utf8.encode(text))));
}

/** Gives { text, locked }, or { problem: 'password' | 'unknown' }. */
export async function unpack(bytes, password) {
  try {
    if (bytes[0] === 0) return { text: readUtf8.decode(bytes.subarray(1)), locked: false };
    if (bytes[0] !== 1 || bytes.length < LOCK_BYTES) return { problem: 'unknown' };
  } catch {
    return { problem: 'unknown' };
  }
  if (!password) return { problem: 'password' };
  try {
    const { key, how } = await keyFrom(password, bytes.slice(1, 1 + SALT));
    return { text: readUtf8.decode(await crypto.subtle.decrypt(how, key, bytes.slice(1 + SALT))), locked: true };
  } catch {
    return { problem: 'password' };
  }
}

const PREFIX = 'AW1:';
export const toCode = (bytes) => PREFIX + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export function fromCode(code) {
  if (!code.startsWith(PREFIX)) return null;
  try {
    return Uint8Array.from(atob(code.slice(PREFIX.length).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

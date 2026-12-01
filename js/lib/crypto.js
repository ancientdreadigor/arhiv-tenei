// Answer hash and debrief encryption.
// Pure JavaScript on purpose: Web Crypto (crypto.subtle) exists only in secure contexts (https or localhost).
// A phone that opens the game over Wi-Fi at http://192.168.x.x has no crypto.subtle at all, which used to
// break signing the folder. SHA-256 below is the FIPS 180-4 algorithm; the cipher is SHA-256 in counter mode
// with an HMAC-SHA256 tag (encrypt-then-MAC). Spoiler protection, not military security.
const enc = new TextEncoder();
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

/** SHA-256 of bytes (Uint8Array) -> Uint8Array(32). Synchronous. */
export function sha256bytes(msg) {
  const len = msg.length, bitLenHi = Math.floor(len / 0x20000000), bitLenLo = (len << 3) >>> 0;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bitLenHi); dv.setUint32(padded.length - 4, bitLenLo);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
  return out;
}
const cat = (...arrs) => { const n = arrs.reduce((s, a) => s + a.length, 0), o = new Uint8Array(n); let p = 0; for (const a of arrs) { o.set(a, p); p += a.length; } return o; };
export function hmac(key, msg) {
  let k = key.length > 64 ? sha256bytes(key) : key;
  const kp = new Uint8Array(64); kp.set(k);
  const ipad = kp.map(b => b ^ 0x36), opad = kp.map(b => b ^ 0x5c);
  return sha256bytes(cat(opad, sha256bytes(cat(ipad, msg))));
}

export function toHex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
export function fromHex(h) { const a = new Uint8Array(h.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16); return a; }
export function b64(bytes) {
  let s = ''; const a = new Uint8Array(bytes); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return (typeof btoa === 'function') ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
}
export function unb64(str) {
  const s = (typeof atob === 'function') ? atob(str) : Buffer.from(str, 'base64').toString('binary');
  const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a;
}
// async signatures kept so callers do not change
export async function sha256(str) { return sha256bytes(enc.encode(str)); }
export async function sha256hex(str) { return toHex(sha256bytes(enc.encode(str))); }

export const answerHash = (salt, workId, heroId) => sha256hex(`${salt}|${workId}|${heroId}`);
export const workHash = (salt, workId) => sha256hex(`${salt}|w|${workId}`);
export const keyBytesFor = (salt, workId, heroId) => sha256(`${salt}|key|${workId}|${heroId}`);
export const sealMask = (salt) => sha256(`${salt}|seal`);
export const xor = (a, b) => a.map((v, i) => v ^ b[i]);

function keystreamXor(key, nonce, data) {
  const out = new Uint8Array(data.length), ctr = new Uint8Array(4), cdv = new DataView(ctr.buffer);
  for (let i = 0, blk = 0; i < data.length; i += 32, blk++) {
    cdv.setUint32(0, blk);
    const ks = sha256bytes(cat(key, nonce, ctr));
    for (let j = 0; j < 32 && i + j < data.length; j++) out[i + j] = data[i + j] ^ ks[j];
  }
  return out;
}
function randomBytes(n) {
  const a = new Uint8Array(n);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) globalThis.crypto.getRandomValues(a); else for (let i = 0; i < n; i++) a[i] = Math.random() * 256 | 0;
  return a;
}
export async function encryptJSON(obj, raw) {
  const key = new Uint8Array(raw), nonce = randomBytes(16);
  const ct = keystreamXor(key, nonce, enc.encode(JSON.stringify(obj)));
  const tag = hmac(key, cat(nonce, ct)).slice(0, 16);
  return JSON.stringify({ v: 2, alg: 'sha256-ctr+hmac', n: b64(nonce), ct: b64(ct), tag: b64(tag) });
}
export async function decryptJSON(text, raw) {
  const o = JSON.parse(text);
  if (o.v !== 2) throw new Error('unsupported debrief format');
  const key = new Uint8Array(raw), nonce = unb64(o.n), ct = unb64(o.ct);
  const tag = hmac(key, cat(nonce, ct)).slice(0, 16), want = unb64(o.tag);
  let diff = 0; for (let i = 0; i < 16; i++) diff |= tag[i] ^ want[i];
  if (diff) throw new Error('wrong key');
  return JSON.parse(new TextDecoder().decode(keystreamXor(key, nonce, ct)));
}

/** Hashed vocabulary for profile slots: values are stored as salted prefix hashes, not as plain text. */
export async function stemHash(salt, stem) { return (await sha256hex(`${salt}|s|${stem}`)).slice(0, 16); }

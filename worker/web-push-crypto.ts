// v3 Faz 5: Bağımlılıksız Web Push kriptografisi — VAPID ES256 JWT + RFC 8291 (aes128gcm).
// Yalnızca standart Web Crypto API kullanır (Cloudflare Workers + Node 24+).

const enc = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data as BufferSource));
}

async function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Promise<Uint8Array> {
  return hmacSha256(salt, ikm);
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  // RFC 8291'de tüm çıktılar ≤ 32 bayt olduğundan tek HMAC bloğu (counter = 0x01) yeterlidir.
  const block = await hmacSha256(prk, concat(info, new Uint8Array([1])));
  return block.subarray(0, length);
}

export type EncryptPushOptions = {
  payload: string | Uint8Array;
  userPublicKey: string; // base64url 65-byte uncompressed P-256 point (p256dh)
  userAuthSecret: string; // base64url 16-byte auth secret
  /** Yalnızca deterministik RFC 8291 vektör testleri için isteğe bağlı geçersiz kılma. */
  testOverrides?: {
    salt: Uint8Array;
    asPublicRaw: Uint8Array;
    asPrivateKey: CryptoKey;
  };
};

/**
 * RFC 8291 + RFC 8188 `aes128gcm` Web Push yük şifrelemesi.
 * Çıktı: salt(16) || rs(4, 4096) || idlen(1, 65) || asPublic(65) || ciphertext.
 */
export async function encryptPushPayload(options: EncryptPushOptions): Promise<Uint8Array> {
  const plaintext = typeof options.payload === 'string' ? enc.encode(options.payload) : options.payload;
  const uaPublicRaw = fromBase64Url(options.userPublicKey);
  const authSecret = fromBase64Url(options.userAuthSecret);
  if (uaPublicRaw.length !== 65 || uaPublicRaw[0] !== 0x04) {
    throw Error('Geçersiz abone P-256 açık anahtarı.');
  }
  if (authSecret.length !== 16) {
    throw Error('Geçersiz abone auth gizli anahtarı.');
  }

  let asPublicRaw: Uint8Array;
  let asPrivateKey: CryptoKey;
  let salt: Uint8Array;

  if (options.testOverrides) {
    asPublicRaw = options.testOverrides.asPublicRaw;
    asPrivateKey = options.testOverrides.asPrivateKey;
    salt = options.testOverrides.salt;
  } else {
    const ephemeral = (await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    )) as CryptoKeyPair;
    asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
    asPrivateKey = ephemeral.privateKey;
    salt = crypto.getRandomValues(new Uint8Array(16));
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicRaw as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asPrivateKey, 256),
  );

  // RFC 8291 §3.3
  const prkKey = await hkdfExtract(authSecret, ecdhSecret);
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublicRaw, asPublicRaw);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // RFC 8291 §3.4 / RFC 8188
  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    cek as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  // Tek kayıt sonu ayırıcı: 0x02
  const padded = concat(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, tagLength: 128 }, aesKey, padded as BufferSource),
  );

  // aes128gcm başlık: salt(16) + rs(4, big-endian 4096) + idlen(1, 65) + keyid(65)
  const header = new Uint8Array(16 + 4 + 1 + asPublicRaw.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicRaw.length;
  header.set(asPublicRaw, 21);

  return concat(header, ciphertext);
}

/**
 * VAPID ES256 (RFC 8292) Authorization + Crypto-Key başlıklarını üretir.
 * `vapidPublicKey`: 65-byte uncompressed P-256 base64url, `vapidPrivateKey`: 32-byte raw scalar base64url.
 */
export async function createVapidHeaders({
  endpoint,
  subject,
  vapidPublicKey,
  vapidPrivateKey,
  nowSec = Math.floor(Date.now() / 1000),
}: {
  endpoint: string;
  subject: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  nowSec?: number;
}): Promise<{ Authorization: string }> {
  const pubRaw = fromBase64Url(vapidPublicKey);
  if (pubRaw.length !== 65 || pubRaw[0] !== 0x04) {
    throw Error('Geçersiz VAPID açık anahtarı.');
  }
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(pubRaw.subarray(1, 33)),
    y: toBase64Url(pubRaw.subarray(33, 65)),
    d: vapidPrivateKey,
  };
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const aud = new URL(endpoint).origin;
  const headerB64 = toBase64Url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = toBase64Url(
    enc.encode(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })),
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      enc.encode(signingInput) as BufferSource,
    ),
  );
  const jwt = `${signingInput}.${toBase64Url(sig)}`;
  return {
    Authorization: `vapid t=${jwt}, k=${vapidPublicKey}`,
  };
}

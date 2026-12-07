// Yerel VAPID P-256 anahtar çifti üretici (Node 24+ yerleşik Web Crypto, bağımlılıksız).
// Kullanım: node scripts/generate-vapid-keys.mjs
// Çıktıyı .dev.vars dosyasına veya canlıda `wrangler secret put` ile gir; asla git'e ekleme.

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const pair = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
);
const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);

console.log(`VAPID_PUBLIC_KEY=${toBase64Url(pubRaw)}`);
console.log(`VAPID_PRIVATE_KEY=${privJwk.d}`);
console.log('VAPID_SUBJECT=mailto:sen@example.com');

// Worker modüllerinin paylaştığı küçük kriptografi yardımcıları.

/** Metnin SHA-256 özetini küçük harfli hex olarak döner. */
export const digest = async (s: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
    ),
  )
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');

/** `bytes` uzunluğunda kriptografik rastgele değeri hex olarak döner. */
export const randomHex = (bytes = 32) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');

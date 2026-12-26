const iterations = 310000;
const encoder = new TextEncoder();
export interface EncryptedEnvelope {
  format: 'readest-e2ee-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}
function encode(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
const decode = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
export function isEncryptedEnvelope(raw: unknown): raw is EncryptedEnvelope {
  return !!raw && typeof raw === 'object' && 'format' in raw && raw.format === 'readest-e2ee-v1';
}
async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (!passphrase) throw new Error('Unlock sync encryption first');
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function encryptPayload(
  json: string,
  passphrase: string,
  aad: string,
): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    await derive(passphrase, salt),
    encoder.encode(json),
  );
  return {
    format: 'readest-e2ee-v1',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: encode(salt),
    iv: encode(iv),
    ciphertext: encode(new Uint8Array(bytes)),
  };
}
export async function decryptPayload(envelope: EncryptedEnvelope, passphrase: string, aad: string) {
  if (
    !isEncryptedEnvelope(envelope) ||
    envelope.kdf !== 'PBKDF2-SHA256' ||
    envelope.iterations !== iterations
  )
    throw new Error('Unsupported encryption envelope');
  const salt = decode(envelope.salt),
    iv = decode(envelope.iv);
  if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid encryption parameters');
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
      await derive(passphrase, salt),
      decode(envelope.ciphertext),
    ),
  );
}
export async function verifyPassphrase(
  envelope: EncryptedEnvelope,
  passphrase: string,
  aad: string,
) {
  try {
    await decryptPayload(envelope, passphrase, aad);
    return true;
  } catch {
    return false;
  }
}
export async function decodePayload(raw: string, passphrase: string | undefined, path: string) {
  const parsed = JSON.parse(raw);
  if (isEncryptedEnvelope(parsed)) return decryptPayload(parsed, passphrase ?? '', path);
  if (parsed?.format?.startsWith?.('readest-e2ee'))
    throw new Error('Unsupported encryption envelope');
  return raw;
}

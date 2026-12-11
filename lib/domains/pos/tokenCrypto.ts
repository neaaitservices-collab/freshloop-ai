import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const ALGO = 'aes-256-gcm';

function encryptionKey(): Buffer {
  const raw = process.env.POS_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new Error('POS_TOKEN_ENCRYPTION_KEY is not configured.');
  }
  const decoded = Buffer.from(raw, raw.length >= 44 && !raw.includes(' ') ? 'base64' : 'utf8');
  if (decoded.length < 32) {
    return createHash('sha256').update(raw, 'utf8').digest();
  }
  return decoded.subarray(0, 32);
}

/** Encrypt OAuth tokens at rest. */
export function encryptPosSecret(plaintext: string): string {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decryptPosSecret(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(':');
  if (version !== VERSION || !ivB64 || !tagB64 || !dataB64) {
    throw new Error('Stored POS token is invalid.');
  }
  const key = encryptionKey();
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
  return plain.toString('utf8');
}
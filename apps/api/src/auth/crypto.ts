/**
 * Web Crypto primitives for Cloudflare Workers Free (10 ms CPU budget).
 * ZERO Argon2id, scrypt, or PBKDF2 in the Worker — all tokens and recovery codes
 * carry >=128 bits of CSPRNG entropy and are hashed with fast SHA-256.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Constant-time string comparison via SHA-256 digest XOR (prevents length & byte timing leaks).
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(a)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(b)),
  ]);
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) {
    diff |= (ua[i] ?? 0) ^ (ub[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Generates an opaque 256-bit URL-safe session token.
 */
export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * Generates 8 single-use 128-bit recovery codes formatted in readable 4-char groups.
 */
export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = new Uint8Array(16); // 128 bits
    crypto.getRandomValues(bytes);
    const hex = bytesToHex(bytes).toUpperCase();
    // 8 groups of 4 hex chars: XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
    codes.push(hex.match(/.{1,4}/g)?.join('-') ?? hex);
  }
  return codes;
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
}

export interface AesGcmEnvelope {
  keyVersion: number;
  iv: string;
  ct: string;
  tag: string;
}

async function importAesKey(base64Key: string): Promise<CryptoKey> {
  const raw = base64ToBytes(base64Key);
  if (raw.byteLength !== 32) {
    throw new Error('ENCRYPTION_KEY_V1 must be exactly 32 bytes (256 bits) base64-encoded');
  }
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * AES-256-GCM encryption with Additional Authenticated Data (e.g. `oauth_token:<provider>`).
 */
export async function encryptAesGcm(
  plaintext: string,
  base64Key: string,
  aad: string,
  keyVersion = 1
): Promise<AesGcmEnvelope> {
  const key = await importAesKey(base64Key);
  const ivBytes = new Uint8Array(12);
  crypto.getRandomValues(ivBytes);

  const encryptedBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: ivBytes,
      additionalData: textEncoder.encode(aad),
      tagLength: 128,
    },
    key,
    textEncoder.encode(plaintext)
  );

  const combined = new Uint8Array(encryptedBuffer);
  const ctBytes = combined.slice(0, combined.length - 16);
  const tagBytes = combined.slice(combined.length - 16);

  return {
    keyVersion,
    iv: bytesToBase64Url(ivBytes),
    ct: bytesToBase64Url(ctBytes),
    tag: bytesToBase64Url(tagBytes),
  };
}

/**
 * AES-256-GCM decryption verifying the exact AAD.
 */
export async function decryptAesGcm(
  envelope: AesGcmEnvelope,
  base64Key: string,
  aad: string
): Promise<string> {
  const key = await importAesKey(base64Key);
  const ivBytes = base64ToBytes(envelope.iv);
  const ctBytes = base64ToBytes(envelope.ct);
  const tagBytes = base64ToBytes(envelope.tag);

  const combined = new Uint8Array(ctBytes.length + tagBytes.length);
  combined.set(ctBytes, 0);
  combined.set(tagBytes, ctBytes.length);

  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: ivBytes,
      additionalData: textEncoder.encode(aad),
      tagLength: 128,
    },
    key,
    combined
  );

  return textDecoder.decode(plainBuffer);
}

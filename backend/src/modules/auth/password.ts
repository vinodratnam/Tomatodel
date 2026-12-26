import crypto from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
const SALT_BYTES = 16;

/**
 * Hashes a plaintext password using Node's built-in memory-hard scrypt KDF
 * with a cryptographically random 16-byte salt. Stored format: "<saltHex>:<hashHex>".
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derivedKey = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored "<saltHex>:<hashHex>" hash
 * using constant-time comparison to prevent timing attacks.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }

  const [salt, keyHex] = parts;
  if (!salt || !keyHex) {
    return false;
  }

  const storedBuffer = Buffer.from(keyHex, 'hex');
  if (storedBuffer.length !== KEY_LENGTH) {
    return false;
  }

  const derivedBuffer = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return crypto.timingSafeEqual(storedBuffer, derivedBuffer);
}

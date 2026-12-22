// Encryption. One random data key encrypts every secret. That key is itself stored only in
// "wrapped" form: once for the password, once for the recovery code, and optionally for this
// device's keychain or a server secret. Without one of those, the database cannot be read.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

// scrypt takes 128 MB per run on purpose; one at a time, so parallel guesses cannot exhaust memory.
let queue: Promise<unknown> = Promise.resolve();
function derive(secret: string, salt: Buffer): Promise<Buffer> {
  const run = () =>
    new Promise<Buffer>((ok, bad) => scrypt(secret.normalize('NFKC'), salt, 32, SCRYPT, (e, k) => (e ? bad(e) : ok(k))));
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

/** AES-256-GCM. `context` binds the text to its place, so rows cannot be swapped around. */
export function seal(key: Buffer, text: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function open(key: Buffer, sealed: string, context: string): string {
  if (!sealed.startsWith('v1.')) throw new Error('Unknown encryption format');
  const b = Buffer.from(sealed.slice(3), 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

export async function wrap(dataKey: Buffer, secret: string, context: string): Promise<string> {
  const salt = randomBytes(16);
  return salt.toString('base64') + ':' + seal(await derive(secret, salt), dataKey.toString('base64'), context);
}

/** The data key, or undefined when the secret is wrong. */
export async function unwrap(wrapped: string, secret: string, context: string): Promise<Buffer | undefined> {
  const [salt, body] = wrapped.split(':');
  const k = await derive(secret, Buffer.from(salt, 'base64'));
  try {
    return Buffer.from(open(k, body, context), 'base64');
  } catch {
    return undefined;
  }
}

export const newKey = () => randomBytes(32);
export const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

/** Easy to write down: no 0/O or 1/I/L. */
export function recoveryCode(groups = 6): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const pick = () => {
    for (;;) {
      const b = randomBytes(1)[0];
      if (b < abc.length * 8) return abc[b % abc.length];
    }
  };
  return Array.from({ length: groups }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-');

import argon2 from 'argon2';

// OWASP-recommended Argon2id baseline: 19 MiB memory, 2 iterations, 1 lane.
const ARGON_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
});

export const hashPassword = (plain) => argon2.hash(plain, ARGON_OPTIONS);

export async function verifyPassword(hash, plain) {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false; // malformed hash or internal error: never grant access
  }
}

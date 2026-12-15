import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ALGORITHM = 'HS256';

export function signAccessToken({ id, role, tokenVersion }) {
  return jwt.sign({ role, tv: tokenVersion }, env.JWT_SECRET, {
    algorithm: ALGORITHM,
    expiresIn: `${env.ACCESS_TOKEN_TTL_MINUTES}m`,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    subject: String(id),
  });
}

// Pinning the algorithm list blocks "alg: none" and algorithm-confusion attacks.
export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_SECRET, {
    algorithms: [ALGORITHM],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  });
}

import { env } from '../config/env.js';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from '../config/constants.js';

const baseOptions = () => ({
  httpOnly: true,
  secure: env.isProd,
  sameSite: env.COOKIE_SAME_SITE,
  path: '/',
  ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
});

export const setAccessCookie = (res, token) =>
  res.cookie(ACCESS_COOKIE_NAME, token, {
    ...baseOptions(),
    maxAge: env.ACCESS_TOKEN_TTL_MINUTES * 60 * 1000,
  });

// The refresh token is only ever sent to the auth endpoints (path-scoped cookie).
export const setRefreshCookie = (res, token) =>
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...baseOptions(),
    path: REFRESH_COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });

export const clearAccessCookie = (res) => res.clearCookie(ACCESS_COOKIE_NAME, baseOptions());
export const clearRefreshCookie = (res) =>
  res.clearCookie(REFRESH_COOKIE_NAME, { ...baseOptions(), path: REFRESH_COOKIE_PATH });
export const clearAuthCookies = (res) => {
  clearAccessCookie(res);
  clearRefreshCookie(res);
};

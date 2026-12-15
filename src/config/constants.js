export const ROLES = Object.freeze({ CUSTOMER: 'customer', WORKER: 'worker', ADMIN: 'admin' });
export const ROLE_VALUES = Object.freeze(Object.values(ROLES));

export const USER_STATUS = Object.freeze({
  ACTIVE: 'active',
  RESTRICTED: 'restricted',
  SUSPENDED: 'suspended',
  DELETED: 'deleted',
});
export const USER_STATUS_VALUES = Object.freeze(Object.values(USER_STATUS));

export const ACCESS_COOKIE_NAME = 'access_token';
export const REFRESH_COOKIE_NAME = 'refresh_token';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

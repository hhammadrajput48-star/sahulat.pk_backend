import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30000,
    hookTimeout: 30000,
    environment: 'node',
    globalSetup: ['./tests/globalSetup.js'],
    setupFiles: ['./tests/setupEnv.js'],
    include: ['tests/**/*.test.js'],
    env: {
      NODE_ENV: 'test',
      // Tests never read .env and never use real services: everything is pinned here.
      SKIP_DOTENV: 'true',
      STORAGE_DRIVER: 'local',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
      SMTP_HOST: '',
      EMAIL_FROM: '',
      MONGODB_URI: 'mongodb://127.0.0.1:27017',
      REDIS_URL: 'redis://127.0.0.1:6379',
      JWT_SECRET: 'test-jwt-secret-that-is-at-least-32-characters-long',
      COOKIE_SECRET: 'test-cookie-secret-that-is-at-least-32-characters',
      CLIENT_URL: 'http://localhost:3000',
      UPLOAD_DIR: './storage-test',
      FILE_MAX_IMAGE_MB: '1',
      FILE_MAX_DOC_MB: '1',
      UPLOAD_RATE_LIMIT_MAX: '10000',
      EMERGENCY_RETRY_DELAY_SECONDS: '1',
      API_PUBLIC_URL: 'https://api.test.local',
      TWILIO_AUTH_TOKEN: 'test-twilio-auth-token-0123456789abcdef',
      PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-that-is-at-least-32-chars',
      DATA_ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
    },
  },
});

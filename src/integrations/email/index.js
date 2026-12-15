import nodemailer from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { testOutbox } from '../outbox.js';

let transporter;

export async function sendEmail({ to, subject, text }) {
  if (env.isTest) {
    testOutbox.push({ channel: 'email', to, subject, text });
    return;
  }
  // Without SMTP settings (development only) the message, including any code, is printed instead of sent.
  // With SMTP_HOST set, real email is sent in every mode, so you can test the real thing locally.
  if (!env.SMTP_HOST) {
    logger.info({ to, subject, text }, 'DEV email (not sent: SMTP_HOST is not set)');
    return;
  }
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465, // 587 upgrades to TLS automatically (STARTTLS)
    pool: true,
    // A slow mail server must never hang the website.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: (env.SMTP_PASS ?? '').replace(/\s+/g, '') } } : {}),
  });
  await transporter.sendMail({ from: env.EMAIL_FROM || env.SMTP_USER, to, subject, text });
  logger.info({ to, subject }, 'Email sent');
}

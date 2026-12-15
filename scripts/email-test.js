// Usage: npm run email:test -- someone@gmail.com
// Sends one real test email using the SMTP_* values from .env and explains in plain words why it failed.
import nodemailer from 'nodemailer';
import { env } from '../src/config/env.js';

const to = process.argv[2];
if (!to) {
  console.log('Use: npm run email:test -- your-email@gmail.com');
  process.exit(1);
}
if (!env.SMTP_HOST) {
  console.log('SMTP_HOST is empty in .env, so the backend only prints codes in the terminal. Add the SMTP_* lines (see .env.example).');
  process.exit(1);
}

console.log(`SMTP: ${env.SMTP_HOST}:${env.SMTP_PORT}, user: ${env.SMTP_USER ?? '(none)'}, password length: ${(env.SMTP_PASS ?? '').length} (a Gmail App Password has 16 letters)`);

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
  ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: (env.SMTP_PASS ?? '').replace(/\s+/g, '') } } : {}),
});

const hint = (err) => {
  if (err.code === 'EAUTH') return 'Gmail refused the login. Use a 16-letter App Password (needs 2-Step Verification), not your normal password. SMTP_USER must be the full Gmail address.';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED'].includes(err.code)) return 'Cannot reach the mail server. Check internet/firewall/antivirus, or try SMTP_PORT=465.';
  if (err.code === 'EENVELOPE') return 'The "from" or "to" address is not valid. Check EMAIL_FROM and the address you typed.';
  return 'See the error above.';
};

try {
  await transporter.verify();
  console.log('Login OK. Sending...');
  const info = await transporter.sendMail({
    from: env.EMAIL_FROM || env.SMTP_USER,
    to,
    subject: 'Sahulat test email',
    text: 'If you can read this, email sending works.',
  });
  console.log('SENT. Server answer:', info.response, '- now check Inbox and Spam of', to);
  process.exit(0);
} catch (err) {
  console.log('FAILED:', err.code ?? '', err.message);
  console.log('Meaning:', hint(err));
  process.exit(1);
}

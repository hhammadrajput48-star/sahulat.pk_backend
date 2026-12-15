// Creates the first (super) admin. Admins can never register through the API.
//
// PowerShell:  $env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_NAME="Your Name"; $env:ADMIN_PASSWORD="Str0ng-Password"; npm run admin:create
// bash:        ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD='Str0ng-Password' npm run admin:create
// Afterwards clear the password from your shell (PowerShell: Remove-Item Env:ADMIN_PASSWORD).
import { z } from 'zod';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { User } from '../src/models/index.js';
import { hashPassword } from '../src/utils/password.js';
import { emailSchema, passwordSchema, safeText } from '../src/validators/common.js';

const parsed = z
  .object({
    ADMIN_EMAIL: emailSchema,
    ADMIN_NAME: safeText({ min: 2, max: 100 }),
    ADMIN_PASSWORD: passwordSchema,
  })
  .safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid input:');
  for (const issue of parsed.error.issues)
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

const { ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD } = parsed.data;

try {
  await connectDatabase();
  if (await User.exists({ email: ADMIN_EMAIL })) {
    console.error('An account with this email already exists. Nothing was changed.');
    process.exitCode = 1;
  } else {
    const admin = await User.create({
      fullName: ADMIN_NAME,
      email: ADMIN_EMAIL,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      role: 'admin',
      adminPermissions: ['super'],
      emailVerified: true,
    });
    console.log(`Admin created: ${admin.email} (id ${admin.id})`);
  }
} catch (err) {
  console.error('Failed to create admin:', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

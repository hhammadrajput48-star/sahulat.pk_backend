// Creates the 10 platform service categories (safe to run more than once: existing ones are left untouched).
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { Category } from '../src/models/index.js';

const CATEGORIES = [
  { name: 'Electrician', slug: 'electrician', supportsEmergency: true },
  { name: 'Plumber', slug: 'plumber', supportsEmergency: true },
  { name: 'Labour / Mazdoor', slug: 'labour-mazdoor' },
  { name: 'Solar Installation & Repair', slug: 'solar' },
  { name: 'Cleaning', slug: 'cleaning' },
  { name: 'AC Repair', slug: 'ac-repair', supportsEmergency: true },
  { name: 'Carpenter', slug: 'carpenter' },
  { name: 'Painter', slug: 'painter' },
  { name: 'Deep Cleaning', slug: 'deep-cleaning' },
  { name: 'Decoration', slug: 'decoration' },
];

try {
  await connectDatabase();
  let created = 0;
  for (const [index, category] of CATEGORIES.entries()) {
    const result = await Category.updateOne(
      { slug: category.slug },
      { $setOnInsert: { ...category, sortOrder: (index + 1) * 10, isActive: true } },
      { upsert: true },
    );
    if (result.upsertedCount) created += 1;
  }
  console.log(`Categories: ${created} created, ${CATEGORIES.length - created} already existed.`);
} catch (err) {
  console.error('Seeding failed:', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

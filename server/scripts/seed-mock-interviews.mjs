// One-off: seed mock candidates + interviews for demoing the interview tracker.
// Run: node scripts/seed-mock-interviews.mjs
// All rows are tagged "MOCK" so they are easy to find and delete later.
import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

const rawUrl = process.env.DATABASE_URL;
if (!rawUrl) {
  console.error('DATABASE_URL not set. Run with: node --env-file=.env scripts/seed-mock-interviews.mjs');
  process.exit(1);
}
const adapter = new PrismaMariaDb(rawUrl);
const prisma = new PrismaClient({ adapter });

/** A date at a given hour (IST) offset by `dayOffset` from today. */
function at(dayOffset, hour, minute = 0) {
  const now = new Date();
  // Work in IST (UTC+5:30) so the "day" matches what HR sees.
  const istMs = now.getTime() + 5.5 * 3600_000;
  const ist = new Date(istMs);
  ist.setUTCDate(ist.getUTCDate() + dayOffset);
  ist.setUTCHours(hour, minute, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000);
}

const CANDIDATES = [
  { role: 'Frontend Full Stack Developer', dept: 'DIGITAL', name: 'Aarav Sharma', day: 0, hour: 10, round: 'HR_ROUND', status: 'SCHEDULED', mode: 'ONLINE_PORTAL' },
  { role: 'SEO Specialist', dept: 'DIGITAL', name: 'Isha Patel', day: 0, hour: 11, minute: 30, round: 'HR_ROUND', status: 'ARRIVED', mode: 'WALK_IN' },
  { role: 'Digital Marketing Executive', dept: 'DIGITAL', name: 'Rohan Mehta', day: 0, hour: 15, round: 'HR_ROUND', status: 'SCHEDULED', mode: 'PHONE' },
  { role: 'Sales Executive', dept: 'SALES', name: 'Priya Nair', day: 1, hour: 10, round: 'HR_ROUND', status: 'SCHEDULED', mode: 'PHONE' },
  { role: 'Business Development Executive', dept: 'SALES', name: 'Karthik Reddy', day: 1, hour: 12, round: 'HR_ROUND', status: 'SCHEDULED', mode: 'ONLINE_PORTAL' },
  { role: 'Frontend Full Stack Developer', dept: 'DIGITAL', name: 'Sneha Iyer', day: 2, hour: 14, round: 'HR_ROUND', status: 'SCHEDULED', mode: 'WALK_IN' },
  { role: 'BDE', dept: 'SALES', name: 'Aditya Joshi', day: -1, hour: 11, round: 'HR_ROUND', status: 'NO_SHOW', mode: 'PHONE' },
  { role: 'Digital Marketer', dept: 'DIGITAL', name: 'Megha Verma', day: -1, hour: 16, round: 'MR_ROUND', status: 'DONE', mode: 'WALK_IN' },
];

function slug(name, i) {
  return name.toLowerCase().replace(/[^a-z]+/g, '.') + '.mock' + i;
}

async function main() {
  const createdBy = await prisma.user.findFirst({
    where: { role: { in: ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR'] } },
    select: { id: true },
  });

  let n = 0;
  for (let i = 0; i < CANDIDATES.length; i++) {
    const c = CANDIDATES[i];
    const email = `${slug(c.name, i)}@example.invalid`;
    const phone = `+91 90000 ${String(10000 + i).slice(-5)}`;

    // Status of the candidate in the pipeline: arrived/done ones are in HR round.
    const candStatus = c.status === 'ARRIVED' || c.status === 'DONE' ? 'HR_ROUND' : 'REGISTERED';

    const candidate =
      (await prisma.candidate.findFirst({ where: { email } })) ??
      (await prisma.candidate.create({
        data: {
          fullName: c.name,
          email,
          phone,
          department: c.dept,
          appliedRole: c.role,
          status: candStatus,
          registrationSource: 'HR_PORTAL',
          tags: ['MOCK'],
        },
      }));

    const scheduledAt = at(c.day, c.hour, c.minute ?? 0);
    await prisma.interview.create({
      data: {
        candidateId: candidate.id,
        scheduledAt,
        round: c.round,
        status: c.status,
        mode: c.mode,
        interviewer: 'Ananya Sharma',
        notes: `MOCK — ${c.role} interview`,
        arrivedAt: c.status === 'ARRIVED' || c.status === 'DONE' ? scheduledAt : null,
        createdById: createdBy?.id ?? null,
      },
    });
    n++;
    console.log(`+ ${c.name} — ${c.role} — ${c.status} @ ${scheduledAt.toISOString()}`);
  }

  console.log(`\nSeeded ${n} mock interviews.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

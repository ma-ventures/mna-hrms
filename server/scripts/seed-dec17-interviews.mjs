// One-off: add 10 mock interviews on 2026-12-17 to test day overflow.
// Run: node --env-file=.env scripts/seed-dec17-interviews.mjs
import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

const rawUrl = process.env.DATABASE_URL;
if (!rawUrl) { console.error('DATABASE_URL not set'); process.exit(1); }
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(rawUrl) });

const ROLES = [
  { role: 'Frontend Full Stack Developer', dept: 'DIGITAL' },
  { role: 'Backend Developer', dept: 'DIGITAL' },
  { role: 'SEO Specialist', dept: 'DIGITAL' },
  { role: 'Digital Marketing Executive', dept: 'DIGITAL' },
  { role: 'Performance Marketer', dept: 'DIGITAL' },
  { role: 'Sales Executive', dept: 'SALES' },
  { role: 'Senior Sales Executive', dept: 'SALES' },
  { role: 'Business Development Executive', dept: 'SALES' },
  { role: 'BDE', dept: 'SALES' },
  { role: 'Inside Sales Associate', dept: 'SALES' },
];
const NAMES = ['Vivek Anand', 'Neha Kapoor', 'Arjun Rao', 'Pooja Shah', 'Rahul Dixit', 'Divya Menon', 'Sahil Gupta', 'Tanvi Desai', 'Manish Kumar', 'Ritu Agarwal'];
const MODES = ['WALK_IN', 'ONLINE_PORTAL', 'PHONE'];

// 2026-12-17, IST times from 09:30 to 17:00.
function at(hour, minute) {
  const d = new Date(Date.UTC(2026, 11, 17, hour, minute, 0) - 5.5 * 3600_000);
  return d;
}
const SLOTS = [[9,30],[10,0],[10,30],[11,0],[11,30],[12,0],[14,0],[14,30],[15,30],[17,0]];

async function main() {
  const createdBy = await prisma.user.findFirst({
    where: { role: { in: ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR'] } },
    select: { id: true },
  });
  let n = 0;
  for (let i = 0; i < 10; i++) {
    const r = ROLES[i];
    const email = `${NAMES[i].toLowerCase().replace(/[^a-z]+/g, '.')}.d17@example.invalid`;
    const candidate =
      (await prisma.candidate.findFirst({ where: { email } })) ??
      (await prisma.candidate.create({
        data: {
          fullName: NAMES[i], email, phone: `+91 91000 ${String(20000 + i).slice(-5)}`,
          department: r.dept, appliedRole: r.role, status: 'REGISTERED',
          registrationSource: 'HR_PORTAL', tags: ['MOCK'],
        },
      }));
    const [h, mnt] = SLOTS[i];
    await prisma.interview.create({
      data: {
        candidateId: candidate.id, scheduledAt: at(h, mnt),
        round: 'HR_ROUND', status: 'SCHEDULED', mode: MODES[i % MODES.length],
        interviewer: 'Ananya Sharma', notes: `MOCK — ${r.role} interview`,
        createdById: createdBy?.id ?? null,
      },
    });
    n++;
    console.log(`+ ${NAMES[i]} — ${r.role} @ ${String(h).padStart(2,'0')}:${String(mnt).padStart(2,'0')}`);
  }
  console.log(`\nSeeded ${n} interviews on 2026-12-17.`);
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());

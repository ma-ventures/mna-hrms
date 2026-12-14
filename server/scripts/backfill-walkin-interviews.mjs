// Create a walk-in Interview for QR walk-in candidates registered before the
// auto-interview feature, so they appear in the interview tracker.
// Interview status is derived from the candidate's pipeline stage.
// Run: node --env-file=.env scripts/backfill-walkin-interviews.mjs
import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(process.env.DATABASE_URL) });

const STATUS_MAP = {
  REGISTERED: 'SCHEDULED',
  HR_ROUND: 'ARRIVED',
  MR_ROUND: 'ARRIVED',
  SELECTED: 'DONE',
  REJECTED_HR: 'DONE',
  REJECTED_MR: 'DONE',
};

async function main() {
  const cands = await prisma.candidate.findMany({
    where: { registrationSource: 'QR_WALKIN', interviews: { none: {} } },
    select: { id: true, fullName: true, visitDate: true, createdAt: true, status: true },
  });

  let n = 0;
  for (const c of cands) {
    const ivStatus = STATUS_MAP[c.status] ?? 'SCHEDULED';
    const at = c.visitDate ?? c.createdAt ?? new Date();
    await prisma.interview.create({
      data: {
        candidateId: c.id,
        scheduledAt: at,
        round: 'HR_ROUND',
        status: ivStatus,
        mode: 'WALK_IN',
        notes: 'Walk-in via QR form (backfilled).',
        arrivedAt: ivStatus === 'ARRIVED' || ivStatus === 'DONE' ? at : null,
      },
    });
    n++;
    console.log(`+ ${c.fullName} — ${c.status} -> ${ivStatus} @ ${new Date(at).toISOString().slice(0, 10)}`);
  }
  console.log(`\nBackfilled ${n} walk-in interview(s).`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());

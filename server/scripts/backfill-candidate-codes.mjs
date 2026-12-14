// Assign MAV/CAND/<year>/<seq> codes to candidates that don't have one.
// Run AFTER `prisma db push` adds the candidateCode column:
//   node --env-file=.env scripts/backfill-candidate-codes.mjs
import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(process.env.DATABASE_URL) });

async function main() {
  // Seed per-year counters from any codes that already exist.
  const existing = await prisma.candidate.findMany({
    where: { candidateCode: { not: null } },
    select: { candidateCode: true },
  });
  const maxByYear = new Map();
  for (const { candidateCode } of existing) {
    const mt = /^MAV\/CAND\/(\d{4})\/(\d+)$/.exec(candidateCode ?? '');
    if (!mt) continue;
    const y = Number(mt[1]);
    const n = Number(mt[2]);
    if (n > (maxByYear.get(y) ?? 0)) maxByYear.set(y, n);
  }

  const todo = await prisma.candidate.findMany({
    where: { candidateCode: null },
    orderBy: [{ visitDate: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, visitDate: true, createdAt: true },
  });

  let n = 0;
  for (const c of todo) {
    const year = new Date(c.visitDate ?? c.createdAt ?? Date.now()).getFullYear();
    const next = (maxByYear.get(year) ?? 0) + 1;
    maxByYear.set(year, next);
    const code = `MAV/CAND/${year}/${String(next).padStart(4, '0')}`;
    await prisma.candidate.update({ where: { id: c.id }, data: { candidateCode: code } });
    n++;
  }
  console.log(`Backfilled ${n} candidate code(s).`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());

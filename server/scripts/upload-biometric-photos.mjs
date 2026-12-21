// Uploads biometric device face photos to S3 for HRMS (see src/shared/storage/biometric-photos.service.ts).
//
//   node --env-file=.env scripts/upload-biometric-photos.mjs --dir <folder> [--only MNA0427] [--dry-run]
//
// <folder> holds enroll-<device number>.jpg files, as pulled from the device into
// C:\attendance-sync\photos on the Windows node. Each device number is matched to an employee
// the same way punches are (biometricCodeMap in attendance.service.ts: "427" -> MNA0427).
//
// The bucket is shared and publicly readable, so each photo is stored under a random UUID name
// (<S3_KEY_PREFIX>/biometric/photos/<uuid>.jpg) with the employee ID only in its metadata.
// An unchanged photo (same SHA-256) is skipped; a changed one is uploaded under a new UUID and
// the person's older photos are deleted. Files with guessable names (e.g. MNA0427.jpg) in that
// folder are deleted too. Nothing outside the HRMS biometric photo folder is touched.
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = arg('--dir');
const only = arg('--only')?.trim().toUpperCase();
const dryRun = args.includes('--dry-run');
if (!dir) {
  console.error('Usage: node --env-file=.env scripts/upload-biometric-photos.mjs --dir <folder> [--only MNA0427] [--dry-run]');
  process.exit(1);
}

const env = (k) => process.env[k]?.trim() || '';
const Bucket = env('S3_BUCKET');
if (!Bucket || !env('S3_ACCESS_KEY_ID') || !env('S3_SECRET_ACCESS_KEY')) {
  console.error('S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set.');
  process.exit(1);
}
const s3 = new S3Client({
  region: env('S3_REGION') || 'ap-south-1',
  ...(env('S3_ENDPOINT') ? { endpoint: env('S3_ENDPOINT') } : {}),
  credentials: { accessKeyId: env('S3_ACCESS_KEY_ID'), secretAccessKey: env('S3_SECRET_ACCESS_KEY') },
});
const folder = [env('S3_KEY_PREFIX'), 'biometric/photos']
  .map((p) => p.replace(/^\/+|\/+$/g, ''))
  .filter(Boolean)
  .join('/');
const UUID_FILE = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpe?g|png|webp)$/i;

// Same rules as biometricCodeMap(): exact ID first, then the number (MNA wins), never EMP- by number.
function codeMap(users) {
  const map = new Map();
  const rank = new Map();
  const offer = (key, employeeId, r) => {
    if (!key) return;
    const cur = rank.get(key);
    if (cur === undefined || r < cur) {
      map.set(key, employeeId);
      rank.set(key, r);
    }
  };
  for (const u of users) {
    if (!u.employeeId) continue;
    const id = u.employeeId.trim().toLowerCase();
    offer(id, u.employeeId.trim().toUpperCase(), 0);
    if (/^emp-/.test(id)) continue;
    offer(id.replace(/\D/g, '').replace(/^0+/, ''), u.employeeId.trim().toUpperCase(), /^mna\d+$/.test(id) ? 1 : 2);
  }
  return map;
}

async function existingPhotos() {
  const byOwner = new Map(); // employee ID -> [{ key, sha256 }]
  const guessable = [];
  let token;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: `${folder}/`, ContinuationToken: token }));
    for (const { Key } of page.Contents ?? []) {
      if (!UUID_FILE.test(Key)) {
        if (/\.(jpe?g|png|webp)$/i.test(Key)) guessable.push(Key);
        continue;
      }
      const meta = (await s3.send(new HeadObjectCommand({ Bucket, Key }))).Metadata ?? {};
      const owner = meta['employee-id']?.trim().toUpperCase();
      if (!owner) continue;
      if (!byOwner.has(owner)) byOwner.set(owner, []);
      byOwner.get(owner).push({ key: Key, sha256: meta.sha256 });
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return { byOwner, guessable };
}

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(process.env.DATABASE_URL) });
try {
  const users = await prisma.user.findMany({ where: { isArchived: false }, select: { employeeId: true } });
  const byCode = codeMap(users);
  const files = readdirSync(dir).filter((f) => /^enroll-\d+\.(jpe?g|png|webp)$/i.test(f));
  const { byOwner, guessable } = await existingPhotos();
  const counts = { uploaded: 0, unchanged: 0, unmatched: 0, deleted: 0 };
  const unmatched = [];

  for (const file of files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    const enroll = /^enroll-0*(\d+)\./i.exec(file)[1];
    const employeeId = byCode.get(enroll);
    if (!employeeId) {
      counts.unmatched++;
      unmatched.push(enroll);
      continue;
    }
    if (only && employeeId !== only) continue;

    const body = readFileSync(join(dir, file));
    const sha256 = createHash('sha256').update(body).digest('hex');
    const current = byOwner.get(employeeId) ?? [];
    if (current.length === 1 && current[0].sha256 === sha256) {
      counts.unchanged++;
      continue;
    }
    const ext = file.split('.').pop().toLowerCase().replace('jpeg', 'jpg');
    const Key = `${folder}/${randomUUID()}.${ext}`;
    console.log(`${dryRun ? '[dry run] ' : ''}${employeeId} (device ${enroll}): upload ${Key.slice(folder.length + 1)}`);
    if (!dryRun) {
      await s3.send(
        new PutObjectCommand({
          Bucket,
          Key,
          Body: body,
          ContentType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`,
          CacheControl: 'private, max-age=86400',
          Metadata: { 'employee-id': employeeId, enroll, sha256 },
        }),
      );
      for (const old of current) {
        await s3.send(new DeleteObjectCommand({ Bucket, Key: old.key }));
        counts.deleted++;
      }
    }
    counts.uploaded++;
  }

  for (const Key of guessable) {
    if (only && !Key.toUpperCase().endsWith(`/${only}.JPG`)) continue;
    console.log(`${dryRun ? '[dry run] ' : ''}delete guessable name ${Key.slice(folder.length + 1)}`);
    if (!dryRun) await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    counts.deleted++;
  }

  console.log(
    `Done${dryRun ? ' (dry run, nothing changed)' : ''}: ${counts.uploaded} uploaded, ${counts.unchanged} unchanged, ` +
      `${counts.deleted} deleted, ${counts.unmatched} device numbers not in HRMS${unmatched.length ? ` (${unmatched.join(', ')})` : ''}.`,
  );
} finally {
  await prisma.$disconnect();
}

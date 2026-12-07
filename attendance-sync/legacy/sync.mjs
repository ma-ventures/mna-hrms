import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import sql from 'mssql';
import mysql from 'mysql2/promise';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, '.sync-state.json');
const FORCE_SYNC = process.argv.includes('--force');

const SQL_HOST_RAW = process.env.CPTAMS_SQL_HOST || '127.0.0.1';
const SQL_PORT = Number(process.env.CPTAMS_SQL_PORT || 1433);
const SQL_INSTANCE = process.env.CPTAMS_SQL_INSTANCE || '';
const SQL_DB = process.env.CPTAMS_SQL_DB || 'cptamsDB';
const SQL_USER = process.env.CPTAMS_SQL_USER || 'hrms_sync';
const SQL_PASSWORD = process.env.CPTAMS_SQL_PASSWORD || 'HrmsSync@2026';

const HRMS_API_URL = (process.env.HRMS_API_URL || 'http://localhost:3000').replace(/\/$/, '');
const CPTAMS_API_KEY = process.env.CPTAMS_API_KEY || '';
const LOOKBACK_DAYS = Number(process.env.CPTAMS_LOOKBACK_DAYS || 7);
const POLL_INTERVAL_MS = Number(process.env.CPTAMS_POLL_INTERVAL_MS || 300_000);
const RUN_ONCE = process.argv.includes('--once');
const EMPLOYEES_ONLY = process.argv.includes('--employees-only');

async function getDefaultPasswordHash() {
  if (process.env.CPTAMS_DEFAULT_PASSWORD_HASH) {
    return process.env.CPTAMS_DEFAULT_PASSWORD_HASH;
  }
  const raw = process.env.CPTAMS_DEFAULT_PASSWORD || crypto.randomBytes(16).toString('hex');
  return bcrypt.hash(raw, 10);
}

const DEPT_NAME_ALIASES = {
  ADMIN: 'Admin',
  HRD: 'Human Resources',
  SALES: 'Sales',
  DIGITAL: 'Digital',
  'SUPPORT DEPARTMENT': 'Support Department',
};

async function getMysqlConnection() {
  if (process.env.DB_HOST && process.env.DB_USERNAME && process.env.DB_DATABASENAME) {
    return mysql.createConnection({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASENAME,
      timezone: 'Z',
      ssl: { rejectUnauthorized: false },
    });
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL (or DB_HOST/DB_USERNAME/DB_DATABASENAME) is not set');
  }
  const cleanUrl = process.env.DATABASE_URL.replace(/([?&])ssl-mode=[^&]*&?/i, '$1').replace(/[?&]$/, '');
  return mysql.createConnection({
    uri: cleanUrl,
    timezone: 'Z',
    ssl: { rejectUnauthorized: false },
  });
}

async function syncEmployeesFromCptams(pool) {
  const [empRes, deptRes, desigRes] = await Promise.all([
    pool.request().query(`
      SELECT
        id,
        LTRIM(RTRIM(ISNULL(employeeCode, ''))) AS employeeCode,
        LTRIM(RTRIM(ISNULL(code, ''))) AS code,
        LTRIM(RTRIM(ISNULL(name, ''))) AS name,
        LTRIM(RTRIM(ISNULL(departmentId, ''))) AS departmentCode,
        LTRIM(RTRIM(ISNULL(designationId, ''))) AS designationCode,
        joiningDate,
        LTRIM(RTRIM(ISNULL(mobile, ''))) AS mobile,
        LTRIM(RTRIM(ISNULL(bloodGroup, ''))) AS bloodGroup,
        LTRIM(RTRIM(ISNULL(emailOfficial, ''))) AS emailOfficial,
        LTRIM(RTRIM(ISNULL(emailPersonal, ''))) AS emailPersonal,
        dob,
        LTRIM(RTRIM(ISNULL(residentialAddress, ''))) AS residentialAddress,
        LTRIM(RTRIM(ISNULL(pernamentAddress, ''))) AS permanentAddress,
        gender
      FROM employeeMaster
      WHERE statusCode = '101' OR statusCode IS NULL
      ORDER BY id ASC
    `),
    pool.request().query(`
      SELECT LTRIM(RTRIM(ISNULL(code, ''))) AS code, LTRIM(RTRIM(ISNULL(departmentName, ''))) AS name
      FROM department
    `),
    pool.request().query(`
      SELECT LTRIM(RTRIM(ISNULL(code, ''))) AS code, LTRIM(RTRIM(ISNULL(designationName, ''))) AS name
      FROM designation
    `),
  ]);

  const cptamsDepts = new Map();
  for (const d of deptRes.recordset || []) {
    if (d.code && d.name) {
      const normalized = DEPT_NAME_ALIASES[d.name.toUpperCase()] || d.name;
      cptamsDepts.set(d.code, normalized);
    }
  }

  const cptamsDesigs = new Map();
  for (const d of desigRes.recordset || []) {
    if (d.code && d.name) cptamsDesigs.set(d.code, d.name);
  }

  const conn = await getMysqlConnection();
  try {
    const [roleRows] = await conn.query(`SELECT id FROM roles WHERE name = 'EMPLOYEE' LIMIT 1`);
    const employeeRoleId = roleRows[0]?.id || null;

    const [existingDepts] = await conn.query(`SELECT id, name FROM departments`);
    const deptByName = new Map(existingDepts.map((d) => [d.name.trim().toLowerCase(), d.id]));

    for (const deptName of new Set(cptamsDepts.values())) {
      const key = deptName.trim().toLowerCase();
      if (!deptByName.has(key)) {
        const newDeptId = crypto.randomUUID();
        await conn.query(
          `INSERT INTO departments (id, name, createdAt, updatedAt) VALUES (?, ?, NOW(3), NOW(3))`,
          [newDeptId, deptName],
        );
        deptByName.set(key, newDeptId);
      }
    }

    const [existingUsers] = await conn.query(`SELECT id, employeeId, email FROM users`);
    const userByEmpId = new Map();
    const usedEmails = new Set();
    for (const u of existingUsers) {
      if (u.employeeId) userByEmpId.set(u.employeeId.trim().toLowerCase(), u);
      if (u.email) usedEmails.add(u.email.trim().toLowerCase());
    }

    const defaultPasswordHash = await getDefaultPasswordHash();
    let inserted = 0;
    let updated = 0;
    for (const row of empRes.recordset || []) {
      const empId = (row.employeeCode || row.code || '').trim();
      if (!empId) continue;

      const rawName = (row.name || '').trim();
      const isNamed = Boolean(rawName && rawName.toUpperCase() !== 'NONAME');
      const displayName = isNamed ? rawName : `Employee ${empId}`;
      const employmentStatus = isNamed ? 'ACTIVE' : 'INACTIVE';
      const phone = row.mobile || null;
      const joiningDate = row.joiningDate ? new Date(row.joiningDate) : null;
      const dob = row.dob ? new Date(row.dob) : null;
      const bloodGroup = row.bloodGroup || null;
      const address = row.residentialAddress || row.permanentAddress || null;
      const gender = row.gender === true ? 'MALE' : row.gender === false ? 'FEMALE' : null;

      const deptName = cptamsDepts.get(row.departmentCode);
      const departmentId = deptName ? deptByName.get(deptName.toLowerCase()) || null : null;
      const jobTitle = cptamsDesigs.get(row.designationCode) || null;

      const existing = userByEmpId.get(empId.toLowerCase());
      if (existing) {
        await conn.query(
          `UPDATE users SET name = ?, employmentStatus = ?, phone = COALESCE(?, phone), dateOfJoining = COALESCE(?, dateOfJoining), updatedAt = NOW(3) WHERE id = ?`,
          [displayName, employmentStatus, phone, joiningDate, existing.id],
        );
        await conn.query(
          `UPDATE employees
           SET departmentId = COALESCE(?, departmentId),
               jobTitle = COALESCE(?, jobTitle),
               hireDate = COALESCE(?, hireDate),
               bloodGroup = COALESCE(?, bloodGroup),
               address = COALESCE(?, address),
               gender = COALESCE(?, gender),
               updatedAt = NOW(3)
           WHERE userId = ?`,
          [departmentId, jobTitle, joiningDate, bloodGroup, address, gender, existing.id],
        );
        updated++;
        continue;
      }

      const candidateEmail = (row.emailOfficial || row.emailPersonal || '').trim().toLowerCase();
      let email;
      if (candidateEmail && candidateEmail.includes('@') && !usedEmails.has(candidateEmail)) {
        email = candidateEmail;
      } else if (isNamed) {
        const firstWord =
          displayName.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '') ||
          empId.toLowerCase().replace(/[^a-z0-9]/g, '');
        email = `${firstWord}.markanthony@gmail.com`;
        let suffix = 2;
        while (usedEmails.has(email)) {
          email = `${firstWord}${suffix}.markanthony@gmail.com`;
          suffix++;
        }
      } else {
        email = `${empId.toLowerCase().replace(/[^a-z0-9]/g, '')}@cptams.markanthony.in`;
      }
      usedEmails.add(email);

      const userId = crypto.randomUUID();
      const employeeRecordId = crypto.randomUUID();

      await conn.query(
        `INSERT INTO users
          (id, employeeId, email, passwordHash, name, phone, role, employmentStatus, canImpersonate, isArchived, dateOfJoining, roleId, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, 'EMPLOYEE', ?, 0, 0, ?, ?, NOW(3), NOW(3))`,
        [userId, empId, email, defaultPasswordHash, displayName, phone, employmentStatus, joiningDate, employeeRoleId],
      );

      await conn.query(
        `INSERT INTO employees
          (id, userId, departmentId, jobTitle, employmentType, hireDate, gender, dateOfBirth, bloodGroup, address, assignedAssetIds, kycVerified, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'FULL_TIME', ?, ?, ?, ?, ?, '[]', 0, NOW(3), NOW(3))`,
        [employeeRecordId, userId, departmentId, jobTitle, joiningDate, gender, dob, bloodGroup, address],
      );

      userByEmpId.set(empId.toLowerCase(), { id: userId, employeeId: empId, email });
      inserted++;
    }

    return { inserted, updated, total: (empRes.recordset || []).length };
  } finally {
    await conn.end();
  }
}

async function syncDirectlyToMysql(records) {
  const conn = await getMysqlConnection();
  try {
    const [users] = await conn.query(
      `SELECT id, employeeId, email, name FROM users WHERE isArchived = 0`,
    );
    const byCode = new Map();
    const byEmail = new Map();
    const byName = new Map();
    for (const u of users) {
      if (u.employeeId) {
        byCode.set(u.employeeId.trim().toLowerCase(), u.id);
        const numeric = u.employeeId.replace(/\D/g, '').replace(/^0+/, '');
        if (numeric) byCode.set(numeric, u.id);
      }
      if (u.email) byEmail.set(u.email.trim().toLowerCase(), u.id);
      if (u.name) byName.set(u.name.trim().toLowerCase(), u.id);
    }

    const rowsToUpsert = [];
    let skipped = 0;
    for (const rec of records) {
      const rawCode = String(rec.empCode ?? '').trim();
      const normalizedNum = rawCode.replace(/^0+/, '');
      const userId =
        byCode.get(rawCode.toLowerCase()) ||
        byCode.get(normalizedNum) ||
        (rec.email ? byEmail.get(rec.email.trim().toLowerCase()) : undefined) ||
        (rec.employeeName && rec.employeeName !== 'NONAME'
          ? byName.get(rec.employeeName.trim().toLowerCase())
          : undefined);

      if (!userId || !rec.date) {
        skipped++;
        continue;
      }

      const attendanceDate = String(rec.date).slice(0, 10);
      const totalWorkHours =
        Math.round((((rec.hours ?? 0) + (rec.minutes ?? 0) / 60) || 0) * 100) / 100;
      const rawStatus = String(rec.status ?? '').trim().toUpperCase();
      const status =
        rawStatus === 'NOP' || rawStatus === 'A' || rawStatus === 'ABS'
          ? 'ABSENT'
          : rawStatus === 'HD' || rawStatus === 'HALF'
            ? 'HALF_DAY'
            : rawStatus === 'WFH'
              ? 'WFH'
              : 'PRESENT';
      const isLate = (rec.lateMinutes ?? 0) > 0 ? 1 : 0;
      const firstPunchIn = rec.inTime ? new Date(rec.inTime) : null;
      const lastPunchOut = rec.outTime ? new Date(rec.outTime) : null;
      const now = new Date();

      rowsToUpsert.push([
        crypto.randomUUID(),
        userId,
        attendanceDate,
        firstPunchIn,
        lastPunchOut,
        totalWorkHours,
        0,
        totalWorkHours,
        status,
        isLate,
        'Synced from CPTAMS Pro',
        now,
        now,
      ]);
    }

    if (rowsToUpsert.length > 0) {
      await conn.query(
        `INSERT INTO attendance_master
          (id, userId, attendanceDate, firstPunchIn, lastPunchOut, officeHours, siteVisitHours, totalWorkHours, status, isLate, remarks, createdAt, updatedAt)
         VALUES ?
         ON DUPLICATE KEY UPDATE
           firstPunchIn = VALUES(firstPunchIn),
           lastPunchOut = VALUES(lastPunchOut),
           officeHours = VALUES(officeHours),
           totalWorkHours = VALUES(totalWorkHours),
           status = VALUES(status),
           isLate = VALUES(isLate),
           remarks = VALUES(remarks),
           updatedAt = VALUES(updatedAt)`,
        [rowsToUpsert],
      );
    }
    return { synced: rowsToUpsert.length, skipped, total: records.length, mode: 'direct-mysql' };
  } finally {
    await conn.end();
  }
}

async function resolveSqlHost() {
  if (SQL_HOST_RAW === '127.0.0.1' || SQL_HOST_RAW.toLowerCase() === 'localhost') {
    return '127.0.0.1';
  }
  try {
    const { address } = await dns.lookup(SQL_HOST_RAW, { family: 4 });
    return address;
  } catch {
    return process.env.CPTAMS_SQL_FALLBACK_IP || '192.168.0.83';
  }
}

async function readSyncState() {
  try {
    const raw = await fs.readFile(STATE_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function writeSyncState(state) {
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

async function getCptamsWatermark(pool) {
  const res = await pool.request().query(`
    SELECT
      (SELECT COUNT(*) FROM employeeMaster WHERE statusCode = '101' OR statusCode IS NULL) AS empCount,
      (SELECT CHECKSUM_AGG(BINARY_CHECKSUM(employeeCode, code, name, departmentId, designationId, statusCode, mobile, emailOfficial)) FROM employeeMaster WHERE statusCode = '101' OR statusCode IS NULL) AS empChecksum,
      (SELECT COUNT(*) FROM logMaster WHERE [time] >= DATEADD(day, -${LOOKBACK_DAYS}, CAST(GETDATE() AS date))) AS logCount,
      (SELECT MAX([time]) FROM logMaster WHERE [time] >= DATEADD(day, -${LOOKBACK_DAYS}, CAST(GETDATE() AS date))) AS logMaxTime
  `);
  const row = res.recordset?.[0] || {};
  return {
    empKey: `${row.empCount ?? 0}:${row.empChecksum ?? 0}`,
    logKey: `${row.logCount ?? 0}:${row.logMaxTime ? new Date(row.logMaxTime).toISOString() : ''}`,
  };
}

async function syncOnce() {
  const startedAt = new Date().toISOString();
  const SQL_HOST = await resolveSqlHost();
  console.log(`[${startedAt}] Connecting to CPTAMS SQL Server (${SQL_HOST}:${SQL_PORT}/${SQL_DB})...`);

  const pool = await sql.connect({
    server: SQL_HOST,
    port: SQL_INSTANCE ? undefined : SQL_PORT,
    database: SQL_DB,
    user: SQL_USER,
    password: SQL_PASSWORD,
    options: {
      ...(SQL_INSTANCE ? { instanceName: SQL_INSTANCE } : {}),
      encrypt: true,
      trustServerCertificate: true,
    },
    connectionTimeout: 15_000,
    requestTimeout: 30_000,
  });

  try {
    const prevState = await readSyncState();
    const watermark = await getCptamsWatermark(pool);
    const empChanged = FORCE_SYNC || watermark.empKey !== prevState.empKey;
    const logChanged = FORCE_SYNC || watermark.logKey !== prevState.logKey;

    if (!empChanged && (EMPLOYEES_ONLY || !logChanged)) {
      console.log(`[${new Date().toISOString()}] No changes in CPTAMS — skipping DB sync.`);
      return;
    }

    const nextState = { ...prevState };

    if (empChanged) {
      const empSyncRes = await syncEmployeesFromCptams(pool);
      console.log(`[${new Date().toISOString()}] Employee sync:`, JSON.stringify(empSyncRes));
      nextState.empKey = watermark.empKey;
    } else {
      console.log(`[${new Date().toISOString()}] Employees unchanged — skipping.`);
    }

    if (EMPLOYEES_ONLY) {
      await writeSyncState(nextState);
      return;
    }

    if (!logChanged) {
      console.log(`[${new Date().toISOString()}] Attendance punches unchanged — skipping.`);
      await writeSyncState(nextState);
      return;
    }

    const result = await pool.request().query(`
      SELECT
        COALESCE(NULLIF(LTRIM(RTRIM(em.employeeCode)), ''), LTRIM(RTRIM(lm.UserCode))) AS empCode,
        LTRIM(RTRIM(em.name)) AS employeeName,
        LTRIM(RTRIM(em.emailOfficial)) AS email,
        CONVERT(varchar(10), lm.[time], 23) AS [date],
        CONVERT(varchar(19), MIN(lm.[time]), 126) + '+05:30' AS inTime,
        CASE
          WHEN COUNT(*) > 1 THEN CONVERT(varchar(19), MAX(lm.[time]), 126) + '+05:30'
          ELSE NULL
        END AS outTime,
        DATEDIFF(minute, MIN(lm.[time]), MAX(lm.[time])) / 60 AS hours,
        DATEDIFF(minute, MIN(lm.[time]), MAX(lm.[time])) % 60 AS minutes,
        'P' AS status,
        CASE
          WHEN DATEPART(hour, MIN(lm.[time])) * 60 + DATEPART(minute, MIN(lm.[time])) > (9 * 60 + 45)
          THEN (DATEPART(hour, MIN(lm.[time])) * 60 + DATEPART(minute, MIN(lm.[time]))) - (9 * 60 + 45)
          ELSE 0
        END AS lateMinutes
      FROM logMaster lm
      LEFT JOIN employeeMaster em
        ON LTRIM(RTRIM(lm.UserCode)) = LTRIM(RTRIM(em.code))
      WHERE lm.[time] >= DATEADD(day, -${LOOKBACK_DAYS}, CAST(GETDATE() AS date))
      GROUP BY
        COALESCE(NULLIF(LTRIM(RTRIM(em.employeeCode)), ''), LTRIM(RTRIM(lm.UserCode))),
        LTRIM(RTRIM(em.name)),
        LTRIM(RTRIM(em.emailOfficial)),
        CONVERT(varchar(10), lm.[time], 23)
      ORDER BY [date] DESC, inTime DESC
    `);

    const records = result.recordset || [];
    console.log(`[${new Date().toISOString()}] Fetched ${records.length} attendance rows from CPTAMS.`);
    if (records.length === 0) {
      nextState.logKey = watermark.logKey;
      await writeSyncState(nextState);
      return;
    }

    const dbRes = await syncDirectlyToMysql(records);
    console.log(`[${new Date().toISOString()}] Attendance sync (DB):`, JSON.stringify(dbRes));
    nextState.logKey = watermark.logKey;
    await writeSyncState(nextState);
  } finally {
    await pool.close();
  }
}

async function main() {
  try {
    await syncOnce();
  } catch (err) {
    console.error(`[${new Date().toISOString()}] Sync failed:`, err instanceof Error ? err.message : err);
    if (RUN_ONCE) process.exit(1);
  }

  if (RUN_ONCE) return;

  console.log(`CPTAMS background sync running every ${Math.round(POLL_INTERVAL_MS / 1000)}s...`);
  setInterval(async () => {
    try {
      await syncOnce();
    } catch (err) {
      console.error(`[${new Date().toISOString()}] Sync failed:`, err instanceof Error ? err.message : err);
    }
  }, POLL_INTERVAL_MS);
}

void main();

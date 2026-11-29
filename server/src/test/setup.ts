// Runs before every test file: gives that file its own empty PostgreSQL database + upload folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, inject } from 'vitest';
import './globalSetup';

const adminUrl = inject('pgAdminUrl');
const dbName = `og_test_${crypto.randomUUID().replace(/-/g, '')}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-test-'));
const url = new URL(adminUrl);
url.pathname = `/${dbName}`;

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = url.toString();
delete process.env.DIRECT_URL;
process.env.UPLOAD_DIR = path.join(dir, 'uploads');
process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.STORAGE_DRIVER = 'local';

async function admin(sql: string) {
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await admin(`CREATE DATABASE "${dbName}"`);
  const { applyMigrations } = await import('../db/applyMigrations');
  await applyMigrations();
});

afterAll(async () => {
  const { prisma } = await import('../db');
  await prisma.$disconnect();
  await admin(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  fs.rmSync(dir, { recursive: true, force: true });
});

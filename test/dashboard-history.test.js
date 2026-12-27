import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-dashboard-'));
process.env.ACC_DATA_DIR = tmp;
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
const { db, tx } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('recent history cannot hide older active or pinned tasks or truncate daily totals', () => {
  const now = new Date('2026-10-05T18:00:00.000Z');
  const iso = now.toISOString();
  const old = '2026-10-05T06:00:00.000Z';
  const tool = db.prepare("INSERT INTO integrations(adapter, name, status, created_at, enabled) VALUES('custom-agent', 'Demo', 'tracked', ?, ?)");
  const active = tool.run(old, 1).lastInsertRowid;
  const disabled = tool.run(old, 0).lastInsertRowid;
  const add = db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, created_at, updated_at, finished_at, pinned, kind)
    VALUES (?, ?, 'Test', ?, ?, ?, ?, ?, ?)`);
  tx(() => {
    for (const status of ['running', 'queued', 'scheduled']) add.run(active, status, status, old, old, null, null, null);
    add.run(active, 'pin', 'completed', old, old, old, 1, null);
    add.run(active, 'failure', 'failed', old, old, old, null, null);
    add.run(active, 'session', 'completed', old, old, old, null, 'session');
    add.run(disabled, 'inactive', 'running', old, old, null, null, null);
    for (let i = 0; i < 505; i++) add.run(active, String(i), 'completed', old, iso, iso, null, null);
  });
  const { tasks, upcoming, stats } = buildState(now);
  assert.equal(stats.completed_today, 506);
  assert.equal(stats.failed_today, 1);
  assert.deepEqual([stats.running, stats.queued, stats.scheduled], [1, 1, 1]);
  assert.ok(tasks.some((t) => t.external_id === 'pin' && t.pinned));
  assert.ok(tasks.some((t) => t.external_id === 'running'));
  assert.deepEqual(upcoming.map((t) => t.status).sort(), ['queued', 'scheduled']);
  assert.equal(tasks[0].updated_at, iso);
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length);
  assert.ok(tasks.length < 512, 'ordinary history is still bounded');
});

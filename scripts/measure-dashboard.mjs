// Times the dashboard, Statistics and its files over made-up tasks: node scripts/measure-dashboard.mjs 1000 100000
// It works in its own temporary folder and deletes it. Results: docs/performance.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sizes = process.argv.slice(2).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
if (!process.env.MEASURE) {
  // One process per size: the database opens when it's imported.
  for (const n of sizes.length ? sizes : [0, 500, 1000, 10_000, 25_000]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-measure-'));
    try {
      const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), String(n)], { stdio: 'inherit', env: { ...process.env, MEASURE: '1', ACC_DATA_DIR: dir, ACC_DB_PATH: '', ACC_MASTER_KEY: 'a'.repeat(64) } });
      if (r.status) process.exit(r.status);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
} else {
  const n = sizes[0];
  const { db, tx } = await import('../server/db.js');
  const { buildState } = await import('../server/state.js');
  const { buildStats } = await import('../server/stats.js');
  const { buildPeriod, historyCsv } = await import('../server/period.js');
  const { listAutomations } = await import('../server/automations.js');
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const text = 'A line of a result, with some words in it.\n'.repeat(120);
  const team = JSON.stringify({ mode: 'team', goal: 'x', folder: null, stages: [['plan', 'planner'], ['build', 'builder'], ['review', 'reviewer']].map(([key, role]) => ({ key, role, engine: 'codex', status: 'done', output: text, started_at: iso(now - 9e5), finished_at: iso(now - 8e5) })) });
  tx(() => {
    const tool = db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)");
    const [mine, cli, script] = ['claude-assistant', 'claude-code', 'custom-agent'].map((a) => Number(tool.run(a, a, iso(now)).lastInsertRowid));
    const add = db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, started_at, finished_at, scheduled_for, created_at, updated_at, pinned, result, kind, runner, detail, category)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'general')`);
    const auto = db.prepare("INSERT INTO automations(name, prompt, mode, schedule, next_run_at, created_at) VALUES(?, 'x', 'task', '{\"every\":\"day\",\"at\":\"09:00\"}', ?, ?)");
    const run = db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)');
    for (let a = 0; a < 30; a++) auto.run(`Automation ${a}`, iso(now + 864e5), iso(now));
    const every = Math.max(1, Math.floor(n / 800)); // about 800 live or pinned ones among them
    for (let i = 0; i < n; i++) {
      const t = now - (n - i) * ((90 * 864e5) / n);
      const live = n >= 1000 && i % every === 0 ? ['running', 'queued', 'scheduled', 'pinned'][(i / every) % 4] : null;
      const status = live && live !== 'pinned' ? live : i % 12 ? 'completed' : 'failed';
      const done = status === 'completed' || status === 'failed';
      const isTeam = i % 5 === 0;
      const own = isTeam || i % 3 !== 0;
      const id = Number(add.run(own ? mine : script, `t${i}`, `Task ${i % 400}`, status, iso(t - 6e5), done ? iso(t) : null, status === 'scheduled' ? iso(now + i * 1000) : null, iso(t - 6e5), iso(t), live === 'pinned' ? 1 : null,
        status === 'completed' ? text : null, isTeam ? 'team' : null, own ? (isTeam ? 'team' : 'codex') : null, isTeam ? team : null).lastInsertRowid);
      if (own && i % 4 === 0) run.run(1 + ((i / 4) % 30), id);
    }
    const use = db.prepare("INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, requests) VALUES(?, ?, ?, 'local', 100, 1)");
    for (let d = 0; d < 365; d++) for (const m of ['a', 'b', 'c']) use.run(cli, iso(now - d * 864e5).slice(0, 10), m);
  });
  const median = (f) => {
    f();
    const xs = Array.from({ length: 5 }, () => {
      const s = performance.now();
      f();
      return performance.now() - s;
    });
    return `${xs.sort((a, b) => a - b)[2].toFixed(1)} ms`;
  };
  const s = buildState();
  console.log(`${n.toLocaleString('en-US')} tasks: dashboard ${median(buildState)}, statistics ${median(() => buildStats())}, automations ${median(listAutomations)}, over time ${[30, 365].map((days) => `${median(() => buildPeriod({ days, project: null }))} (${days} days)`).join(' and ')}, task history file ${median(() => historyCsv({ days: 365, project: null }))}; ${s.tasks.length} listed, ${Math.round(JSON.stringify(s).length / 1024)} KB`);
  db.close();
}

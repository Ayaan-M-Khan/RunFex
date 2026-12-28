import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './util.js';
import { goBackIfAsked, makePoint } from './recovery.js';

export const DATA_DIR = path.resolve(process.env.ACC_DATA_DIR || 'data');
// Only your own account may look inside (Windows keeps app data private to you already).
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const DB_FILE = process.env.ACC_DB_PATH || path.join(DATA_DIR, 'acc.db');
// You asked to go back to an earlier copy of the database (Settings → Backup): it's put in place before anything opens it.
if (DB_FILE !== ':memory:') goBackIfAsked(DATA_DIR, DB_FILE);
// A database that can't be opened or updated stops the start with an error (start-error.js says what to do). It is never
// reset, renamed or replaced here.
export const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA busy_timeout = 3000'); // a backup or antivirus program holding the file for a moment isn't a failure
if (process.platform !== 'win32') {
  // SQLite gives its -wal and -shm files the database's own permissions; ones left by an earlier run are set too.
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
    try {
      fs.chmodSync(f, 0o600);
    } catch {
      /* not there, or a file system without permissions */
    }
  }
}

// How the data is stored. Raise it with any change below that rewrites, moves or drops existing data, or adds tables or
// columns: the first start of that version then keeps an exact copy of the database first (recovery.js). Older versions
// of the app ignore this number.
export const SCHEMA_VERSION = 4;
const storedVersion = db.prepare('PRAGMA user_version').get().user_version;
if (storedVersion < SCHEMA_VERSION && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get()) {
  try {
    makePoint(db, DATA_DIR, { reason: 'before-update' });
  } catch (err) {
    // Every change so far only adds, so a full disk doesn't keep you out of the app.
    console.error('[acc] Couldn’t keep a copy of the database before updating it:', err.message);
  }
}

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  pass_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS integrations (
  id INTEGER PRIMARY KEY,
  adapter TEXT NOT NULL,
  name TEXT NOT NULL,
  secret_enc TEXT,
  secret_hint TEXT,
  ingest_hash TEXT,
  budget_usd REAL,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  last_sync_at TEXT,
  last_error TEXT,
  data_refreshed_at TEXT,
  created_at TEXT NOT NULL
);

-- One row per integration, UTC day, model and source. source: api | local | manual | webhook | app.
-- NULL means "not reported", which the UI shows as unavailable rather than zero.
CREATE TABLE IF NOT EXISTS usage_daily (
  integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  requests INTEGER,
  cost_usd REAL,
  PRIMARY KEY (integration_id, day, model, source)
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL,
  progress REAL,
  started_at TEXT,
  eta TEXT,
  scheduled_for TEXT,
  finished_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (integration_id, external_id)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  integration_id INTEGER REFERENCES integrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Progress reports over time, used to estimate when a running task will finish.
CREATE TABLE IF NOT EXISTS task_progress (
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  progress REAL NOT NULL
);

-- Conversations with the Claude assistant. messages holds the Messages API transcript as JSON.
CREATE TABLE IF NOT EXISTS assistant_threads (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  messages TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- When and where the app ran an AI app in one of your folders (tasks with a folder, AI team stages), so the session
-- that run leaves in that app's logs isn't listed again as one of yours (local/logs.js). Kept 40 days.
CREATE TABLE IF NOT EXISTS app_runs (
  id INTEGER PRIMARY KEY,
  engine TEXT NOT NULL,
  folder TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

-- Smart routing decisions: which AI got a request and why (router.js). Kept to the last 300.
CREATE TABLE IF NOT EXISTS routing_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  engine TEXT NOT NULL,
  why TEXT,
  preview TEXT
);

-- Saved prompts that run on a schedule (automations.js). schedule: {"every":"day","at":"09:00"}.
CREATE TABLE IF NOT EXISTS automations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  mode TEXT NOT NULL,
  folder TEXT,
  schedule TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at TEXT,
  last_run_at TEXT,
  last_task_id INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL
);

-- Files a task changed in the folder it worked in (changes.js): one row per file, with a line diff for text files.
-- tasks.changes holds the summary (how many files, lines added and removed, whether the folder was read in full).
CREATE TABLE IF NOT EXISTS task_changes (
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  change TEXT NOT NULL,
  added INTEGER,
  removed INTEGER,
  binary INTEGER NOT NULL DEFAULT 0,
  diff TEXT,
  note TEXT,
  PRIMARY KEY (task_id, path)
);

CREATE INDEX IF NOT EXISTS idx_usage_day ON usage_daily(day);
CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updated_at);
CREATE INDEX IF NOT EXISTS idx_progress_task ON task_progress(task_id, at);
`);

// Columns added after the first release.
//   tasks.kind     'session' for a CLI session read from its logs; NULL for reported tasks
//   tasks.runner   which AI ran a background task (claude-code, codex, gemini-cli, claude-api)
//   integrations.meta  JSON: signed-in account, CLI version and plan limits for local tools
//   assistant_threads.engine  which AI answered the conversation last
function addColumns(table, cols) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [col, type] of cols) if (!have.has(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
}
//   tasks.detail   JSON for AI team tasks: the folder, who did each stage, and each stage's output
//   tasks.category / assistant_threads.route   what smart routing decided (router.js)
addColumns('tasks', [['step', 'TEXT'], ['result', 'TEXT'], ['kind', 'TEXT'], ['runner', 'TEXT'], ['detail', 'TEXT'], ['category', 'TEXT'], ['changes', 'TEXT']]);
addColumns('integrations', [['meta', 'TEXT']]);
addColumns('assistant_threads', [['engine', 'TEXT'], ['route', 'TEXT']]);
//   assistant_threads.pinned: 1 for a conversation you pinned (listed first, kept by both clean-ups).
addColumns('assistant_threads', [['pinned', 'INTEGER']]);
addColumns('automations', [['folder', 'TEXT']]);
//   notifications.cleared: 1 once you've cleared it from Alerts (kept, hidden, so it isn't raised again).
addColumns('notifications', [['cleared', 'INTEGER']]);
//   notifications.snoozed_until: hidden from Alerts until then (you snoozed it); it comes back unread.
addColumns('notifications', [['snoozed_until', 'TEXT']]);
//   tasks.pinned: 1 for a task you pinned (listed first, kept by the retention clean-up); tasks.note: your own note on it,
//   never sent to an AI.
addColumns('tasks', [['pinned', 'INTEGER'], ['note', 'TEXT']]);
//   tasks.tags: your tags (a JSON list, util.js cleanTags), never sent to an AI; tasks.remind_at: when to remind you.
addColumns('tasks', [['tags', 'TEXT'], ['remind_at', 'TEXT']]);
//   automations.then_id: the automation to run when one of this one's runs completes (a chain; no loops).
addColumns('automations', [['then_id', 'INTEGER']]);
//   automations.blank_values: what you last filled its prompt's {{blanks}} in with, to offer again ({"topic":"…"}).
addColumns('automations', [['blank_values', 'TEXT']]);
// 1: it may use AIs billed per use when it runs by itself (provider-rules.js).
addColumns('automations', [['billed_ok', 'INTEGER']]);
//   task_changes: the file's checksum as the task left it, its exact earlier text (so Put back can restore it; dropped
//   after 30 days or once put back), and when it was put back.
addColumns('task_changes', [['after_hash', 'TEXT'], ['before_text', 'TEXT'], ['restored_at', 'TEXT']]);
//   before_hash: the file's checksum before the task, so Put back can tell a moved file from one the task made.
addColumns('task_changes', [['before_hash', 'TEXT']]);
//   users: a linked Google account (its stable ID and email), two-step verification (encrypted secret, the last code
//   step used so a code works once, hashes of unused recovery codes), and when the password last changed.
//   sessions: when it started and was last used, the browser it's in, how you signed in, and "keep me signed in".
addColumns('users', [['google_sub', 'TEXT'], ['google_email', 'TEXT'], ['totp_secret_enc', 'TEXT'], ['totp_last_step', 'INTEGER'], ['recovery_hashes', 'TEXT'], ['password_changed_at', 'TEXT']]);
addColumns('sessions', [['created_at', 'INTEGER'], ['last_seen', 'INTEGER'], ['user_agent', 'TEXT'], ['method', 'TEXT'], ['persistent', 'INTEGER']]);
//   users, since schema 2: who issued the Google identity (always Google), the name to show, your last sign-in, and your
//   Google picture: its address, and (only if you asked for it) the picture itself. An account made with Google and no
//   password has 'none' for pass_hash, which no password matches (auth.js).
//   sessions.confirmed_at: when you last proved with Google that it's you.
addColumns('users', [['google_iss', 'TEXT'], ['display_name', 'TEXT'], ['last_sign_in_at', 'TEXT'], ['google_picture', 'TEXT'], ['avatar', 'TEXT']]);
addColumns('sessions', [['confirmed_at', 'INTEGER']]);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_sub) WHERE google_sub IS NOT NULL');
// Links made before schema 2, or by an older version since, are Google's too.
db.prepare("UPDATE users SET google_iss = 'https://accounts.google.com' WHERE google_sub IS NOT NULL AND google_iss IS NULL").run();
// Sessions from before 0.10 had no "keep me signed in" choice; they were 30-day sessions.
db.prepare('UPDATE sessions SET persistent = 1 WHERE persistent IS NULL').run();
db.prepare("UPDATE integrations SET name = 'Assistant (built in)' WHERE adapter = 'claude-assistant' AND name = 'Claude assistant'").run();

// Your ratings of the AIs' work (ratings.js): 1 Good, -1 Not good, with the kind of work it was, so Automatic can lean
// a little toward the AIs you rate well for each kind. `part` is what was rated: an assistant task's result ('result'),
// an answer in Ask all ('answer'), a role in an AI team ('planner', 'builder', 'reviewer', 'debugger', 'tester', 'writer'), or a reply in
// the chat ('reply': thread_id, and `turn`, which of your messages it answered, 0 for the first). A Not good can say
// what was wrong (`reason`). One rating per thing rated (the unique indexes below): a rating replaces the one before.
const RATINGS_TABLE = `CREATE TABLE IF NOT EXISTS ratings (
  id INTEGER PRIMARY KEY,
  task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  thread_id INTEGER REFERENCES assistant_threads(id) ON DELETE CASCADE,
  turn INTEGER,
  part TEXT NOT NULL,
  engine TEXT NOT NULL,
  category TEXT,
  value INTEGER NOT NULL,
  reason TEXT,
  at TEXT NOT NULL
)`;
const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
if (hasTable('ratings') && !db.prepare('PRAGMA table_info(ratings)').all().some((c) => c.name === 'part')) {
  // 1.15 kept one rating per task and AI. Its ratings carry over: a team's was its builder's, Ask all's an answer's.
  db.exec('BEGIN');
  try {
    db.exec('ALTER TABLE ratings RENAME TO ratings_115');
    db.exec(RATINGS_TABLE);
    const add = db.prepare('INSERT INTO ratings(task_id, part, engine, category, value, at) VALUES(?, ?, ?, ?, ?, ?)');
    for (const r of db.prepare('SELECT r.task_id, r.engine, r.category, r.value, r.at, t.runner, t.detail FROM ratings_115 r JOIN tasks t ON t.id = r.task_id ORDER BY r.at, r.task_id, r.engine').all()) {
      let mode = null;
      try {
        mode = JSON.parse(r.detail ?? 'null')?.mode ?? null;
      } catch {
        mode = null;
      }
      add.run(r.task_id, r.runner === 'team' ? (mode === 'compare' ? 'answer' : 'builder') : 'result', r.engine, r.category, r.value, r.at);
    }
    db.exec('DROP TABLE ratings_115');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
db.exec(RATINGS_TABLE);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_ratings_task_part ON ratings(task_id, part, engine) WHERE task_id IS NOT NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_ratings_reply ON ratings(thread_id, turn) WHERE thread_id IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_ratings_at ON ratings(at)');
// Each run an automation started (automations.js), so its card can say how you rated its runs. Kept from 1.27; an
// automation's last run before that is filled in from last_task_id.
db.exec(`CREATE TABLE IF NOT EXISTS automation_runs (
  automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (automation_id, task_id)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_automation_runs_task ON automation_runs(task_id)');
//   automation_runs: when a scheduled run was due, and what started it ('schedule', 'chain' or 'you'; NULL before 1.35).
addColumns('automation_runs', [['due_at', 'TEXT'], ['started_by', 'TEXT']]);
// The times an automation didn't run, and why (automations.js logMiss), for its History.
db.exec(`CREATE TABLE IF NOT EXISTS automation_log (
  id INTEGER PRIMARY KEY,
  automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  due_at TEXT,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_automation_log ON automation_log(automation_id, at)');
db.exec(`INSERT OR IGNORE INTO automation_runs(automation_id, task_id)
  SELECT a.id, a.last_task_id FROM automations a JOIN tasks t ON t.id = a.last_task_id`);
// The last 20 syncs of each tool (sync.js): when, whether it worked and how long it took, for its card on AI Tools.
db.exec(`CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY,
  integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_sync_log_tool ON sync_log(integration_id, id)');

//   tasks.standing: a copy of the standing instructions the task ran with (standing.js), for its panel; never sent to an
//   AI as part of the task.
addColumns('tasks', [['standing', 'TEXT']]);


//   tasks.outcome  why a 'failed' task isn't a failure of the AI: 'cancelled' (you stopped it) or 'interrupted' (RunFex
//   closed while it ran, or before it started). The status stays 'failed', so older versions still read it.
//   tasks.cancel_requested_at  when you pressed Cancel; it's only cancelled once the AI has stopped.
if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'outcome')) {
  // All or nothing: an update cut off in between would never fill them in (the columns would already be there).
  tx(() => {
    addColumns('tasks', [['outcome', 'TEXT'], ['cancel_requested_at', 'TEXT']]);
    // Earlier versions only said so in the error.
    db.exec(`UPDATE tasks SET outcome = CASE WHEN error LIKE 'Cancelled from %' THEN 'cancelled' ELSE 'interrupted' END
      WHERE status = 'failed' AND runner IS NOT NULL AND (error LIKE 'Cancelled from %' OR error LIKE 'Stopped because % was closed while it ran.')`);
  });
}

// Separate working copies (workspaces.js): a task that works in a copy of its folder, so you review its changes before
// they reach the folder. A row outlives its task: a copy with changes you haven't decided on is never forgotten.
//   state: new | preparing | working | open | applied | kept | rejected | discarded | none (nothing changed) | gone
//   pending: files still waiting for your decision; data: JSON (branch, commit it started from, what was left out)
db.exec(`CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  task_id INTEGER,
  folder TEXT NOT NULL,
  mode TEXT NOT NULL,
  kind TEXT,
  state TEXT NOT NULL,
  pending INTEGER NOT NULL DEFAULT 0,
  data TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_workspaces_task ON workspaces(task_id)');
//   workspace_files: what you decided about each file. took / passed: parts of it accepted and rejected one by one.
db.exec(`CREATE TABLE IF NOT EXISTS workspace_files (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  change TEXT NOT NULL,
  state TEXT NOT NULL,
  note TEXT,
  took INTEGER NOT NULL DEFAULT 0,
  passed INTEGER NOT NULL DEFAULT 0,
  can_undo INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, path)
)`);
//   reviews: a task's review as text to look at, kept after its copy is gone and in backups. It gives access to nothing.
db.exec(`CREATE TABLE IF NOT EXISTS reviews (
  task_id INTEGER PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  workspace_id TEXT,
  state TEXT NOT NULL,
  pending INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`);
// A task can go without its review being decided (a restored backup, a removed tool), and its ID can be used again.
db.exec('CREATE TRIGGER IF NOT EXISTS workspaces_task_gone AFTER DELETE ON tasks BEGIN UPDATE workspaces SET task_id = NULL WHERE task_id = OLD.id; END');
//   automations.isolation: how its runs may change the folder (workspaces.js ISOLATION); NULL changes it directly.
addColumns('automations', [['isolation', 'TEXT']]);
// Work RunFex started, a row for each task ('' as engine) and each AI that worked on it (run-usage.js): how many runs, how
// many reported their tokens, and those tokens. Limits are counted from it, so a row outlives its task, for 62 days.
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'run_usage'").get()) {
  tx(() => {
    db.exec(`CREATE TABLE run_usage (
      task_key TEXT NOT NULL,
      engine TEXT NOT NULL,
      folder TEXT,
      automation_id INTEGER REFERENCES automations(id) ON DELETE SET NULL,
      at TEXT NOT NULL,
      runs INTEGER NOT NULL DEFAULT 0,
      reported INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      cache_write_tokens INTEGER,
      PRIMARY KEY (task_key, engine)
    )`);
    // Earlier tasks count as runs too. What they used wasn't noted then, so their tokens stay unreported.
    const from = new Date(Date.now() - 62 * 86_400_000).toISOString();
    const old = `FROM tasks t JOIN integrations i ON i.id = t.integration_id AND i.adapter = 'claude-assistant'
      LEFT JOIN automation_runs ar ON ar.task_id = t.id WHERE t.kind IS NOT 'session' AND t.created_at >= ? GROUP BY t.external_id`;
    const folder = "CASE WHEN json_valid(t.detail) AND json_type(t.detail, '$.folder') = 'text' THEN json_extract(t.detail, '$.folder') END";
    db.prepare(`INSERT OR IGNORE INTO run_usage(task_key, engine, folder, automation_id, at) SELECT t.external_id, '', ${folder}, MIN(ar.automation_id), t.created_at ${old}`).run(from);
    db.prepare(`INSERT OR IGNORE INTO run_usage(task_key, engine, folder, automation_id, at, runs) SELECT t.external_id, COALESCE(t.runner, 'claude-api'), ${folder}, MIN(ar.automation_id), t.created_at, 1 ${old}`).run(from);
  });
}
//   run_usage.folder_ids, since schema 3: IDs that stand for the folder (run-usage.js), which writes them in place of the
//   path. `folder` stays empty, for older versions of the app.
addColumns('run_usage', [['folder_ids', 'TEXT']]);
db.exec('CREATE INDEX IF NOT EXISTS idx_run_usage_at ON run_usage(at)');
db.exec('CREATE INDEX IF NOT EXISTS idx_run_usage_automation ON run_usage(automation_id)');
// Limits you set (budgets.js). scope: overall | tool | project | automation | team; period: day | month | task;
// measure: runs | tokens | usd; action when it's reached: tell | pause | ask | stages.
db.exec(`CREATE TABLE IF NOT EXISTS budgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  folder TEXT,
  automation_id INTEGER REFERENCES automations(id) ON DELETE CASCADE,
  integration_id INTEGER REFERENCES integrations(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  measure TEXT NOT NULL,
  amount REAL NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
)`);
// For the dashboard and Statistics, which count over every task (measured with 100,000: docs/performance.md).
// SQLite uses idx_tasks_live only for a query that repeats its condition word for word (LIVE in state.js). A full index
// on status would be chosen for finished work too, where reading by date is much faster. idx_tasks_finished also holds
// what Statistics counts by, because those columns come after a task's result, which is slow to read past.
// idx_tasks_groups is for the Tasks page's counts (history.js), idx_tasks_name for earlier runs of a running task (state.js),
// and idx_tasks_began for the Tasks page's Newest and Oldest orders.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_tasks_live ON tasks(status, updated_at) WHERE status IN ('running', 'queued', 'scheduled');
CREATE INDEX IF NOT EXISTS idx_tasks_finished ON tasks(finished_at, status, runner, kind, started_at, outcome);
CREATE INDEX IF NOT EXISTS idx_tasks_tool ON tasks(integration_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_tasks_pinned ON tasks(updated_at) WHERE pinned = 1;
CREATE INDEX IF NOT EXISTS idx_tasks_groups ON tasks(outcome, status, kind, pinned);
CREATE INDEX IF NOT EXISTS idx_tasks_name ON tasks(name, integration_id);
CREATE INDEX IF NOT EXISTS idx_tasks_began ON tasks(COALESCE(started_at, created_at), id);
`);

// Last, so a start that failed partway keeps a copy again next time.
if (storedVersion < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const DEFAULT_SETTINGS = {
  usage_warn_pct: 75,
  monthly_ceiling_usd: null,
  // When limits (budgets.js) warn, in percent. Reaching one is always said.
  budget_warn: [75, 90],
  sync_minutes: 30,
  summary_interval_hours: 6,
  spike_multiplier: 2,
  assistant_web_search: false,
  assistant_engine: 'auto',
  summary_mode: 'ai', // 'ai': written by the assistant's AI when one is ready; 'rules': built from your data, no AI

  // Who does each part of an AI team task. 'auto' picks the best-suited AI that's ready.
  team_roles: { planner: 'auto', builder: 'auto', reviewer: 'auto', debugger: 'auto', tester: 'auto', writer: 'auto' },
  // How many times an AI team may go back to fix what its review or check found (1 to 3), and its extra roles (team-roles.js).
  team_fix_rounds: 1,
  team_extras: { tester: false, writer: false },
  // The model each AI app uses for runs the app starts, by connection id ('claude-code': 'sonnet'). Empty: its default.
  engine_models: {},
  // Smart routing: your preferred AI per kind of task ('planning': 'codex'). Missing or 'auto': routing decides.
  route_prefs: {},
  // Whether your Good / Not good ratings lean Automatic toward the AIs whose work you like (ratings.js). Off keeps them.
  ratings_steer: true,
  ratings_ask: true,
  // Desktop app only: keep running in the tray when the window closes, start at sign-in, show Windows notifications,
  // and the keys that bring it forward from any program ('off', or one of SHORTCUTS in routes.js).
  desktop: { keep_running: false, open_at_login: false, notifications: true, check_updates: true, shortcut: 'off', quiet: 'off' },
  // Overview's sections as you arranged them: { order, hidden } of their ids (settings-rules.js), or null as it comes.
  overview: null,
  // Automations: true stops every scheduled run until it's turned off again (automations.js).
  automations_paused: false,
  // Pause every automation when reported spending passes the monthly ceiling (alerts.js). Once per month: resume
  // and they keep running. ceiling_paused_month remembers the month it last did so.
  pause_at_ceiling: false,
  ceiling_paused_month: null,
  // Your data (privacy.js): delete finished work older than this many days (0 keeps it), whether sessions from AI apps
  // on this computer are listed, and whether they're named after their first message.
  privacy: { retention_days: 0, read_sessions: true, session_titles: true },
  notify: {
    my_task_done: true,
    security: true,
    update: true,
    task_failed: true,
    task_completed: false,
    task_stalled: true,
    task_overdue: true,
    scheduled: true,
    usage_warning: true,
    limit_reached: true,
    connection: true,
    backup: true,
    review: true,
    spike: true,
    reminder: true,
    digest: true,
  },
};

export function getRaw(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : undefined;
}

export function setRaw(key, value) {
  if (value === undefined) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    return;
  }
  db.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value));
}

/** A model name goes on an AI app's command line, so one that isn't a plain name (from a restored backup, say) is dropped. */
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,79}$/;
function cleanModels(m) {
  const out = {};
  if (m && typeof m === 'object' && !Array.isArray(m)) {
    for (const [id, v] of Object.entries(m)) if (typeof v === 'string' && MODEL_NAME.test(v)) out[id] = v;
  }
  return out;
}

export function getSettings() {
  const saved = getRaw('settings') ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    // Backup problems were connection problems until 1.35: whoever switched those off didn't want these either.
    notify: { ...DEFAULT_SETTINGS.notify, ...(saved.notify?.connection === false ? { backup: false } : {}), ...(saved.notify ?? {}) },
    team_roles: { ...DEFAULT_SETTINGS.team_roles, ...(saved.team_roles ?? {}) },
    team_extras: { ...DEFAULT_SETTINGS.team_extras, ...(saved.team_extras ?? {}) },
    desktop: { ...DEFAULT_SETTINGS.desktop, ...(saved.desktop ?? {}) },
    privacy: { ...DEFAULT_SETTINGS.privacy, ...(saved.privacy ?? {}) },
    engine_models: cleanModels(saved.engine_models),
    route_prefs: { ...(saved.route_prefs ?? {}) },
  };
}

export function addEvent(integrationId, kind, message) {
  db.prepare('INSERT INTO events(integration_id, kind, message, created_at) VALUES(?, ?, ?, ?)').run(
    integrationId,
    kind,
    message,
    nowIso(),
  );
  db.prepare('DELETE FROM events WHERE id <= (SELECT MAX(id) - 1000 FROM events)').run();
}

/**
 * Creates a notification once per dedupe key, if that kind is switched on. Returns true when created.
 * In the desktop app, a new one also becomes a Windows notification (see electron/main.js).
 */
// Alerts about one task carry its id in their key ("mine:<task>:<time>"): see ingest.js, alerts.js, reminders.js, team.js.
const ABOUT_TASK = /^(?:mine|done|failed|remind|sched|stall|overdue|check-wait|budget-stop|review):(\d+)(?::|$)/;
/** The id of the task an alert is about, from its key, or null. */
export const taskOfAlert = (key) => Number(ABOUT_TASK.exec(key ?? '')?.[1]) || null;

export function notify({ kind, severity, title, body, dedupe }) {
  if (getSettings().notify[kind] === false) return false;
  const res = db
    .prepare(
      'INSERT OR IGNORE INTO notifications(kind, severity, title, body, dedupe_key, created_at) VALUES(?, ?, ?, ?, ?, ?)',
    )
    .run(kind, severity, title, body, dedupe ?? null, nowIso());
  if (res.changes > 0 && typeof globalThis.accDesktopNotify === 'function') {
    try {
      globalThis.accDesktopNotify({ kind, severity, title, body, task: taskOfAlert(dedupe) });
    } catch (err) {
      console.error('[acc] desktop notification:', err.message);
    }
  }
  return res.changes > 0;
}

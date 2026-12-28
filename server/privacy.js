/**
 * Your data: what the app keeps, where it goes, how long it stays, and erasing all of it.
 *
 * RunFex's own database is in one folder on the computer it runs on (DATA_DIR). RunFex has no analytics, advertising
 * or crash reporting of its own, and nothing is sent to its developer. Data goes to the services you connect, some of
 * it on a schedule; DATA_FLOWS is the full list of what goes over the network, so a new request belongs there too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db, tx, getRaw, setRaw, getSettings, DATA_DIR } from './db.js';
import { dropOldCopies } from './changes.js';
import { dropOldAppRuns } from './engines.js';
import { dropOldRuns } from './run-usage.js';
import { holdsReview } from './workspace-review.js';
import { HttpError, nowIso } from './util.js';

export const RETENTION_CHOICES = [0, 30, 90, 180, 365];

/** Where data goes when you use each part of the app. Shown on the Privacy page, word for word. */
export const DATA_FLOWS = [
  {
    to: 'The AI you use (Anthropic, OpenAI, Google, GitHub or Anysphere)',
    what: 'Your chat messages, the earlier ones in the same chat and the text files you attach to them, task instructions, automation prompts, your standing instructions, and the dashboard data the AI asks for to answer: tool names, usage, spending, tasks and their results. That can include the names of sessions from your other AI apps, which may be the first message you typed there. Alerts can be part of that, but not the ones about your account and sign-ins. With a folder, also the files in it that the AI opens. In an AI team, the AI that reviews also gets the changes RunFex measured there, up to about 40,000 characters, without the contents of files that often hold passwords or keys.',
    when: 'When you chat, start a task, or an automation runs. Ask all sends the same request to every connected AI, up to six, and an AI team shares one job between several. On Automatic, RunFex picks which AI gets a request.',
    terms: 'Under your own account with that provider, and its terms and privacy policy. With an API key for Claude, the request also says which system and Node.js version sent it. If you allow web search, Anthropic runs the searches. GitHub Copilot and Cursor pass requests on to the company whose model they use.',
  },
  {
    to: 'The same AI, for the daily summary',
    what: 'Your tools’ names, status, error messages, spending and budgets, and the names of running, upcoming and failed tasks and sessions.',
    when: 'On its own, every 6 hours unless you change that, while RunFex runs and an AI is ready whose sign-in covers work that runs by itself. One billed per use writes it only if you allow that. It starts once you press OK or Continue on the notice about what leaves this computer.',
    terms: 'Turn off “Write the daily summary with AI” there or in Settings to build it here without an AI.',
  },
  {
    to: 'The AI apps on this computer and their makers',
    what: 'RunFex starts Claude Code, Codex, Gemini CLI, Antigravity, GitHub Copilot and Cursor to see their version and whether you’re signed in, and to run your work. They are separate programs: they can contact their maker themselves, and may send usage statistics or crash reports. RunFex doesn’t change those settings.',
    when: 'Sign-in checks run every few minutes for connected apps, and when RunFex looks for apps you could connect.',
    terms: 'Each app’s own settings and privacy policy apply. If you press Install, the app is downloaded from its maker or the npm registry.',
  },
  {
    to: 'Usage APIs (Anthropic Admin, OpenAI Admin)',
    what: 'Your API key and the dates to report on, to read your organisation’s usage and costs. Anthropic is also told it’s RunFex asking, and which version.',
    when: 'On each sync, only for tools you connected with a key, and when you check one in Diagnostics. Checking a Claude API key there asks Anthropic which models it can use, and sends none of your work.',
    terms: 'RunFex only reads from them. Keys are encrypted on this computer.',
  },
  {
    to: 'Your Cloud Runner (your app in Google AI Studio), if you connect it',
    what: 'Its access key (one you created there, or one it made when you signed in to it from RunFex), to read your jobs and their token counts. With cloud sync on, also an encrypted copy of what a backup file holds, which only your passphrase opens. The passphrase never leaves this computer. With usage stats on, a summary of counts for the runner’s Overview page: tokens and requests per AI app, runs and how they went, the kinds of things you asked for, each AI app’s connection status and whether backups are working, under this computer’s name. Never prompts, answers, task, project or folder names, files or keys.',
    when: 'On each sync of API tools, only if you connected it. With cloud sync on, a couple of minutes after you change something, at most once an hour for anything else, when the app quits or updates if something changed, when you back up or restore, and once a day to check the copy is still there. Usage stats: every 10 minutes when they changed and every 20 minutes otherwise, while the app runs. Signing in sends it this computer’s name, shown on the runner’s Allow page and its key list.',
    terms: 'The key is encrypted on this computer; revoke it in the runner to cut RunFex off. The runner keeps the newest five copies and one a day for the week before in its Google Cloud project, and can’t read them. Usage stats are on once you connect a runner: turning them off in Settings → Cloud sync also takes this computer’s off the runner, and you can remove any computer’s stats on the runner’s Overview page.',
  },
  {
    to: 'Google, if you sign in with Google',
    what: 'Sign-in happens on Google’s own page in your browser. RunFex sends Google the app’s sign-in ID and a one-time code, and gets your Google account’s ID, email, name and picture address. It keeps the ID to recognise you, the email to show which account is linked, on this computer only, and the picture only if you choose it. Google’s access tokens aren’t kept, and none of your work is sent.',
    when: 'Only when you choose Continue with Google, link a Google account, confirm it’s you with it, or use your Google picture. You never need Google to use RunFex.',
    terms: 'This isn’t cloud sync: signing in copies nothing to Google. If you added your own Google client, its secret is encrypted on this computer.',
  },
  {
    to: 'GitHub',
    what: 'A request for the latest release of RunFex, and the installer if you choose to install it. Nothing from your data is included. Like any website, GitHub sees your IP address. It also shows how often each installer was downloaded.',
    when: 'Every few hours in the desktop app, or when you press Check now. You can turn it off.',
    terms: 'If GitHub doesn’t show the releases publicly, the request goes through your GitHub CLI sign-in, if you have one.',
  },
  {
    to: 'Google, for the spelling dictionary',
    what: 'A download of the dictionary for your language, by the browser engine inside the Windows and Linux app. What you type isn’t sent: spelling is checked on this computer. Google sees your IP address and which dictionary was asked for.',
    when: 'The first time the desktop app needs the dictionary for a language, and when it has to fetch it again.',
    terms: 'If you use RunFex in a browser, that browser’s own spelling settings apply.',
  },
  {
    to: 'Your own scripts, checks and folders',
    what: 'Scripts can report tasks and usage to RunFex with an ingest token; nothing is sent to them. A check command you set for a folder, and git work you ask for, can use the network in their own way: a push sends your commits to that repository’s host.',
    when: 'When they call RunFex, or when you run work that uses them.',
    terms: 'Each token works for one tool and can be replaced at any time.',
  },
  {
    to: 'Nowhere by itself: backups, recovery points, separate copies, CSV files and the diagnostics report',
    what: 'Backups and recovery points stay in RunFex’s folder. A backup has no account details or alerts about your account. A recovery point is a copy of the whole database, with your encrypted keys and your account, including the email of a linked Google account. A task you review before applying works in a copy of your folder, kept there too; the AI doing the work can read it, as it can your folder. CSV files are saved where you choose. The diagnostics report has versions, counts, connection states and errors, without your prompts, results, names, accounts, keys or folders.',
    when: 'Backups when you make or schedule them; recovery points before a restore and before some updates. The report is copied only when you press Copy diagnostics.',
    terms: 'Deleting work, or keeping it for less time, doesn’t change older copies: delete those in Settings → Backup. Delete everything removes them too, and separate copies with any changes you haven’t accepted. Errors in the report can hold something RunFex didn’t recognise, so read it before you share it.',
  },
];

const ownTasks = "(kind IS NULL OR kind != 'session')";

/** Counts of what the app keeps, for the Privacy page. Content itself never leaves this function. */
export function dataInventory() {
  const n = (sql, ...a) => db.prepare(sql).get(...a).n;
  let size = null;
  try {
    size = fs.statSync(path.join(DATA_DIR, 'acc.db')).size;
  } catch {
    size = null;
  }
  return {
    folder: path.resolve(DATA_DIR),
    database_bytes: size,
    counts: {
      tools: n('SELECT COUNT(*) AS n FROM integrations'),
      tasks: n(`SELECT COUNT(*) AS n FROM tasks WHERE ${ownTasks}`),
      changed_files: n('SELECT COUNT(*) AS n FROM task_changes'),
      ratings: n('SELECT COUNT(*) AS n FROM ratings'),
      sessions: n("SELECT COUNT(*) AS n FROM tasks WHERE kind = 'session'"),
      conversations: n('SELECT COUNT(*) AS n FROM assistant_threads'),
      alerts: n('SELECT COUNT(*) AS n FROM notifications'),
      activity: n('SELECT COUNT(*) AS n FROM events'),
      routing: n('SELECT COUNT(*) AS n FROM routing_log'),
      automations: n('SELECT COUNT(*) AS n FROM automations'),
      run_counts: n("SELECT COUNT(*) AS n FROM run_usage WHERE engine = ''"),
      usage_days: n('SELECT COUNT(DISTINCT day) AS n FROM usage_daily'),
    },
    oldest: db.prepare(`SELECT MIN(created_at) AS at FROM tasks WHERE ${ownTasks}`).get().at ?? null,
    last_pruned: getRaw('last_prune') ?? null,
  };
}

const OLD = `${ownTasks} AND status IN ('completed', 'failed') AND pinned IS NULL AND COALESCE(finished_at, updated_at) < ?`;
const cutoffFor = (days, now) => new Date(now - days * 86_400_000).toISOString();

/** How many tasks pruneOldData would delete now. */
export function countOldTasks(days, now = Date.now()) {
  if (!RETENTION_CHOICES.includes(days) || days === 0) throw new HttpError(400, 'Choose one of the listed times.');
  return db.prepare(`SELECT id FROM tasks WHERE ${OLD}`).all(cutoffFor(days, now)).filter((t) => !holdsReview(t.id)).length;
}

/**
 * Deletes finished tasks, conversations, alerts, activity and routing notes older than `days`. Usage totals (numbers
 * per day, no content) are kept for the charts. Backups and recovery points made earlier aren't changed. Running, queued and scheduled tasks, and tasks and
 * conversations you pinned, are never touched.
 */
export function pruneOldData(days, now = Date.now()) {
  if (!RETENTION_CHOICES.includes(days) || days === 0) return null;
  const cutoff = cutoffFor(days, now);
  const out = {};
  tx(() => {
    // A task whose changes still wait for your review is kept, and its copy with it.
    const old = db.prepare(`SELECT id FROM tasks WHERE ${OLD}`).all(cutoff).map((r) => r.id).filter((id) => !holdsReview(id));
    const delProgress = db.prepare('DELETE FROM task_progress WHERE task_id = ?');
    const delTask = db.prepare('DELETE FROM tasks WHERE id = ?');
    for (const id of old) {
      delProgress.run(id);
      delTask.run(id);
    }
    out.tasks = old.length;
    out.conversations = Number(db.prepare('DELETE FROM assistant_threads WHERE pinned IS NULL AND updated_at < ?').run(cutoff).changes);
    out.alerts = Number(db.prepare('DELETE FROM notifications WHERE created_at < ?').run(cutoff).changes);
    out.activity = Number(db.prepare('DELETE FROM events WHERE created_at < ?').run(cutoff).changes);
    out.routing = Number(db.prepare('DELETE FROM routing_log WHERE at < ?').run(cutoff).changes);
    db.prepare('DELETE FROM app_runs WHERE started_at < ?').run(cutoff);
  });
  setRaw('last_prune', { at: new Date(now).toISOString(), days, ...out });
  return out;
}

/** Runs the retention clean-up at most once a day. Called by the scheduler. */
export function maybePrune(now = Date.now()) {
  dropOldCopies(now); // earlier copies for Put back go after 30 days, whatever the retention setting
  dropOldRuns(now); // counts for limits after 62
  dropOldAppRuns(now); // and where RunFex ran an AI app after 40
  const days = getSettings().privacy?.retention_days ?? 0;
  if (!days) return null;
  const last = getRaw('last_prune');
  if (last?.at && now - Date.parse(last.at) < 20 * 3_600_000 && last.days === days) return null;
  return pruneOldData(days, now);
}

/** Session rows read from AI apps' logs: removed, or renamed so they don't show what you first typed. */
export function applySessionPrivacy(p) {
  if (p.read_sessions === false) return Number(db.prepare("DELETE FROM tasks WHERE kind = 'session'").run().changes);
  if (p.session_titles === false) {
    return Number(db.prepare("UPDATE tasks SET name = (SELECT i.name FROM integrations i WHERE i.id = tasks.integration_id) || ' session' WHERE kind = 'session'").run().changes);
  }
  return 0;
}

/**
 * Erases everything the app stores: your account, tools and keys, usage, tasks and results, conversations, alerts,
 * automations, settings, the backups and recovery points on this computer, separate copies, and the working folders of
 * runs. The app starts over as if newly installed.
 * The encryption key file stays, since it protects nothing once the data is gone and the running app still uses it.
 */
export function eraseEverything() {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  // Foreign-key checks can only be switched outside a transaction; every table is emptied, so order doesn't matter.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    tx(() => {
      for (const t of tables) db.prepare(`DELETE FROM "${t.replace(/"/g, '')}"`).run();
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  try {
    db.exec('VACUUM'); // so deleted content doesn't linger in the database file's free pages
  } catch {
    /* a busy database is vacuumed on a later start */
  }
  const left = []; // copies of your data that another program held on to
  for (const dir of ['assistant-workspace', 'bridge', 'backups', 'workspaces']) {
    try {
      fs.rmSync(path.join(DATA_DIR, dir), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch {
      // A run that still holds a file: its folder holds no data of yours once it ends. Backups and separate copies do,
      // so you're told.
      if (dir === 'backups' || dir === 'workspaces') left.push(path.join(DATA_DIR, dir));
    }
  }
  return { ok: true, at: nowIso(), tables: tables.length, left };
}

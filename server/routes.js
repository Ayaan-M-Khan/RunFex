import { historyChoices, historyCounts, listHistory, taskById } from './history.js';
import { once } from './once.js';
import { sendUnlessSame } from './unchanged.js';
import { db, tx, getSettings, setRaw, addEvent } from './db.js';
import { adapters, catalog } from './adapters/index.js';
import { encrypt, secretHint, sha256, randomToken } from './crypto.js';
import { syncIntegration } from './sync.js';
import { clearUnusable } from './blocked.js';
import { buildState, publicSettings } from './state.js';
import { demoProjects, demoState, demoStats } from './demo.js';
import { refreshSummary, SUMMARY_KEY_AAD } from './summary.js';
import { evaluateAlerts } from './alerts.js';
import { alertHistory, markAlerts, snoozeAlerts } from './alert-list.js';
import { parseUsage, upsertUsage } from './ingest.js';
import { AdapterError, HttpError, NOTE_MAX, cleanTags, isNetworkPath, nowIso } from './util.js';
import { startClaudeTask, cancelClaudeTask, retryClaudeTask, followUpTask, deleteTask, runningCount } from './runner.js';
import { previewPutBack, putBack, taskChanges } from './changes.js';
import { ToolInputError } from './assistant-tools.js';
import { cleanFiles } from './attachments.js';
import { chooseEngine, listEngines } from './engine-list.js';
import { LOCAL_ADAPTERS } from './adapters/local.js';
import { openConsole, forgetResolved } from './local/cli.js';
import { checkAgain, createThread, deleteThread, listThreads, pinThread, rateReply, renameThread, replyingCount, sendMessage, stopThread, threadView } from './assistant.js';
import { answerCheck, cleanFolder, lineupView, resumePoint, startTeamTask, teamRunningCount, whyNoTeam } from './team.js';
import { teamSummary } from './team-summary.js';
import { checkFor } from './checks.js';
import { demoDisclosure, disclosureView, saveDisclosure, saveProjectEngines } from './disclosure.js';
import { saveGeneral, saveProject, standingView, taskStanding } from './standing.js';
import { clearRatings, forgetRatings, rateTask, rateable, ratingsFor, removeRating, undoRemove } from './ratings.js';
import { saveBilling } from './provider-rules.js';
import { searchEverything } from './search.js';
import { makeBackup, previewBackup, restoreBackup } from './backup.js';
import { checkLocalBackup, createLocalBackup, deleteLocalBackup, goBackTo, keepRecoveryPoint, localBackupsView, readLocalBackup, setLocalSchedule } from './local-backups.js';
import { backUpNow, cloudSyncBrief, cloudSyncView, deleteCloudBackups, disableCloudSync, enableCloudSync, keepThroughRestore, listCloudBackups, previewFromCloud, restoreFromCloud } from './cloud-sync.js';
import { cancelRunnerLink, pollRunnerLink, startRunnerLink } from './cloud-link.js';
import { cloudStatsView, sendStats, setCloudStats } from './cloud-stats.js';
import { listProjects, resumeSession } from './projects.js';
import { classify } from './router.js';
import { profileFor, profileView, saveProfile, usualWay } from './profiles.js';
import { listEditors, openInEditor } from './editors.js';
import { budgetOptions, createBudget, deleteBudget, listBudgets, updateBudget } from './budgets.js';
import { previewRoute } from './route-preview.js';
import { diagnostics, runDiagnostics } from './diagnostics.js';
import { monthRoutes } from './months.js';
import { periodRoutes } from './period.js';
import { buildStats, isRatingKind, listRatings, ratingById, ratingsCsv } from './stats.js';
import { previewAutomation } from './automation-preview.js';
import { automationTimeline } from './automation-timeline.js';
import { createAutomation, deleteAutomation, listAutomations, resumeAutomations, runAutomation, skipNextRun, updateAutomation } from './automations.js';
import { checkForUpdate, installUpdate, resultTold, updateView } from './updates.js';
import { stopUpdate } from './update-state.js';
import { APP_VERSION } from './version.js';
import { countOldTasks, DATA_FLOWS, RETENTION_CHOICES, applySessionPrivacy, dataInventory, eraseEverything, pruneOldData } from './privacy.js';
import { decide, decideAll, discard, finish, getReview, keepAsBranch, listReviews, removeAllCopies, reviewFile, reviewOfTask, reviewPatch } from './workspace-review.js';
import { cleanIsolation, describeOptions } from './workspaces.js';
import { confirmPassword, issueSetupCode } from './auth.js';
import { renameTag } from './tags.js';

export { SHORTCUTS } from './settings-rules.js';
import { ENGINE_CHOICES, applySettings, cleanBudget } from './settings-rules.js';

/** You were asked about a limit this run passes, and said to start it anyway (budgets.js). */
const overOk = (req) => req.body?.over_budget === true;
/** You were asked about an AI billed per use, and said yes for this once (provider-rules.js). */
const billOk = (req) => req.body?.billing_ok === true;

function localAdapter(id) {
  const a = LOCAL_ADAPTERS.find((x) => x.id === id);
  if (!a) throw new HttpError(404, 'That app isn’t supported.');
  return a;
}

const connectedRow = (adapterId) => db.prepare('SELECT * FROM integrations WHERE adapter = ? ORDER BY id LIMIT 1').get(adapterId);

/** What the add-tool screen and the sidebar need to know about an app on this computer. */
async function localView(a, { fresh = false } = {}) {
  const st = await a.status({ fresh });
  const row = connectedRow(a.id);
  return {
    id: a.id,
    name: a.name,
    vendor: a.vendor,
    account_kind: a.account,
    installed: st.installed,
    signed_in: st.signed_in, // null: couldn't be checked
    version: st.version,
    account: st.account,
    detail: st.detail,
    install: a.cli.install.text,
    install_url: a.cli.install.url,
    login: a.cli.login.text,
    login_help: a.cli.login.help,
    connected_id: row?.id ?? null,
  };
}

function getIntegration(id) {
  const row = db.prepare('SELECT * FROM integrations WHERE id = ?').get(Number(id));
  if (!row) throw new HttpError(404, 'That tool no longer exists.');
  return row;
}

function cleanName(v) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > 80) throw new HttpError(400, 'Name must be 1–80 characters.');
  return v.trim();
}

function cleanSecret(v) {
  if (typeof v !== 'string' || v.trim().length < 8 || v.length > 500) throw new HttpError(400, 'Paste the full key.');
  return v.trim();
}

async function testSecret(adapter, secret) {
  if (!adapter.test) return null;
  try {
    return await adapter.test({ secret });
  } catch (err) {
    throw new HttpError(400, err instanceof AdapterError || err.disclosure ? err.message : `Connection test failed: ${err.message}`);
  }
}

function setSecret(id, secret) {
  db.prepare('UPDATE integrations SET secret_enc = ?, secret_hint = ? WHERE id = ?').run(encrypt(secret, id), secretHint(secret), id);
}

function issueIngestToken(id) {
  const token = `acc_${randomToken(24)}`;
  db.prepare('UPDATE integrations SET ingest_hash = ? WHERE id = ?').run(sha256(token), id);
  return token;
}

export function apiRoutes(app) {
  app.get('/api/state', (req, res) => sendUnlessSame(req, res, { ...buildState(), cloud_sync: cloudSyncBrief(), standing: standingView(), disclosure: disclosureView() }));
  app.get('/api/demo', (req, res) => sendUnlessSame(req, res, { ...demoState(), disclosure: demoDisclosure() }));
  app.get('/api/stats', (req, res) => res.json(buildStats()));
  app.get('/api/demo/stats', (req, res) => res.json(demoStats()));
  monthRoutes(app); // Usage & Costs, month by month
  periodRoutes(app); // Statistics over a period, and its CSV files
  app.get('/api/demo/projects', (req, res) => res.json(demoProjects()));
  app.get('/api/catalog', (req, res) => res.json(catalog()));
  app.get('/api/engines', (req, res) => res.json(listEngines()));

  // ── Diagnostics (diagnostics.js). Neither asks an AI anything, so they cost nothing. ──
  app.get('/api/diagnostics', (req, res) => res.json(diagnostics()));
  app.post('/api/diagnostics/:key', async (req, res) => res.json(await runDiagnostics(req.params.key)));

  // ── Apps on this computer, signed in with your account ──
  app.get('/api/local', async (req, res) => {
    const fresh = req.query.fresh === '1';
    if (fresh) forgetResolved();
    res.json(await Promise.all(LOCAL_ADAPTERS.map((a) => localView(a, { fresh }))));
  });

  /** Checks the app again (after signing in or installing) and refreshes its connection. */
  app.post('/api/local/:adapter/check', async (req, res) => {
    const a = localAdapter(req.params.adapter);
    forgetResolved();
    a.forgetStatus();
    const view = await localView(a, { fresh: true });
    if (view.connected_id) {
      clearUnusable(view.connected_id); // checking again means trying it again
      await syncIntegration(view.connected_id);
      evaluateAlerts();
    }
    res.json(view);
  });

  /** Opens the app's own sign-in in a console window. It signs in with your account in the browser. */
  app.post('/api/local/:adapter/login', async (req, res) => {
    const a = localAdapter(req.params.adapter);
    const cli = a.resolve();
    if (!cli) throw new HttpError(400, `${a.name} isn’t installed yet. Install it first.`);
    a.forgetStatus();
    const opened = openConsole(cli.command, [...cli.prefix, ...a.cli.login.args], { title: `Sign in to ${a.name}` });
    res.json({ opened, command: a.cli.login.text, help: a.cli.login.help });
  });

  app.post('/api/local/:adapter/install', async (req, res) => {
    const a = localAdapter(req.params.adapter);
    const { command, args, text } = a.cli.install;
    const opened = openConsole(command, args, { title: `Installing ${a.name}` });
    res.json({ opened, command: text });
  });

  app.post('/api/integrations', async (req, res) => {
    const { adapter: adapterId, name, secret, budget_usd } = req.body ?? {};
    const adapter = typeof adapterId === 'string' && Object.hasOwn(adapters, adapterId) ? adapters[adapterId] : null;
    if (!adapter || adapter.kind === 'builtin') throw new HttpError(400, 'Choose a tool from the list.');
    if (adapter.kind === 'local' && connectedRow(adapter.id)) throw new HttpError(409, `${adapter.name} is already connected. It’s in the sidebar.`);
    const clean = { name: cleanName(name ?? adapter.name), budget: cleanBudget(budget_usd) };
    let key = null;
    let test = null;
    if (adapter.credential) {
      key = cleanSecret(secret);
      test = await testSecret(adapter, key);
    }
    const id = tx(() => {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO integrations(adapter, name, budget_usd, status, created_at) VALUES(?, ?, ?, ?, ?)')
        .run(adapter.id, clean.name, clean.budget, adapter.sync ? 'pending' : 'tracked', nowIso());
      const newId = Number(lastInsertRowid);
      if (key) setSecret(newId, key);
      return newId;
    });
    // Local apps report on their own; they don't take task reports from scripts, so they get no ingest token.
    const ingestToken = adapter.kind === 'local' ? null : issueIngestToken(id);
    addEvent(id, 'connection', `${clean.name} was added`);
    let sync = null;
    if (adapter.sync) sync = await syncIntegration(id);
    evaluateAlerts();
    refreshSummary().catch((err) => console.error('[acc] summary:', err));
    res.status(201).json({ id, ingest_token: ingestToken, test, status: sync?.status ?? null });
  });

  app.patch('/api/integrations/:id', async (req, res) => {
    const row = getIntegration(req.params.id);
    const body = req.body ?? {};
    if ('name' in body) db.prepare('UPDATE integrations SET name = ? WHERE id = ?').run(cleanName(body.name), row.id);
    if ('budget_usd' in body) db.prepare('UPDATE integrations SET budget_usd = ? WHERE id = ?').run(cleanBudget(body.budget_usd), row.id);
    if ('enabled' in body) db.prepare('UPDATE integrations SET enabled = ? WHERE id = ?').run(body.enabled ? 1 : 0, row.id);
    if ('secret' in body) {
      const adapter = adapters[row.adapter];
      if (!adapter?.credential) throw new HttpError(400, 'This tool does not use a key.');
      const key = cleanSecret(body.secret);
      await testSecret(adapter, key);
      setSecret(row.id, key);
      await syncIntegration(row.id);
    }
    evaluateAlerts();
    res.json({ ok: true });
  });

  app.delete('/api/integrations/:id', (req, res) => {
    const row = getIntegration(req.params.id);
    db.prepare('DELETE FROM integrations WHERE id = ?').run(row.id);
    refreshSummary().catch((err) => console.error('[acc] summary:', err));
    res.json({ ok: true });
  });

  app.post('/api/integrations/:id/sync', async (req, res) => {
    const row = getIntegration(req.params.id);
    const result = await syncIntegration(row.id);
    evaluateAlerts();
    res.json(result);
  });

  app.post('/api/integrations/:id/ingest-token', (req, res) => {
    const row = getIntegration(req.params.id);
    res.json({ ingest_token: issueIngestToken(row.id) });
  });

  app.post('/api/integrations/:id/manual-usage', (req, res) => {
    const row = getIntegration(req.params.id);
    const u = parseUsage(req.body ?? {}, 0);
    if ([u.input_tokens, u.output_tokens, u.requests, u.cost_usd].every((v) => v == null))
      throw new HttpError(400, 'Enter at least one of tokens, requests or cost.');
    upsertUsage(row.id, u, 'manual');
    evaluateAlerts();
    res.json({ ok: true });
  });

  // Snoozed alerts are left alone by Mark all read and Clear read, so they come back as they were.
  const AWAKE = '(snoozed_until IS NULL OR snoozed_until <= ?)';
  app.post('/api/notifications/read-all', (req, res) => {
    db.prepare(`UPDATE notifications SET read = 1 WHERE read = 0 AND ${AWAKE}`).run(nowIso());
    res.json({ ok: true });
  });

  // One alert, or `ids` for the same problem's earlier ones too (alert-list.js).
  app.post('/api/notifications/:id/snooze', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(404, 'Alert not found.');
    res.json(snoozeAlerts({ ids: req.body?.ids ?? [Number(req.params.id)], until: req.body?.until }));
  });
  /** Marks alerts read or unread: { ids, read }, or { task, read } for the ones about a task you opened. */
  app.post('/api/notifications/mark', (req, res) => res.json({ ok: true, changed: markAlerts(req.body ?? {}) }));
  /** Every alert kept, with those you cleared or snoozed: ?before=<id>&limit= */
  app.get('/api/notifications/history', (req, res) => res.json(alertHistory(req.query)));

  /** Brings every snoozed alert back now. */
  app.post('/api/notifications/wake', (req, res) => {
    res.json({ ok: true, woken: Number(db.prepare('UPDATE notifications SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL').run().changes) });
  });

  /**
   * Clears the alerts you've already read from the list; unread ones stay. They're hidden rather than deleted, so an
   * alert that's raised once per month or per run (a budget warning, say) doesn't come back as new.
   */
  app.delete('/api/notifications/read', (req, res) => {
    res.json({ ok: true, removed: Number(db.prepare(`UPDATE notifications SET cleared = 1 WHERE read = 1 AND cleared IS NULL AND ${AWAKE}`).run(nowIso()).changes) });
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.put('/api/settings', (req, res) => {
    const body = req.body ?? {};
    const s = getSettings();
    const { resume, privacyChanged } = applySettings(s, body);
    setRaw('settings', s);
    if ('ratings_steer' in body) forgetRatings(); // routing picks up the change at once
    if (resume) resumeAutomations();
    if (body.desktop && typeof globalThis.accApplyDesktopSettings === 'function') globalThis.accApplyDesktopSettings(s.desktop);
    if (privacyChanged) {
      applySessionPrivacy(s.privacy);
      if (s.privacy.retention_days) pruneOldData(s.privacy.retention_days);
    }
    if ('summary_key' in body) {
      if (body.summary_key) {
        const key = cleanSecret(body.summary_key);
        setRaw('summary_key_enc', encrypt(key, SUMMARY_KEY_AAD));
        setRaw('summary_key_hint', secretHint(key));
      } else {
        setRaw('summary_key_enc', undefined);
        setRaw('summary_key_hint', undefined);
      }
    }
    evaluateAlerts();
    res.json(publicSettings());
  });

  // ── Standing instructions (standing.js): one text for everything, one per project folder. An empty text removes it. ──
  app.put('/api/standing', (req, res) => res.json(saveGeneral(req.body?.text)));
  app.put('/api/standing/project', (req, res) => res.json(saveProject(req.body?.folder, req.body?.text)));

  // ── What leaves this computer (disclosure.js): the AIs you allow, local-only mode, and the notices you've seen. ──
  app.put('/api/disclosure', (req, res) => {
    const view = saveDisclosure(req.body);
    // The summary changes hands at once: built by rules in local-only mode, and by an AI once that's allowed.
    if (['local_only', 'allowed', 'seen'].some((k) => k in req.body)) refreshSummary().catch((err) => console.error('[acc] summary:', err));
    res.json(view);
  });
  app.put('/api/disclosure/project', (req, res) => res.json(saveProjectEngines(req.body?.folder, req.body?.engines)));

  app.post('/api/summary/refresh', async (req, res) => res.json(await refreshSummary({ byYou: true, billingAgreed: billOk(req) })));
  /** Which AIs billed per use you've said yes to: { engine, ok }, or { summary } for the one written by itself. */
  app.put('/api/billing', (req, res) => {
    const view = saveBilling(req.body);
    if ('summary' in (req.body ?? {})) refreshSummary().catch((err) => console.error('[acc] summary:', err));
    res.json(view);
  });

  // ── Automations ──
  app.get('/api/automations', (req, res) => res.json(listAutomations()));
  app.post('/api/automations', (req, res) => res.status(201).json(createAutomation(req.body ?? {})));
  app.patch('/api/automations/:id', (req, res) => res.json(updateAutomation(req.params.id, req.body ?? {})));
  app.delete('/api/automations/:id', (req, res) => {
    deleteAutomation(req.params.id);
    res.json({ ok: true });
  });
  /** What an automation would do if you saved it like this: checks and upcoming times. Saves nothing and asks no AI. */
  app.post('/api/automations/preview', (req, res) => res.json(previewAutomation(req.body ?? {})));
  /** Its runs, and the times it didn't run with why, newest first; `before` (an entry's `at`) gets older ones. */
  app.get('/api/automations/:id/timeline', (req, res) => res.json(automationTimeline(req.params.id, { before: req.query.before })));
  app.post('/api/automations/:id/run', once, (req, res) => res.json(runAutomation(req.params.id, { values: req.body?.values ?? null, agreed: overOk(req), billingAgreed: billOk(req) })));
  // ── Limits (budgets.js) ──
  app.get('/api/budgets', (req, res) => res.json({ budgets: listBudgets(), options: budgetOptions(), warn: getSettings().budget_warn }));
  app.post('/api/budgets', (req, res) => res.status(201).json(createBudget(req.body)));
  app.patch('/api/budgets/:id', (req, res) => res.json(updateBudget(req.params.id, req.body)));
  app.delete('/api/budgets/:id', (req, res) => res.json(deleteBudget(req.params.id)));
  app.post('/api/automations/:id/skip', (req, res) => res.json(skipNextRun(req.params.id, { undo: req.body?.undo === true })));

  // ── Your data ──
  app.get('/api/privacy', (req, res) => res.json({ ...dataInventory(), flows: DATA_FLOWS, retention_choices: RETENTION_CHOICES, settings: getSettings().privacy, desktop_app: Boolean(globalThis.accDesktop) }));
  // How many finished tasks a clean-up choice would delete now, for its question.
  app.get('/api/privacy/old-work', (req, res) => res.json({ tasks: countOldTasks(Number(req.query.days)) }));
  app.post('/api/privacy/open-folder', async (req, res) => {
    if (typeof globalThis.accOpenDataFolder !== 'function') throw new HttpError(501, 'Open the folder from your file manager.');
    await globalThis.accOpenDataFolder();
    res.json({ ok: true });
  });
  /** The desktop app opens the notices Chromium came with. Which file is fixed there; a request can't name one. */
  app.post('/api/desktop/chromium-licenses', async (req, res) => {
    if (typeof globalThis.accOpenChromiumLicenses !== 'function') throw new HttpError(400, 'Chromium’s notices come with the desktop app, in LICENSES.chromium.html.');
    try {
      await globalThis.accOpenChromiumLicenses();
    } catch (err) {
      throw new HttpError(404, err.message);
    }
    res.json({ ok: true });
  });
  /** A running task writes to its own row, which erasing or restoring would take away or give to another task. */
  const notWhileRunning = (what) => {
    const busy = runningCount() + teamRunningCount();
    if (busy) throw new HttpError(409, `${busy} task${busy === 1 ? ' is' : 's are'} running. Cancel ${busy === 1 ? 'it' : 'them'} first, then ${what}.`);
  };
  /** Erases everything after checking your password again. The app then starts over with a new setup code. */
  app.post('/api/privacy/erase', async (req, res) => {
    const { password, confirm } = req.body ?? {};
    if (confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
    await confirmPassword(req.user, password);
    notWhileRunning('erase');
    await removeAllCopies(); // separate copies have an entry in your repositories
    const { left } = eraseEverything();
    res.setHeader('Set-Cookie', 'acc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    res.json({ ok: true, setup_code: issueSetupCode(), left });
  });

  // ── Updates ──
  app.get('/api/update', (req, res) => res.json(updateView()));
  app.post('/api/update/check', async (req, res) => {
    await checkForUpdate({ force: true });
    res.json(updateView());
  });
  app.post('/api/update/install', async (req, res) => res.json(await installUpdate({ busy: runningCount() + teamRunningCount(), replying: replyingCount() })));
  /** Stops the download. The install request then answers that it was stopped. */
  app.post('/api/update/stop', (req, res) => {
    stopUpdate();
    res.json(updateView());
  });
  app.post('/api/update/told', (req, res) => {
    resultTold();
    res.json({ ok: true });
  });

  // ── Backups ──
  // Downloading a copy of everything and replacing everything both ask for your password again (a session alone isn't
  // enough); wrong ones count toward the account's lockout like at sign-in.
  const checkPassword = confirmPassword;
  app.post('/api/backup', async (req, res) => {
    await checkPassword(req.user, req.body?.password);
    const b = makeBackup(APP_VERSION);
    res.setHeader('Content-Disposition', `attachment; filename="RunFex-backup-${b.exported_at.slice(0, 10)}.json"`);
    res.json(b);
  });
  const afterRestore = () => {
    evaluateAlerts();
    // Tools that read their data again on their own catch up now instead of on the next tick.
    for (const r of db.prepare('SELECT id, adapter FROM integrations WHERE enabled = 1').all()) {
      if (adapters[r.adapter]?.kind === 'local') syncIntegration(r.id).catch(() => {});
    }
  };
  app.post('/api/restore', async (req, res) => {
    const { password, backup } = req.body ?? {};
    await checkPassword(req.user, password);
    const counts = restoreHere(backup);
    res.json({ ok: true, ...counts });
  });
  /** Before anything is replaced: no work running, a backup this version can read, and an exact copy of what's here. */
  const beforeReplace = (backup) => {
    notWhileRunning('restore');
    const p = previewBackup(backup);
    if (!p.compatible) throw new HttpError(400, p.problem);
    keepRecoveryPoint('before-restore');
  };
  const restoreHere = (backup) => {
    beforeReplace(backup);
    const counts = restoreBackup(backup, { keep: keepThroughRestore() });
    afterRestore();
    return counts;
  };
  app.post('/api/restore/preview', (req, res) => res.json(previewBackup(req.body?.backup)));

  // ── Backups on this computer (local-backups.js) ──
  app.get('/api/local-backups', (req, res) => res.json(localBackupsView()));
  app.post('/api/local-backups/create', (req, res) => {
    const id = createLocalBackup();
    res.json({ id, ...localBackupsView() });
  });
  app.put('/api/local-backups/schedule', (req, res) => {
    setLocalSchedule(req.body ?? {});
    res.json(localBackupsView());
  });
  app.post('/api/local-backups/check', (req, res) => {
    const check = checkLocalBackup(req.body?.id);
    res.json({ check, ...localBackupsView() });
  });
  app.post('/api/local-backups/preview', (req, res) => res.json(previewBackup(readLocalBackup(req.body?.id))));
  app.post('/api/local-backups/restore', async (req, res) => {
    await checkPassword(req.user, req.body?.password);
    const counts = restoreHere(readLocalBackup(req.body?.id));
    res.json({ ok: true, ...counts });
  });
  app.post('/api/local-backups/delete', async (req, res) => {
    await checkPassword(req.user, req.body?.password);
    deleteLocalBackup(req.body?.id);
    res.json(localBackupsView());
  });
  // Going back to a recovery point waits for the next start: the database can't be swapped while it's in use.
  app.post('/api/local-backups/go-back', async (req, res) => {
    if (req.body?.id !== null) await checkPassword(req.user, req.body?.password);
    goBackTo(req.body?.id ?? null);
    res.json(localBackupsView());
  });

  // ── Connecting the Cloud Runner by signing in with Google (cloud-link.js) ──
  app.post('/api/cloud-runner/link/start', (req, res) => res.json(startRunnerLink(req, { runner: req.body?.runner, device: req.body?.device })));
  app.post('/api/cloud-runner/link/poll', (req, res) => res.json(pollRunnerLink(req.body?.flow)));
  app.post('/api/cloud-runner/link/cancel', (req, res) => {
    cancelRunnerLink(req.body?.flow);
    res.json({ ok: true });
  });

  // ── Cloud sync (cloud-sync.js): an encrypted copy of your data in your Cloud Runner ──
  // The card also shows usage stats on the runner's page (cloud-stats.js), so every answer carries both.
  const syncView = () => ({ ...cloudSyncView(), stats: cloudStatsView() });
  app.get('/api/cloud-sync', (req, res) => res.json(syncView()));
  // Turning it on sends out a copy of everything, so like downloading a backup it asks for your password again.
  app.post('/api/cloud-sync/enable', async (req, res) => {
    await checkPassword(req.user, req.body?.password);
    await enableCloudSync({ passphrase: req.body?.passphrase, device: req.body?.device, newPassphrase: req.body?.new_passphrase === true });
    res.json(syncView());
  });
  app.post('/api/cloud-sync/disable', (req, res) => {
    disableCloudSync();
    res.json(syncView());
  });
  app.post('/api/cloud-sync/upload', async (req, res) => {
    await backUpNow({ force: true });
    res.json(syncView());
  });
  app.get('/api/cloud-sync/backups', async (req, res) => res.json({ backups: await listCloudBackups() }));
  app.post('/api/cloud-sync/preview', async (req, res) => res.json(await previewFromCloud({ id: req.body?.id, passphrase: req.body?.passphrase })));
  // Deleting the cloud copies can't be undone, so like restoring it asks for your password again.
  app.post('/api/cloud-sync/delete', async (req, res) => {
    await checkPassword(req.user, req.body?.password);
    res.json({ ...(await deleteCloudBackups()), ...syncView() });
  });
  app.post('/api/cloud-sync/restore', async (req, res) => {
    const { password, id, passphrase, keep_syncing } = req.body ?? {};
    await checkPassword(req.user, password);
    const counts = await restoreFromCloud({ id, passphrase, keepSyncing: keep_syncing !== false, beforeReplace });
    afterRestore();
    res.json({ ok: true, ...counts, cloud_sync: syncView() });
  });
  // Usage stats on the runner's page: on or off, and send them now.
  app.post('/api/cloud-stats', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Say whether to send usage stats: enabled true or false.');
    const { removed } = await setCloudStats(req.body.enabled);
    res.json({ ...syncView(), removed });
  });
  app.post('/api/cloud-stats/send', async (req, res) => {
    await sendStats({ force: true });
    res.json(syncView());
  });

  // ── Tasks ──
  /** Pins a task (listed first on Tasks, kept by the retention clean-up) or unpins it. */
  app.put('/api/tasks/:id/pin', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    if (typeof req.body?.pinned !== 'boolean') throw new HttpError(400, 'Say whether to pin it.');
    const n = db.prepare('UPDATE tasks SET pinned = ? WHERE id = ?').run(req.body.pinned ? 1 : null, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, pinned: req.body.pinned });
  });
  /** Your own note on a task: kept here, searched on Tasks, never sent to an AI. Empty removes it. */
  app.put('/api/tasks/:id/note', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    const note = req.body?.note;
    if (typeof note !== 'string') throw new HttpError(400, 'A note is text.');
    if (note.length > NOTE_MAX) throw new HttpError(400, `Keep a note under ${NOTE_MAX.toLocaleString('en-US')} characters.`);
    const text = note.replace(/\r\n?/g, '\n').trim() || null;
    const n = db.prepare('UPDATE tasks SET note = ? WHERE id = ?').run(text, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, note: text });
  });
  // Your tags on a task (util.js cleanTags). Like notes, never part of what an AI reads.
  app.put('/api/tasks/:id/tags', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    const tags = cleanTags(req.body?.tags);
    const n = db.prepare('UPDATE tasks SET tags = ? WHERE id = ?').run(tags.length ? JSON.stringify(tags) : null, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, tags });
  });
  // Rename a tag on every task that has it ({ from, to }), or take it off them all ({ from, to: null }).
  app.post('/api/tags/rename', (req, res) => res.json(renameTag(req.body?.from, req.body?.to ?? null)));
  /**
   * A reminder about a task: an alert at that time (in the next year), or null to remove it. Checked every minute
   * while the app runs; one that came due while it was closed is sent when it next starts.
   */
  app.put('/api/tasks/:id/remind', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    const at = req.body?.at;
    let iso = null;
    if (at !== null) {
      const ms = typeof at === 'string' && at.length <= 40 ? Date.parse(at) : NaN;
      if (!Number.isFinite(ms)) throw new HttpError(400, 'Choose a date and time.');
      if (ms <= Date.now() + 30_000) throw new HttpError(400, 'Choose a time that hasn’t passed yet.');
      if (ms > Date.now() + 366 * 86_400_000) throw new HttpError(400, 'Choose a time within the next year.');
      iso = new Date(ms).toISOString();
    }
    const n = db.prepare('UPDATE tasks SET remind_at = ? WHERE id = ?').run(iso, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, remind_at: iso });
  });
  /**
   * All your tasks, a page at a time (history.js): group, status, q, ai, tool, folder, tag, rated, automation, changed, remind,
   * from, to, sort, limit, cursor. With `about=1`, also how many each group has and what there is to filter by.
   */
  app.get('/api/tasks', (req, res) => {
    res.json({ ...listHistory(req.query), ...(req.query.about === '1' ? { counts: historyCounts(), choices: historyChoices() } : {}) });
  });
  app.get('/api/tasks/:id', (req, res) => {
    const t = db.prepare('SELECT id, external_id, kind, description, result, detail, runner, status, outcome, error, changes, category, standing FROM tasks WHERE id = ?').get(Number(req.params.id));
    if (!t) throw new HttpError(404, 'That task no longer exists.');
    const progress = db.prepare('SELECT at, progress FROM task_progress WHERE task_id = ? ORDER BY at').all(t.id);
    let detail = null;
    try {
      detail = t.detail ? JSON.parse(t.detail) : null;
    } catch {
      detail = null;
    }
    res.json({ id: t.id, task: taskById(t.id), description: t.description, result: t.result, detail, progress, changes: taskChanges(t.id), review: reviewOfTask(t.id, { full: true }), standing: taskStanding(t.standing), rateable: rateable(t), ratings: ratingsFor(t.id), team_summary: teamSummary(t, { resume: resumePoint(t) }) });
  });
  /**
   * Good (1), Not good (-1) or clear (0) for one AI's part of a task: its result, an Ask all answer, or in an AI team
   * its plan, work, review or diagnosis. Not good can say why (ratings.js).
   */
  app.post('/api/tasks/:id/rate', (req, res) => {
    const b = req.body ?? {};
    const part = b.part == null ? undefined : typeof b.part === 'string' ? b.part : '';
    res.json(rateTask(req.params.id, { part, engine: typeof b.engine === 'string' ? b.engine : '', value: Number(b.value), reason: b.reason ?? null }));
  });
  /** Clears every rating you've given (Statistics). Automatic goes back to choosing without them. */
  app.delete('/api/ratings', (req, res) => res.json({ ok: true, cleared: clearRatings() }));
  /** The list's filters, each checked: one of your AIs, Good or Not good, a kind of work. */
  const ratingFilters = (q) => {
    const engine = q.engine ?? null;
    if (engine != null && (typeof engine !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(engine))) throw new HttpError(400, 'That isn’t one of your AIs.');
    const value = q.value ?? null;
    if (value != null && value !== 'good' && value !== 'poor') throw new HttpError(400, 'Show Good or Not good ratings.');
    const kind = q.kind ?? null;
    if (kind != null && !isRatingKind(kind)) throw new HttpError(400, 'That isn’t a kind of work.');
    return { engine, value, kind };
  };
  app.get('/api/ratings', (req, res) => {
    res.json(listRatings({ ...ratingFilters(req.query), offset: req.query.offset, limit: req.query.limit }));
  });
  /** Your ratings as a spreadsheet file (CSV), with the same filters. */
  app.get('/api/ratings/export', (req, res) => {
    const csv = ratingsCsv(ratingFilters(req.query));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="RunFex-ratings-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${csv}`);
  });
  app.delete('/api/ratings/:id', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a rating.');
    const undo = removeRating(req.params.id);
    if (!undo) throw new HttpError(404, 'That rating was already removed.');
    res.json({ ok: true, undo });
  });
  /** Puts back a rating you just removed (within 10 minutes, once). */
  app.post('/api/ratings/undo', (req, res) => {
    const id = undoRemove(req.body?.token);
    res.json({ ok: true, rating: ratingById(id) });
  });
  /** Search inside results, AI team and Ask all outputs, conversations, changed files and automations (search.js). */
  app.get('/api/search', (req, res) => {
    res.json(searchEverything(typeof req.query.q === 'string' ? req.query.q : ''));
  });
  app.delete('/api/tasks/:id', (req, res) => res.json(deleteTask(req.params.id)));

  /** A folder being typed in a form, once it's one a task could work in; null before that. */
  const usableFolder = (v) => {
    try {
      return typeof v === 'string' && v.trim() ? cleanFolder(v) : null;
    } catch {
      return null;
    }
  };

  // ── Projects and resuming sessions (projects.js) ──
  app.get('/api/projects', (req, res) => res.json(listProjects()));
  /** What you usually want in a folder (profiles.js), for its card and the forms. */
  app.get('/api/projects/profile', (req, res) => {
    const folder = typeof req.query.folder === 'string' ? req.query.folder.trim() : '';
    // Also for a folder that's gone, so its settings can still be removed.
    res.json(folder && !isNetworkPath(folder) ? profileView(usableFolder(folder) ?? folder) : { profile: null, check: null });
  });
  app.put('/api/projects/profile', (req, res) => res.json(saveProfile(req.body ?? {})));
  /** The editors RunFex knows, and which are installed here (editors.js). */
  app.get('/api/editors', (req, res) => res.json(listEditors()));
  /** The desktop app opens a project's folder in File Explorer: only the folder of a project that's listed. */
  app.post('/api/projects/open-folder', async (req, res) => {
    if (typeof globalThis.accOpenFolder !== 'function') throw new HttpError(501, 'Open the folder from your file manager.');
    const p = typeof req.body?.folder === 'string' && req.body.folder ? listProjects().projects.find((x) => x.folder === req.body.folder) : null;
    if (!p) throw new HttpError(404, 'That project isn’t listed any more.');
    if (!p.exists) throw new HttpError(404, 'That folder no longer exists.');
    try {
      await globalThis.accOpenFolder(p.folder);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    res.json({ ok: true });
  });
  /** Opens a project's folder in the editor chosen for it. A request can't name a program. */
  app.post('/api/projects/open-editor', async (req, res) => {
    const dir = cleanFolder(req.body?.folder);
    if (!dir) throw new HttpError(400, 'Choose the project’s folder.');
    res.json(await openInEditor(profileFor(dir)?.editor, dir));
  });
  /** Opens a session again in its own app and folder, continuing it. */
  app.post('/api/sessions/:id/resume', (req, res) => res.json(resumeSession(req.params.id)));
  /** What putting back all of a task's changes would do now, without doing it. */
  app.get('/api/tasks/:id/put-back', (req, res) => res.json(previewPutBack(req.params.id)));
  /** Puts back what a task changed in its folder: all of it, or the files listed (changes.js). */
  app.post('/api/tasks/:id/put-back', (req, res) => res.json(putBack(req.params.id, { paths: req.body?.paths ?? null })));
  /** The desktop app opens the folder a task worked in, in File Explorer. */
  app.post('/api/tasks/:id/open-folder', async (req, res) => {
    if (typeof globalThis.accOpenFolder !== 'function') throw new HttpError(501, 'Open the folder from your file manager.');
    const t = db.prepare('SELECT detail FROM tasks WHERE id = ?').get(Number(req.params.id));
    if (!t) throw new HttpError(404, 'That task no longer exists.');
    let folder = null;
    try {
      folder = JSON.parse(t.detail ?? 'null')?.folder ?? null;
    } catch {
      folder = null;
    }
    if (typeof folder !== 'string' || !folder) throw new HttpError(404, 'This task didn’t work in a folder.');
    try {
      await globalThis.accOpenFolder(folder);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    res.json({ ok: true });
  });

  // ── AI team ──
  app.get('/api/team', (req, res) => {
    const lineup = lineupView({ folder: req.query.folder === '1', dir: usableFolder(req.query.dir), isolation: req.query.isolation === undefined ? usualWay(usableFolder(req.query.dir), { team: true }) : cleanIsolation(req.query.isolation), text: typeof req.query.text === 'string' && req.query.text.trim() ? req.query.text.slice(0, 4000) : null });
    res.json({ lineup, why: lineup ? null : whyNoTeam({ folder: req.query.folder === '1', dir: usableFolder(req.query.dir) }) });
  });

  /** Where a request would go, for the live hint under the command bar. Costs nothing: no AI is asked. */
  app.post('/api/route', (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 4000) : '';
    if (!text.trim()) return res.json(null);
    const kind = classify(text);
    if (req.body?.mode === 'team') return res.json({ ...kind, lineup: lineupView({ text }) });
    const engine = req.body?.engine ?? null;
    if (engine != null && !ENGINE_CHOICES.includes(engine)) throw new HttpError(400, 'Choose one of the listed AIs.');
    res.json(previewRoute(text, { engine, folder: typeof req.body?.folder === 'string' ? req.body.folder.trim() : null, isolation: req.body?.isolation }));
  });
  app.post('/api/team-tasks', once, (req, res) => {
    // `check`: the folder's check command (remembered for it); absent runs the one saved for the folder, if any.
    const check = typeof req.body?.check === 'string' ? req.body.check : undefined;
    const t = startTeamTask({ goal: req.body?.goal, folder: req.body?.folder || null, mode: req.body?.mode ?? 'team', check, isolation: req.body?.isolation, includeChanges: req.body?.include_changes !== false, agreed: overOk(req), billingAgreed: billOk(req) });
    res.status(201).json({ id: t.id, status: t.status, lineup: t.lineup, mode: t.mode });
  });
  // ── Separate copies and their review (workspaces.js, workspace-review.js) ──
  /** How a task may work in a folder, which ways are possible there, and what isn't committed. */
  app.post('/api/workspaces/options', async (req, res) => {
    const dir = cleanFolder(req.body?.folder);
    if (!dir) throw new HttpError(400, 'Choose a folder first.');
    res.json({ ...(await describeOptions(dir, { team: req.body?.team === true })), usual: usualWay(dir, { team: req.body?.team === true }) ?? 'direct' });
  });
  app.get('/api/workspaces', (req, res) => res.json(listReviews()));
  app.get('/api/workspaces/:id', async (req, res) => res.json(await getReview(req.params.id)));
  app.get('/api/workspaces/:id/file', async (req, res) => res.json(await reviewFile(req.params.id, req.query.path, req.query.side ?? null)));
  app.post('/api/workspaces/:id/decide', async (req, res) => res.json(await decide(req.params.id, req.body ?? {})));
  app.post('/api/workspaces/:id/decide-all', async (req, res) => res.json(await decideAll(req.params.id, req.body ?? {})));
  app.post('/api/workspaces/:id/branch', async (req, res) => res.json(await keepAsBranch(req.params.id)));
  app.get('/api/workspaces/:id/patch', async (req, res) => {
    const p = await reviewPatch(req.params.id);
    res.setHeader('Content-Type', 'text/x-patch; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${p.name}"`);
    res.send(p.text);
  });
  app.post('/api/workspaces/:id/discard', async (req, res) => res.json(await discard(req.params.id, { confirm: req.body?.confirm === true })));
  app.post('/api/workspaces/:id/finish', async (req, res) => res.json(await finish(req.params.id, { confirm: req.body?.confirm === true })));
  app.post('/api/workspaces/:id/open-folder', async (req, res) => {
    if (typeof globalThis.accOpenFolder !== 'function') throw new HttpError(501, 'Open the folder from your file manager.');
    const { copy } = await getReview(req.params.id);
    if (!copy) throw new HttpError(404, 'The separate copy isn’t there any more.');
    try {
      await globalThis.accOpenFolder(copy);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    res.json({ ok: true });
  });
  /** The check command remembered for a folder, to fill in the AI team form. */
  app.get('/api/check', (req, res) => {
    const folder = typeof req.query.folder === 'string' && req.query.folder.trim() ? req.query.folder : null;
    let dir = null;
    try {
      dir = folder ? cleanFolder(folder) : null;
    } catch {
      dir = null; // not a usable folder (yet): nothing saved for it
    }
    res.json({ command: dir ? checkFor(dir) : null });
  });
  /** Your answer when an AI team's check waits for your OK, because the AI changed what the command runs. */
  app.post('/api/tasks/:id/check', (req, res) => res.json(answerCheck(req.params.id, req.body?.run === true)));
  /** The desktop app sets globalThis.accPickFolder to show a native folder picker. */
  app.post('/api/pick-folder', async (req, res) => {
    if (typeof globalThis.accPickFolder !== 'function') throw new HttpError(501, 'Type or paste the folder’s full path.');
    res.json({ path: (await globalThis.accPickFolder()) ?? null });
  });

  app.post('/api/claude-tasks', once, (req, res) => {
    const { name, instructions, folder, engine = null } = req.body ?? {};
    if (engine != null && !ENGINE_CHOICES.includes(engine)) throw new HttpError(400, 'Choose one of the listed AIs.');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new HttpError(400, 'Give the task a name of 1–80 characters.');
    if (typeof instructions !== 'string' || !instructions.trim() || instructions.length > 2000) throw new HttpError(400, 'Write the instructions, up to 2,000 characters.');
    const t = startClaudeTask({ name: name.trim(), instructions: instructions.trim(), folder: folder || null, engine: engine ?? undefined, isolation: req.body?.isolation, includeChanges: req.body?.include_changes !== false, agreed: overOk(req), billingAgreed: billOk(req) });
    res.status(201).json({ id: t.id, status: t.status, runner: t.runner });
  });

  const control = (fn) => (req, res) => {
    try {
      res.json(fn(Number(req.params.id)));
    } catch (err) {
      if (err instanceof ToolInputError) throw new HttpError(400, err.message);
      throw err;
    }
  };
  app.post('/api/tasks/:id/cancel', control(cancelClaudeTask));
  app.post('/api/tasks/:id/retry', once, (req, res) => {
    const engine = req.body?.engine ?? null;
    if (engine != null && !ENGINE_CHOICES.includes(engine)) throw new HttpError(400, 'Choose one of the listed AIs.');
    try {
      res.json(retryClaudeTask(Number(req.params.id), { engine, resume: req.body?.resume === true, agreed: overOk(req), billingAgreed: billOk(req) }));
    } catch (err) {
      if (err instanceof ToolInputError) throw new HttpError(400, err.message);
      throw err;
    }
  });
  app.post('/api/tasks/:id/follow-up', once, (req, res) => {
    const engine = req.body?.engine ?? null;
    if (engine != null && (engine === 'auto' || !ENGINE_CHOICES.includes(engine))) throw new HttpError(400, 'Choose one of the AIs that answered.');
    try {
      res.status(201).json(followUpTask(Number(req.params.id), req.body?.text, { engine, agreed: overOk(req), billingAgreed: billOk(req) }));
    } catch (err) {
      if (err instanceof ToolInputError) throw new HttpError(400, err.message);
      throw err;
    }
  });

  // ── Assistant ──
  app.get('/api/assistant/threads', (req, res) => res.json(listThreads()));
  app.post('/api/assistant/threads', (req, res) => res.status(201).json(createThread()));
  app.get('/api/assistant/threads/:id', (req, res) => res.json(threadView(req.params.id)));
  app.patch('/api/assistant/threads/:id', (req, res) => {
    if (req.body?.pinned !== undefined) return res.json(pinThread(req.params.id, req.body.pinned));
    res.json(renameThread(req.params.id, req.body?.title));
  });
  app.delete('/api/assistant/threads/:id', (req, res) => {
    deleteThread(req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/assistant/threads/:id/stop', (req, res) => {
    stopThread(req.params.id);
    res.json({ ok: true });
  });
  /** Good / Not good on the reply to one of your messages; `turn` counts your messages from 0 (assistant.js). */
  app.post('/api/assistant/threads/:id/rate', (req, res) => {
    const b = req.body ?? {};
    const turn = typeof b.turn === 'number' ? b.turn : typeof b.turn === 'string' && /^\d{1,6}$/.test(b.turn) ? Number(b.turn) : NaN;
    res.json(rateReply(req.params.id, { turn, value: Number(b.value), reason: b.reason ?? null }));
  });
  /** A message with any text files attached to it, or `again`: your last message once more, to the other AI in `engine`. */
  app.post('/api/assistant/threads/:id/messages', async (req, res) => {
    const again = req.body?.again === true;
    const text = again ? '' : req.body?.text;
    if (!again && (typeof text !== 'string' || !text.trim())) throw new HttpError(400, 'Type a message first.');
    if (text.length > 8000) throw new HttpError(400, 'Keep messages under 8,000 characters.');
    const files = again ? [] : cleanFiles(req.body?.files);
    threadView(req.params.id); // 404 before streaming starts
    const engine = req.body?.engine;
    if (engine != null && !ENGINE_CHOICES.includes(engine)) throw new HttpError(400, 'Choose one of the listed assistants.');
    if (again) checkAgain(req.params.id, engine);
    chooseEngine(engine ?? undefined); // a readable error before streaming starts when nothing is ready
    res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const emit = (ev) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(ev)}\n`);
    };
    try {
      await sendMessage(req.params.id, text.trim(), emit, { engine: engine ?? undefined, files, again, billingAgreed: billOk(req) });
    } catch (err) {
      // Nothing was sent: the page asks, and sends it again on a yes.
      if (err.billing) emit({ type: 'billing', ...err.billing });
      else emit({ type: 'error', message: err instanceof HttpError ? err.message : 'Something went wrong on the server.', unsent: again ? undefined : text });
      if (!(err instanceof HttpError)) console.error('[acc] assistant:', err);
    }
    res.end();
  });
}

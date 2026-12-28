/**
 * Cloud sync, in Settings: an encrypted copy of your data in your Cloud Runner (server/cloud-sync.js), and bringing one
 * back.
 */
import { $, glide, toast } from '../core/dom.js';
import { esc, fmtBytes, rel, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { hasPassword, ownerField } from './parts.js';

const copies = (n) => `${n} ${n === 1 ? 'copy' : 'copies'}`;
const REFUSED_KEY = /refused the access key/;
/** "in 3m", or "in a moment" when it's due within the minute. */
export const dueIn = (iso) => (iso && Date.parse(iso) - Date.now() >= 60_000 ? rel(iso) : 'in a moment');
/** The card says when RunFex tries again, so a message that already promises it loses that line. */
const plainError = (msg) => String(msg ?? '').replace(/\s*(?:Meridian|RunFex) tries again shortly\.$/, '');

/**
 * Where cloud sync stands, in a few words: from the card's view, or from /api/state's brief for the status bar. The
 * tone is busy, ok, pending, retry (a failure that may pass by itself) or warn (one that needs you). Null when it's off.
 */
export function syncStanding(c) {
  if (!c?.enabled) return null;
  const err = 'error' in c ? c.error : c.last_error ? { retrying: c.retrying, alerted: c.alerted, signin: REFUSED_KEY.test(c.last_error) } : null;
  if (c.busy) return { tone: 'busy', text: 'Backing up now…' };
  if (err?.signin) return { tone: 'warn', text: 'Cloud sync: sign in again' };
  if (err && (!err.retrying || err.alerted)) return { tone: 'warn', text: 'Cloud sync needs attention' };
  if (err) return { tone: 'retry', text: `Backup: trying again ${dueIn(c.next_at)}` };
  if (c.pending || c.status?.changes) return { tone: 'pending', text: `Changes back up ${dueIn(c.next_at)}` };
  if (c.last_upload_at) return { tone: 'ok', text: `Backed up ${rel(c.last_upload_at)}` };
  return { tone: 'pending', text: 'First backup soon' };
}

/** The card's status: the last copy and the next, or what went wrong and when RunFex tries again. */
function syncNow(c, st) {
  const last = c.last_upload_at ? `The last copy went up ${esc(rel(c.last_upload_at))}.` : 'No copy has gone up yet.';
  if (st.tone === 'retry') {
    return `<div class="callout info small">Couldn’t back up just now: ${esc(plainError(c.last_error))} RunFex tries again ${esc(dueIn(c.next_at))}. ${last}</div>`;
  }
  if (st.tone === 'warn') return `<div class="callout warn small">Couldn’t back up${c.last_upload_at ? ` (the last copy is from ${esc(rel(c.last_upload_at))})` : ''}: ${esc(c.last_error)}</div>`;
  const dev = `<b>${esc(c.device)}</b>`;
  const [icon, head, sub] = st.tone === 'busy'
    ? ['<span class="spin"></span>', 'Backing up now…', `Encrypting and uploading a copy from ${dev}.`]
    : st.tone === 'ok'
      ? [ICON.check, `Backed up ${esc(rel(c.last_upload_at))}`, `From ${dev}. Your next change goes up a couple of minutes after you make it.`]
      : c.pending || c.last_upload_at
        ? [ICON.clock, `Your changes go up ${esc(dueIn(c.next_at))}`, `${c.last_upload_at ? `${last} ` : ''}RunFex waits a moment, so a burst of changes goes up as one copy.`]
        : [ICON.clock, `The first copy goes up ${esc(dueIn(c.next_at))}`, `From ${dev}.`];
  return `<div class="sync-now tone-${st.tone}" role="status">${icon}<div><b>${head}</b><span>${sub}</span></div></div>`;
}

/** The facts behind the status: last copy, last try, what's waiting, what happens next and what you need to do. */
function syncFacts(c) {
  const s = c.status;
  if (!s || s.state === 'off') return '';
  const time = (iso) => (iso ? `${esc(rel(iso))} <span class="faint">(${esc(when(iso))})</span>` : 'Never');
  const facts = [
    ['Last successful copy', time(s.last_success_at)],
    ['Last try', `${time(s.last_attempt_at)}${s.last_attempt_at ? (s.failed ? ', it failed' : ', it worked') : ''}`],
    ['Not backed up yet', s.running ? 'Checking…' : s.changes ? 'Changes since the last copy' : 'Nothing'],
    [s.failed ? 'Tries again' : 'Next check', s.running ? 'Running now' : esc(dueIn(s.next_at))],
    ['Size', s.size == null ? 'Not known yet' : `${esc(fmtBytes(s.size))} of ${esc(fmtBytes(s.max_size))} at most`],
    ['What you need to do', s.action ? esc(s.action) : 'Nothing'],
  ];
  return `<dl class="sync-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${s.near_limit ? '<div class="callout warn small">This copy is close to the most your runner keeps. Keep finished work for less time in Privacy &amp; data, or delete large tasks and conversations.</div>' : ''}`;
}

/** Usage stats on the runner's Overview page (server/cloud-stats.js): on or off, and how the last send went. */
function cloudStatsBlock(c, d) {
  const s = c.stats;
  if (!s?.connected) return '';
  const addr = c.runner_address ? (/^https?:\/\//.test(c.runner_address) ? c.runner_address : `https://${c.runner_address}`) : null;
  const line = !s.enabled
    ? 'Off: nothing from this computer goes to your runner’s Overview page.'
    : s.busy
      ? 'Sending…'
      : s.state && s.state !== 'ok' && s.last_error
        ? esc(s.last_error)
        : `${s.last_sent_at ? `Updated ${esc(rel(s.last_sent_at))}. ` : 'Goes up within 10 minutes. '}Counts only: tokens, runs and how each AI app is doing, under this computer’s name. Never prompts, answers, task, project or folder names, or keys.`;
  return `<div class="cloud-stats">
    <div class="cloud-list-head"><b class="small">On your runner’s Overview page</b>${addr ? `<a class="small" href="${esc(addr)}" target="_blank" rel="noopener">Open your runner ${ICON.external}</a>` : ''}</div>
    <label class="switch"><span><span class="switch-label">Show this computer’s usage stats there</span><span class="faint small">${line}</span></span><input type="checkbox" data-action-change="cloud-stats" ${s.enabled ? 'checked' : ''} ${d.demo ? 'disabled' : ''}></label>
  </div>`;
}

function cloudRestoreForm(b) {
  return `<form class="callout warn restore-box" data-form="cloud-restore" data-id="${esc(b.id)}">
    <b>Restore this copy?</b> It replaces everything in the app now: tools, tasks and their results, conversations, alerts, automations, standing instructions and settings. Your account, the Claude API key and the Cloud Runner connection stay as they are; other tools’ keys need adding again.
    <div class="form-row">
      <div class="field"><label for="cr-phrase">The copy’s passphrase</label><input class="input" id="cr-phrase" name="passphrase" type="password" autocomplete="off" maxlength="1024" required></div>
      ${ownerField('cr-password', 'Your RunFex password')}
    </div>
    <label class="switch"><span><span class="switch-label">Keep backing up this computer</span><span class="faint small">With the same passphrase, so your computers share one set of copies.</span></span><input type="checkbox" name="keep_syncing" checked></label>
    <div data-preview></div>
    <div class="form-actions"><button class="btn danger" type="submit">Replace with this copy</button><button class="btn" type="button" data-action="cloud-preview">See what’s inside</button><button class="btn ghost" type="button" data-action="cloud-restore-cancel">Cancel</button></div>
    <div class="error-text" data-error></div>
  </form>`;
}

export function createCloudSync({ S, api, load, afterRestore, updateStatus }) {
  function cloudSyncCard(d) {
    const c = S.cloudSync;
    const dis = d.demo ? 'disabled' : '';
    const st = syncStanding(c);
    const tag = st ? `<span class="tag ${st.tone === 'warn' ? 'warn-tag' : 'accent'}">${st.tone === 'warn' ? 'Needs attention' : 'On'}</span>` : '';
    const wrap = (body) => `<section class="card" id="cloud-sync" tabindex="-1"><div class="card-head">${ICON.repeat}<h3>Cloud sync</h3>${tag}</div>${body}</section>`;
    if (!c) return wrap('<p class="muted small">Loading…</p>');
    const intro = '<p class="muted small">Keeps an encrypted copy of your tools, tasks and their results, conversations, alerts and settings in your Cloud Runner, your own app in Google AI Studio, so another computer can pick up where this one left off. It’s encrypted here with your passphrase, which never leaves this computer, so neither the runner nor Google can read it. Like a backup file, it never includes your password or API keys.</p>';
    if (!c.connection) {
      return wrap(`${intro}<ol class="cloud-steps small"><li class="now">Sign in to your Cloud Runner with Google.</li><li>Choose a passphrase, or bring over the copy from your other computer.</li></ol>${runnerLinkBlock(c, d)}`);
    }
    let status = '';
    // A refused key (revoked in the runner, say) is fixed by signing in again, which makes a new one.
    const refused = [c.connection.error, c.enabled ? c.last_error : null].some((e) => e && REFUSED_KEY.test(e));
    if (refused) status = `<div class="callout warn small">Your runner no longer accepts this computer’s access key, so nothing can back up. Sign in again to connect.</div>${runnerLinkBlock(c, d, { again: true })}`;
    else if (c.enabled) status = `${syncNow(c, st)}${syncFacts(c)}`;
    else if (S.cloudBackups?.length) {
      // Just connected on a new computer: say what's there, so the next step is plain.
      const from = [...new Set(S.cloudBackups.map((b) => b.device).filter(Boolean))].slice(0, 3);
      status = `<div class="callout info small">Your runner has ${copies(S.cloudBackups.length)}${from.length ? ` from <b>${from.map(esc).join('</b>, <b>')}</b>` : ''}. Restore one to bring that data here, or turn on cloud sync with the same passphrase to back up this computer as well.</div>`;
    }
    // In the desktop app, nothing runs once the window closes unless RunFex stays in the tray, so say so and offer it.
    const desk = d.settings?.desktop ?? {};
    if (c.enabled && d.desktop_app && !desk.keep_running) {
      status += `<div class="callout info small keep-running"><span>Backups pause whenever RunFex’s window is closed, and so does reading your AI apps’ sessions. Keep it running in the system tray so they carry on.</span>
        <div class="form-actions"><button class="btn small" data-action="keep-running" ${dis}>Keep running in the tray</button>${desk.open_at_login ? '' : `<button class="btn small ghost" data-action="keep-running" data-login="1" ${dis}>Keep running and start at sign-in</button>`}</div></div>`;
    }
    const actions = c.enabled
      ? `<button class="btn" data-action="cloud-upload" ${dis}>${ICON.refresh}Back up now</button>
        <button class="btn" data-action="cloud-list" ${dis}>${ICON.download}Copies in the cloud</button>
        <button class="btn ghost" data-action="cloud-off" ${dis}>Turn off</button>`
      : `<button class="btn primary" data-action="cloud-setup" ${dis}>${ICON.shield}Turn on cloud sync…</button>
        ${S.cloudBackups ? '' : `<button class="btn" data-action="cloud-list" ${dis}>${ICON.download}Restore from the cloud…</button>`}`;
    return wrap(`${intro}${status}
      ${S.cloudSetupOpen && !c.enabled ? cloudSetupForm(c) : `<div class="form-actions">${actions}</div>`}
      ${S.cloudBackups ? cloudBackupsList(d) : ''}
      ${cloudStatsBlock(c, d)}
      <p class="fine">Changes go up a couple of minutes after you make them, anything else once an hour, and a last copy when RunFex quits or updates. It uses your Cloud Runner connection (${esc(c.connection.name)}) and its access key, so there’s nothing else to paste. The runner keeps the newest five copies, and one a day for the week before, from all your computers together. Each computer keeps its own data: copies are never merged.</p>`);
  }

  /** Signing in to your runner with Google instead of pasting a key (server/cloud-link.js), or the wait while you allow it. */
  function runnerLinkBlock(c, d, { again = false } = {}) {
    const dis = d.demo ? 'disabled' : '';
    if (S.runnerLink) {
      return `<div class="callout info small runner-wait"><span class="spin"></span><span>Your browser opened your runner. Sign in with Google there and click <b>Allow</b>; RunFex connects by itself.</span></div>
        <div class="form-actions"><button class="btn small" data-action="runner-link-open">${ICON.external}Open the page again</button><button class="btn ghost small" data-action="runner-link-cancel">Cancel</button></div>`;
    }
    return `<form class="cloud-form" data-form="runner-link">
      <div class="field"><label for="rl-addr">Your runner’s address</label><input class="input" id="rl-addr" name="runner" value="${esc(c.runner_address ?? '')}" placeholder="your-runner.ai.studio" maxlength="300" required spellcheck="false" autocomplete="off"></div>
      <div class="form-actions"><button class="btn primary" type="submit" ${dis}>${again ? 'Sign in to your runner again' : 'Sign in to your runner'}</button>${again ? '' : `<button class="btn ghost" type="button" data-action="add-tool" ${dis}>Use an access key instead</button>`}</div>
      <p class="fine">Your browser opens your runner. Sign in with Google there and allow RunFex on this computer, and RunFex connects by itself: there’s no key to copy. The address is the one your browser shows on the runner’s page.</p>
      <p class="fine">You run the runner, in your own Google account; the RunFex project has no access to it. Cloud copies are encrypted before they leave, but a Gemini job you give the runner isn’t: Google’s Gemini API terms apply to it. You must be 18 or over, and on the unpaid tier don’t put personal or confidential information in a job.</p>
      ${S.runnerLinkError ? `<div class="error-text">${esc(S.runnerLinkError)}</div>` : ''}<div class="error-text" data-error></div>
    </form>`;
  }

  /** Opens your runner's sign-in page in the browser and waits until you allow RunFex there. */
  async function runnerLink(runner) {
    const r = await api('/api/cloud-runner/link/start', { method: 'POST', body: { runner, device: S.cloudSync?.device } });
    stopRunnerLink(false);
    S.runnerLinkError = null;
    S.runnerLink = { flow: r.flow, url: r.url, started: Date.now() };
    window.open(r.url, '_blank', 'noopener');
    redrawCloudSync();
    const tick = async () => {
      const l = S.runnerLink;
      if (!l || l.flow !== r.flow) return;
      if (Date.now() - l.started > 10 * 60_000) {
        stopRunnerLink();
        S.runnerLinkError = 'Signing in took too long. Try again.';
        return redrawCloudSync();
      }
      let p;
      try {
        p = await api('/api/cloud-runner/link/poll', { method: 'POST', body: { flow: l.flow } });
      } catch {
        l.timer = setTimeout(tick, 3000);
        return;
      }
      if (p.status === 'pending') {
        l.timer = setTimeout(tick, 1500);
        return;
      }
      S.runnerLink = null;
      if (p.status !== 'done') {
        S.runnerLinkError = p.error ?? 'That sign-in expired. Try again.';
        toast(S.runnerLinkError, true);
        return redrawCloudSync();
      }
      toast(p.added ? 'Connected to your Cloud Runner' : 'Signed in to your Cloud Runner again');
      await loadCloudSync({ force: true });
      // The next step follows straight on: the copies from your other computer to restore if the runner has some,
      // or else choosing a passphrase.
      if (!S.cloudSync?.enabled) {
        try {
          S.cloudBackups = (await api('/api/cloud-sync/backups')).backups;
        } catch {
          /* the card still offers the list */
        }
        if (S.cloudBackups && !S.cloudBackups.length) S.cloudSetupOpen = S.cloudSetupLast = true;
      }
      redrawCloudSync();
      if (S.cloudSetupOpen) $('#cs-pass')?.focus();
      load({ force: true });
    };
    S.runnerLink.timer = setTimeout(tick, 1500);
  }

  function stopRunnerLink(tell = true) {
    const l = S.runnerLink;
    if (!l) return;
    clearTimeout(l.timer);
    S.runnerLink = null;
    if (tell) api('/api/cloud-runner/link/cancel', { method: 'POST', body: { flow: l.flow } }).catch(() => {});
  }

  function cloudSetupForm(c) {
    // With copies from another computer already there, it's that computer's passphrase you need.
    const from = S.cloudBackups?.find((b) => b.device)?.device;
    return `<form class="cloud-form" data-form="cloud-on">
      ${S.cloudSetupLast ? '<p class="small"><b>Last step: choose a passphrase.</b> It encrypts your copies on this computer before they go up.</p>' : ''}
      <div class="form-row">
        <div class="field"><label for="cs-pass">Passphrase</label><input class="input" id="cs-pass" name="passphrase" type="password" autocomplete="new-password" minlength="${c.min_passphrase}" maxlength="1024" required></div>
        <div class="field"><label for="cs-pass2">Passphrase again</label><input class="input" id="cs-pass2" name="confirm" type="password" autocomplete="new-password" required></div>
      </div>
      <div class="field"><label for="cs-device">Name for this computer</label><input class="input" id="cs-device" name="device" maxlength="80" value="${esc(c.device)}"></div>
      ${ownerField('cs-account', 'Your RunFex password')}
      <p class="fine">${from ? `Use the passphrase you chose on <b>${esc(from)}</b>, so your computers share one set of copies.` : `At least ${c.min_passphrase} characters. Use the same passphrase on your other computers.`} RunFex can’t recover it, and without it the copies in the cloud can’t be opened, so keep it somewhere safe.</p>
      <label class="switch" data-mismatch hidden><span><span class="switch-label">Start over with this passphrase</span><span class="faint small">Only if you’ve lost the old one. Copies made with the old one stay in the runner but won’t open with this one, so use this one on your other computers from now on.</span></span><input type="checkbox" name="new_passphrase"></label>
      <div class="form-actions"><button class="btn primary" type="submit">${ICON.shield}Turn on and back up</button><button class="btn ghost" type="button" data-action="cloud-setup-cancel">Cancel</button></div>
      <div class="error-text" data-error></div>
    </form>`;
  }

  function cloudBackupsList(d) {
    const list = S.cloudBackups;
    const dis = d.demo ? 'disabled' : '';
    const rows = list.map((b) => {
      const open = S.cloudRestoreId === b.id;
      return `<div class="row"><div class="row-main"><div class="row-title">${esc(b.device ?? 'Unknown computer')}</div>
          <div class="row-sub">${b.created_at ? `Made ${esc(when(b.created_at))}` : 'Date unknown'} · ${esc(fmtBytes(b.size))}${b.app_version ? ` · RunFex ${esc(b.app_version)}` : ''}</div>
          ${open ? cloudRestoreForm(b) : ''}</div>
        ${open ? '' : `<button class="btn small" data-action="cloud-restore-open" data-id="${esc(b.id)}" ${dis}>Restore…</button>`}</div>`;
    }).join('');
    const del = S.cloudDeleteOpen
      ? `<div class="callout warn small">Delete all ${copies(list.length)} from the cloud? This can’t be undone. Your data on this computer stays as it is.${S.cloudSync?.enabled ? ' Cloud sync stays on and uploads a new copy within the hour; turn it off first to stop that.' : ''}
          ${ownerField('cloud-delete-password', 'Your password')}
          <div class="form-actions"><button class="btn danger small" data-action="cloud-delete">${ICON.trash}Delete them</button><button class="btn ghost small" data-action="cloud-delete-cancel">Cancel</button></div></div>`
      : '';
    return `<div class="cloud-list"><div class="cloud-list-head"><b class="small">In the cloud</b>
        ${list.length && !S.cloudDeleteOpen ? `<button class="btn small ghost" data-action="cloud-delete-open" ${dis}>${ICON.trash}Delete all…</button>` : ''}</div>
      ${del}${list.length ? `<div class="rows">${rows}</div>` : '<p class="muted small">No copies in the cloud yet.</p>'}</div>`;
  }

  /** Redraws just the Cloud sync card, so the rest of Settings (and anything typed there) stays as it is. */
  function redrawCloudSync() {
    const el = $('#cloud-sync');
    if (el && S.data) el.outerHTML = cloudSyncCard(S.data);
    // The status bar says the same as the card, without waiting for the next refresh.
    const c = S.cloudSync;
    if (S.data && c && !S.data.demo) {
      S.data.cloud_sync = !c.enabled ? { enabled: false } : {
        enabled: true, busy: c.busy, pending: c.pending, last_upload_at: c.last_upload_at, next_at: c.next_at,
        error: c.last_error ? { retrying: c.retrying, needs_you: !c.retrying, signin: REFUSED_KEY.test(c.last_error), alerted: c.alerted } : null,
      };
      updateStatus();
    }
  }

  async function loadCloudSync({ force = false } = {}) {
    if (S.cloudSyncLoading || (!force && S.cloudSync && Date.now() - S.cloudSyncAt < 30_000)) return;
    S.cloudSyncLoading = true;
    try {
      S.cloudSync = await api('/api/cloud-sync');
      S.cloudSyncAt = Date.now();
      // Something being typed in the card (a passphrase, the runner's address) isn't wiped by a refresh.
      const typing = document.activeElement?.matches?.('#cloud-sync input:not([type="checkbox"])') || [...document.querySelectorAll('#cloud-sync input[type="password"]')].some((i) => i.value);
      if (!typing) redrawCloudSync();
    } catch (err) {
      toast(err.message, true);
    } finally {
      S.cloudSyncLoading = false;
    }
  }

  /** Whether your runner’s Overview page shows this computer’s usage stats. */
  async function changeCloudStats(el) {
    el.disabled = true;
    try {
      const r = await api('/api/cloud-stats', { method: 'POST', body: { enabled: el.checked } });
      S.cloudSync = r;
      S.cloudSyncAt = Date.now();
      const s = r.stats ?? {};
      toast(!s.enabled
        ? r.removed === false ? 'Usage stats are off. Your runner couldn’t remove what it already shows; remove it on its Overview page.'
          : r.removed ? 'Usage stats are off, and your runner no longer shows this computer’s' : 'Usage stats are off'
        : s.state === 'ok' ? 'Your runner’s Overview page shows this computer’s usage stats' : s.last_error ?? 'Usage stats are on', Boolean(s.enabled && s.state && s.state !== 'ok'));
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
    redrawCloudSync();
  }

  const forms = {
    async 'runner-link'(fd) {
      await runnerLink(fd.runner);
    },
    async 'cloud-on'(fd, form) {
      if (fd.passphrase !== fd.confirm) throw new Error('The two passphrases don’t match.');
      let r;
      try {
        r = await api('/api/cloud-sync/enable', { method: 'POST', body: { password: fd.password, passphrase: fd.passphrase, device: fd.device, new_passphrase: fd.new_passphrase === 'on' } });
      } catch (err) {
        // The copies already there use another passphrase: offer to start over, rather than quietly splitting your computers.
        const over = form.querySelector('[data-mismatch]');
        if (over && /^This passphrase doesn’t open/.test(err.message)) over.hidden = false;
        throw err;
      }
      S.cloudSync = r;
      S.cloudSyncAt = Date.now();
      S.cloudSetupOpen = S.cloudSetupLast = false;
      if (S.cloudBackups) S.cloudBackups = null; // the list is out of date now
      toast(r.last_error ? 'Cloud sync is on, but the first copy didn’t upload. The card says why.' : 'Cloud sync is on, and the first copy is in your Cloud Runner', Boolean(r.last_error));
      redrawCloudSync();
    },
    async 'cloud-restore'(fd, form) {
      const r = await api('/api/cloud-sync/restore', { method: 'POST', body: { id: form.dataset.id, passphrase: fd.passphrase, password: fd.password, keep_syncing: fd.keep_syncing === 'on' } });
      S.cloudSync = r.cloud_sync;
      S.cloudSyncAt = Date.now();
      S.cloudRestoreId = null;
      S.cloudBackups = null;
      await afterRestore(r);
    },
  };

  const actions = {
    'runner-link-open'() {
      if (S.runnerLink?.url) window.open(S.runnerLink.url, '_blank', 'noopener');
    },
    'runner-link-cancel'() {
      stopRunnerLink();
      redrawCloudSync();
    },

    'go-cloud-sync'() {
      location.hash = '#settings';
      setTimeout(() => $('#cloud-sync')?.scrollIntoView({ block: 'center', behavior: glide() }), 250);
    },
    'cloud-setup'() {
      S.cloudSetupOpen = true;
      redrawCloudSync();
      $('#cs-pass')?.focus();
    },
    'cloud-setup-cancel'() {
      S.cloudSetupOpen = S.cloudSetupLast = false;
      redrawCloudSync();
    },
    async 'cloud-upload'(el) {
      el.disabled = true;
      try {
        S.cloudSync = await api('/api/cloud-sync/upload', { method: 'POST' });
        S.cloudSyncAt = Date.now();
        if (S.cloudBackups) S.cloudBackups = (await api('/api/cloud-sync/backups')).backups;
        toast('Copy uploaded to your Cloud Runner');
        redrawCloudSync();
      } catch (err) {
        await loadCloudSync({ force: true }); // the card shows why, too
        throw err;
      }
    },
    async 'cloud-list'(el) {
      el.disabled = true;
      try {
        const [view, list] = await Promise.all([api('/api/cloud-sync'), api('/api/cloud-sync/backups')]);
        S.cloudSync = view;
        S.cloudSyncAt = Date.now();
        S.cloudBackups = list.backups;
        S.cloudRestoreId = null;
        S.cloudDeleteOpen = false;
        redrawCloudSync();
      } finally {
        if (el.isConnected) el.disabled = false;
      }
    },
    async 'cloud-off'(el) {
      el.disabled = true;
      S.cloudSync = await api('/api/cloud-sync/disable', { method: 'POST' });
      S.cloudSyncAt = Date.now();
      toast('Cloud sync is off. Copies already in the cloud stay until you delete them.');
      redrawCloudSync();
    },
    'cloud-restore-open'(el) {
      S.cloudRestoreId = el.dataset.id;
      S.cloudDeleteOpen = false;
      redrawCloudSync();
      $('#cr-phrase')?.focus();
    },
    'cloud-restore-cancel'() {
      S.cloudRestoreId = null;
      redrawCloudSync();
    },
    'cloud-delete-open'() {
      S.cloudDeleteOpen = true;
      S.cloudRestoreId = null;
      redrawCloudSync();
    },
    'cloud-delete-cancel'() {
      S.cloudDeleteOpen = false;
      redrawCloudSync();
    },
    async 'cloud-delete'(el) {
      const password = $('#cloud-delete-password')?.value ?? '';
      if (!password && hasPassword()) {
        $('#cloud-delete-password')?.focus();
        return toast('Enter your password to delete them.', true);
      }
      el.disabled = true;
      let r;
      try {
        r = await api('/api/cloud-sync/delete', { method: 'POST', body: { password } });
      } finally {
        el.disabled = false;
      }
      S.cloudSync = r;
      S.cloudSyncAt = Date.now();
      S.cloudBackups = [];
      S.cloudDeleteOpen = false;
      toast(r.deleted == null ? 'Deleted the copies in the cloud' : `Deleted ${copies(r.deleted)} from the cloud`);
      redrawCloudSync();
    },
  };

  return { changeCloudStats, cloudSyncCard, loadCloudSync, forms, actions };
}

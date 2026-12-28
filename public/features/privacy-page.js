/** The Privacy & data page: what’s kept, for how long, what’s sent and where, and deleting everything. */
import { $, toast } from '../core/dom.js';
import { esc, plural, rel } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { ownerField } from './parts.js';
import { forgetAll } from './stored.js';

export function createPrivacyPage({ S, api, load, renderPage, openPanel, closeModal, about }) {
  /** Retention deletes old work as soon as it's set, so say how much first. Resolves true to go ahead. */
  async function confirmRetention(days) {
    const n = S.data?.demo ? 0 : await api(`/api/privacy/old-work?days=${days}`).then((r) => r.tasks, () => null);
    return new Promise((resolve) => {
      openPanel('Delete old finished work?', `<div class="form">
        <p>Finished tasks and their results, conversations, alerts, activity and routing notes older than ${days === 365 ? 'a year' : `${days} days`} will be deleted now, then once a day. ${n == null ? '' : n ? `That includes ${plural(n, 'task')} now.` : 'No task is that old yet.'} Deleted work can’t be brought back, unless you saved a copy first.</p>
        <div class="form-actions"><button class="btn danger" data-retention="yes">Delete old work</button><button class="btn ghost" data-retention="no">Cancel</button></div></div>`, { center: true });
      const root = $('#modal-root');
      const done = (v) => {
        root.removeEventListener('click', onPick, true);
        S.onModalClose = null;
        closeModal();
        resolve(v);
      };
      // Escape, or anything else that closes the dialog, counts as Cancel.
      S.onModalClose = () => {
        root.removeEventListener('click', onPick, true);
        resolve(false);
      };
      const onPick = (e) => {
        const b = e.target.closest('[data-retention], [data-action="close"], .overlay');
        if (!b) return;
        if (b.classList.contains('overlay') && e.target !== b) return;
        e.stopPropagation();
        done(b.dataset.retention === 'yes');
      };
      root.addEventListener('click', onPick, true);
    });
  }

  /** One of the choices on Privacy & data. */
  async function changePrivacy(el) {
    const k = el.dataset.privacy;
    const value = k === 'retention_days' ? Number(el.value) : el.checked;
    if (k === 'retention_days' && value && !(await confirmRetention(value))) {
      el.value = String(S.privacyInfo?.settings?.retention_days ?? 0);
      return;
    }
    try {
      await api('/api/settings', { method: 'PUT', body: { privacy: { [k]: value } } });
      toast(k === 'retention_days' ? (value ? `Finished work older than ${value === 365 ? 'a year' : `${value} days`} is now deleted daily` : 'Finished work is kept until you delete it')
        : k === 'read_sessions' ? (value ? 'Sessions from AI apps are listed again after the next sync' : 'Sessions from AI apps are no longer listed')
          : value ? 'Sessions are named after their first message from the next sync' : 'Sessions no longer show what you typed');
      S.privacyInfo = null;
      await load({ force: true });
    } catch (err) {
      if (k !== 'retention_days') el.checked = !el.checked;
      toast(err.message, true);
    }
  }

  const views = {
    privacy() {
      const d = S.data;
      const p = S.privacyInfo;
      const head = `<div class="page-head"><div><h2>Privacy &amp; data</h2><p>What RunFex keeps, where your data goes, and how to control or delete it.</p></div></div>`;
      if (!p) return `${head}<section class="card"><div class="empty">Loading…</div></section>`;
      const dis = d.demo ? 'disabled' : '';
      const c = p.counts;
      const kv = (label, value, sub = '') => `<div class="pv-kv"><span>${esc(label)}</span><b class="num">${esc(value)}</b>${sub ? `<span class="faint small">${esc(sub)}</span>` : ''}</div>`;
      const mb = p.database_bytes == null ? 'Unknown' : p.database_bytes < 1e6 ? `${Math.max(1, Math.round(p.database_bytes / 1024))} KB` : `${(p.database_bytes / 1e6).toFixed(1)} MB`;
      const st = p.settings ?? {};
      const days = (n) => (n === 0 ? 'Keep until I delete it' : n === 365 ? '1 year' : `${n} days`);
      const pruned = p.last_pruned ? `Last clean-up ${rel(p.last_pruned.at)}: ${plural(p.last_pruned.tasks ?? 0, 'task')}, ${plural(p.last_pruned.conversations ?? 0, 'conversation')} and ${plural(p.last_pruned.alerts ?? 0, 'alert')} removed.` : '';
      const sw = (k, label, help) => `<label class="switch"><span><span class="switch-label">${esc(label)}</span><span class="faint small">${esc(help)}</span></span><input type="checkbox" data-privacy="${k}" ${st[k] !== false ? 'checked' : ''} ${dis}></label>`;
      return `${head}
        ${d.demo ? '<div class="callout warn">You’re looking at demo data elsewhere in the app. This page always describes your real data, and its controls are off while the demo is showing.</div>' : ''}
        <section class="card pv-hero">
          <div class="min0"><h3>Stored on this computer, sent where you connect it</h3>
            <p>RunFex keeps its database in one folder on the computer it runs on. What you ask an AI goes to that AI’s provider, and cloud features you connect send what their settings say, some of it on a schedule. RunFex has no analytics, advertising or crash reporting of its own, and its developer doesn’t receive your data. The AI apps and services you connect have their own policies. “Where data goes” lists it all.</p>
            <div class="pv-path"><code title="${esc(p.folder)}">${esc(p.folder)}</code>${p.desktop_app ? `<button class="btn small" data-action="open-data-folder">${ICON.folder}Open folder</button>` : ''}</div></div>
        </section>
        <div class="pv-grid">
          <section class="card"><div class="card-head">${ICON.folder}<h3>What’s kept here</h3><span class="aside">${esc(mb)}</span></div>
            <div class="pv-kvs">
              ${kv('Connected tools', c.tools, 'Names and budgets; keys are encrypted')}
              ${kv('Your tasks and results', c.tasks)}
              ${kv('Files tasks changed', c.changed_files ?? 0, 'Which files, the lines added and removed, and earlier copies for Put back (30 days)')}
              ${kv('Ratings you gave', c.ratings ?? 0, 'Good or Not good on an AI’s work; the last 90 days steer Automatic')}
              ${kv('Sessions from AI apps', c.sessions, st.read_sessions === false ? 'Off' : 'When, where, model, tokens')}
              ${kv('Assistant conversations', c.conversations)}
              ${kv('Alerts', c.alerts)}
              ${kv('Activity entries', c.activity)}
              ${kv('Routing notes', c.routing, 'Which AI took a request, and why')}
              ${kv('Automations', c.automations)}
              ${kv('Tasks counted for limits', c.run_counts, 'Kept up to 62 days, also after you delete the task. Folders as scrambled IDs, no names')}
              ${kv('Days of usage totals', c.usage_days, 'Numbers only')}
            </div>
            <p class="fine">Your password is stored only as a salted hash. API keys are encrypted with a key kept in the same folder. Backups never include either.</p>
          </section>
          <section class="card"><div class="card-head">${ICON.external}<h3>Where data goes</h3></div>
            <ol class="pv-flows">${p.flows.map((f) => `<li><b>${esc(f.to)}</b><span>${esc(f.what)}</span>${`${f.when}${f.terms}`.length > 260 ? `<details><summary>When, and how to stop it</summary><span class="faint small">${esc(f.when)} ${esc(f.terms)}</span></details>` : `<span class="faint small">${esc(f.when)} ${esc(f.terms)}</span>`}</li>`).join('')}</ol>
          </section>
        </div>
        <section class="card"><div class="card-head">${ICON.gear}<h3>Controls</h3></div>
          <div class="switch"><span><span class="switch-label">Keep finished work for</span><span class="faint small">Finished tasks and their results, conversations, alerts, activity and routing notes older than this are deleted once a day. Running work, pinned tasks and conversations, automations, tools and usage totals are kept. Counts for your limits always go after 62 days. ${esc(pruned)}</span></span>
            <select class="input pv-select" data-privacy="retention_days" aria-label="Keep finished work for" ${dis}>${p.retention_choices.map((n) => `<option value="${n}" ${st.retention_days === n ? 'selected' : ''}>${esc(days(n))}</option>`).join('')}</select></div>
          ${sw('read_sessions', 'List sessions from AI apps on this computer', 'Read from each app’s own logs: when and where it ran, the model and tokens. Off removes them here; the apps’ own history isn’t touched.')}
          ${sw('session_titles', 'Name sessions after their first message', 'Off lists them as “Claude Code session” and so on, without what you typed.')}
          <p class="fine">Alerts, Windows notifications and the update check are in <a href="#settings">Settings</a>.</p>
        </section>
        <section class="card"><div class="card-head">${ICON.download}<h3>Your copy, and deleting everything</h3></div>
          <p class="muted small">Download everything in a readable file you can keep or move: tools, tasks and results, conversations, alerts, automations, settings, and the counts behind your limits. It never includes your password, keys or alerts about your account.</p>
          <div class="form-actions"><button class="btn" data-action="backup-download" ${dis}>${ICON.download}Download a copy</button>
            ${S.eraseOpen ? '' : `<button class="btn danger" data-action="erase-open" ${dis}>${ICON.trash}Delete everything…</button>`}</div>
          ${S.eraseOpen ? `<form class="pv-erase" data-form="erase">
            <p><b>This permanently deletes everything RunFex keeps</b>: your account, tools and keys, usage, tasks and results, conversations, alerts, automations, settings, the backups and recovery points on this computer, and separate copies with any changes you haven’t accepted. It can’t be undone. The AI apps you connected and their own history aren’t affected, and neither are copies in your Cloud Runner: delete those first in Settings → Cloud sync. The app then starts over as if newly installed.</p>
            <div class="form-row">${ownerField('er-pass', 'Your password')}
              <div class="field"><label for="er-confirm">Type DELETE to confirm</label><input class="input" id="er-confirm" name="confirm" autocomplete="off" required pattern="DELETE" spellcheck="false"></div></div>
            <div class="form-actions"><button class="btn danger" type="submit">${ICON.trash}Delete everything</button><button class="btn ghost" type="button" data-action="erase-cancel">Keep my data</button></div>
            <div class="error-text" data-error></div></form>` : ''}
        </section>
        ${about.section(d)}`;
    },
  };

  const after = {
    privacy() {
      const fresh = S.privacyInfo && Date.now() - S.privacyAt < 30_000;
      if (fresh || S.privacyLoading) return;
      S.privacyLoading = true;
      api('/api/privacy')
        .then((r) => {
          S.privacyInfo = r;
          S.privacyAt = Date.now();
          if (S.page === 'privacy' && !$('#er-pass')) renderPage();
        })
        .catch((err) => toast(err.message, true))
        .finally(() => (S.privacyLoading = false));
    },
  };

  const forms = {
    async erase(fd, form) {
      if (fd.confirm !== 'DELETE') throw new Error('Type DELETE, in capitals, to confirm.');
      const r = await api('/api/privacy/erase', { method: 'POST', body: { password: fd.password, confirm: fd.confirm } });
      clearTimeout(S.timer);
      S.user = null;
      S.data = null;
      forgetAll(); // the account is gone, and so is what this window remembered: who signed in, open projects, what you typed
      const next = r.setup_code ? `/?setup=${encodeURIComponent(r.setup_code)}` : '/';
      if (r.left?.length) { // said here, because the page after this one starts from nothing
        form.innerHTML = `<div class="callout warn" role="alert"><b>Some of your files are still there.</b> Everything else was erased, but another program was using ${r.left.length === 1 ? 'this folder' : 'these folders'}. Close it, then delete ${r.left.length === 1 ? 'it' : 'them'} yourself: ${esc(r.left.join(', '))}</div>
          <div class="form-actions"><a class="btn primary" href="${esc(next)}">Continue</a></div>`;
        return;
      }
      location.replace(next);
    },
  };

  const actions = {
    'erase-open'() {
      S.eraseOpen = true;
      renderPage();
      $('#er-pass')?.focus();
    },
    'erase-cancel'() {
      S.eraseOpen = false;
      renderPage();
    },
    async 'open-data-folder'() {
      await api('/api/privacy/open-folder', { method: 'POST' });
    },
  };

  return { changePrivacy, views, after, forms, actions };
}

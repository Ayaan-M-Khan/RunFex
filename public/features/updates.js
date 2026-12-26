/**
 * The Updates card in Settings (server/updates.js): what's new, installing it with its progress, and what became of the
 * last update. app.js passes in its helpers and adds `actions` to its own.
 */
const PHASES = { downloading: 'Downloading', checking: 'Checking the download', 'handing-over': 'Backing up and starting the installer' };
const WEEK = 7 * 86_400_000; // how long the card still says you were updated

export function createUpdates(h) {
  const { S, esc, ICON, api, toast, fmtBytes } = h;
  let live = null; // what the server said during an install, newer than the page's own data
  let timer = null;
  let failed = null; // why the last try in this window didn't work
  let stopped = false; // you stopped the download: not an error
  let told = false;

  const view = () => ({ ...(S.data?.update ?? {}), ...(live ?? {}) });

  function progressHtml(p) {
    const known = p.phase === 'downloading' && p.total && p.received != null;
    const pct = p.phase !== 'downloading' ? 100 : known ? Math.min(100, Math.floor((100 * p.received) / p.total)) : 0;
    return `<div class="up-progress"><div class="up-line"><b role="status">${PHASES[p.phase] ?? 'Working'}…</b><span class="small faint num">${known ? `${fmtBytes(p.received)} of ${fmtBytes(p.total)}` : p.phase === 'downloading' && p.total ? fmtBytes(p.total) : ''}</span></div>
      <div class="bar info" role="progressbar" aria-label="Update" aria-valuemin="0" aria-valuemax="100" ${known || p.phase !== 'downloading' ? `aria-valuenow="${pct}"` : ''}><i style="width:${pct}%"></i></div>
      <p class="fine">RunFex closes when the installer is ready, and opens again by itself. New tasks wait until then.</p>
      ${p.can_stop ? '<div class="form-actions"><button class="btn" data-action="stop-update">Stop the download</button></div>' : ''}</div>`;
  }

  function resultHtml(u) {
    if (failed) return `<div class="callout ${stopped ? 'info' : 'err'} small" role="${stopped ? 'status' : 'alert'}">${esc(failed)}</div>`;
    const r = u.result;
    if (!r) return '';
    if (r.ok) return r.to === u.current && Date.now() - Date.parse(r.at) < WEEK ? `<div class="callout info small">You’re now on version ${esc(r.to)}${r.from ? `, updated from ${esc(r.from)}` : ''}. Your data and settings came along.</div>` : '';
    return u.current === r.from ? `<div class="callout warn small">The update to ${esc(r.to)} didn’t finish, so you still have ${esc(r.from)}. Your data wasn’t changed. Try again, or get the installer from the release page.</div>` : '';
  }

  function card(d) {
    const u = view();
    const dis = d.demo ? 'disabled' : '';
    const busy = Boolean(u.installing && u.progress);
    const status = u.available
      ? `<b>Version ${esc(u.latest)} is available.</b> You have ${esc(u.current)}.`
      : u.latest && !u.error
        ? `You have the newest version, ${esc(u.current)}.`
        : `You have version ${esc(u.current ?? 'unknown')}.`;
    const page = `<a class="btn ${u.can_install ? '' : 'primary'}" href="${esc(u.url)}" target="_blank" rel="noopener">${ICON.external}${u.can_install ? 'Release page' : `Get ${esc(u.latest)} from GitHub`}</a>`;
    const action = !u.available ? '' : u.can_install
      ? `<button class="btn primary" data-action="install-update" ${dis}>${ICON.download}${failed && !stopped ? 'Try the update again' : `Install ${esc(u.latest)} and restart`}</button>${(failed && !stopped) || u.result?.ok === false ? page : ''}`
      : page;
    const waiting = (d.reviews ?? []).filter((r) => r.pending).length;
    if (busy) watch();
    return `<section class="card" id="updates" tabindex="-1"><div class="card-head">${ICON.refresh}<h3>Updates</h3>${u.available ? '<span class="tag accent">New version</span>' : ''}</div>
      <p class="small update-status">${status}</p>
      ${busy ? progressHtml(u.progress) : `${resultHtml(u)}
      ${u.error ? `<div class="callout warn small">Couldn’t check: ${esc(u.error)}</div>` : ''}
      ${u.available && u.notes ? `<details class="release-notes"><summary>What’s new in ${esc(u.latest)}</summary><div class="md">${h.md(u.notes)}</div></details>` : ''}
      <div class="form-actions">${action}<button class="btn" data-action="check-update" ${dis}>Check now</button>
        <span class="faint small">${u.checked_at ? `Checked ${esc(h.rel(u.checked_at))}` : 'Not checked yet'}</span></div>`}
      <p class="fine">Reads the public list of releases on GitHub; no account or data of yours is sent.${u.can_install ? ` Installing keeps your data and settings${waiting ? ', and the changes waiting for your review' : ''}.${d.cloud_sync?.enabled ? ' Cloud sync saves a last copy first.' : ''}` : d.desktop_app ? '' : ' Running as a server: download the new version and restart it yourself.'}</p>
    </section>`;
  }

  /** Draws the card again where it is, keeping the focus and what's unfolded. */
  function redraw() {
    const el = document.getElementById('updates');
    if (!el) return;
    const at = el.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    const open = el.querySelector('.release-notes')?.open;
    const box = document.createElement('div');
    box.innerHTML = card(S.data);
    const next = box.firstElementChild;
    if (open) next.querySelector('.release-notes')?.setAttribute('open', '');
    el.replaceWith(next);
    if (at) (next.querySelector(`[data-action="${at}"]`) ?? next).focus({ preventScroll: true });
  }

  async function look() {
    try {
      const was = Boolean(live?.installing);
      live = await api('/api/update');
      if (was && !live.installing) live = { ...live, progress: null };
    } catch {
      /* the app may be closing for the update: nothing to say */
    }
    redraw();
  }
  function watch() {
    timer ??= setTimeout(async () => {
      timer = null;
      await look(); // drawing it again keeps watching while it goes on
    }, 700);
  }

  const actions = {
    async 'check-update'(el) {
      el.disabled = true;
      el.textContent = 'Checking…';
      try {
        const u = await api('/api/update/check', { method: 'POST' });
        live = null;
        failed = null;
        toast(u.error ? `Couldn’t check: ${u.error}` : u.available ? `Version ${u.latest} is available` : 'You have the newest version', Boolean(u.error));
        await h.load({ force: true });
      } finally {
        redraw();
      }
    },
    async 'install-update'(el) {
      el.disabled = true;
      el.textContent = 'Starting…';
      failed = null;
      stopped = false;
      setTimeout(look, 150);
      try {
        const r = await api('/api/update/install', { method: 'POST' });
        clearTimeout(S.timer);
        clearTimeout(timer);
        h.openPanel('Updating', `<div class="updating"><span class="spin"></span><div><b>Installing version ${esc(r.version)}</b><p class="muted small">RunFex closes now and opens again by itself in a minute. Your data and settings stay as they are.</p></div></div>`, { center: true, focus: false });
      } catch (err) {
        failed = err.message;
        live = null;
        await look();
        document.querySelector('#updates [data-action="install-update"]')?.focus({ preventScroll: true });
      }
    },
    async 'stop-update'(el) {
      el.disabled = true;
      stopped = true;
      try {
        await api('/api/update/stop', { method: 'POST' });
      } catch (err) {
        stopped = false;
        throw err;
      }
    },
  };

  /** After the page's first data: says once that the version changed, or that an update didn't finish. */
  function announce() {
    const r = S.data?.demo ? null : S.data?.update?.result;
    if (!r || r.told || told) return;
    told = true;
    toast(r.ok ? `You’re now on version ${r.to}` : `The update to ${r.to} didn’t finish. See Updates in Settings.`, !r.ok);
    api('/api/update/told', { method: 'POST' }).catch(() => {});
  }

  return { card, actions, announce };
}

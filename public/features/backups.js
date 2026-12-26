/**
 * Backups on this computer (server/local-backups.js), in Settings → Backup: make one, a schedule, the list with checks,
 * restoring, and going back to a recovery point. Also the preview shown before any restore, from a file or the cloud.
 * app.js passes in its helpers (`h`) and adds the actions and forms below to its own.
 */
export function createBackups(h) {
  const { S, esc, ICON, plural } = h;
  let view = null;
  let at = 0;
  let loading = false;
  let failed = null;
  let open = null; // { id, what: 'restore' | 'delete' | 'back', preview }: the one row with its form open

  const EVERY = { off: 'Off', day: 'Every day', week: 'Every week' };
  const REASONS = {
    manual: 'Made by you', scheduled: 'Scheduled', 'before-restore': 'Before a restore', 'before-update': 'Before an update changed how data is stored',
    'before-go-back': 'Before going back to a recovery point',
  };
  const KINDS = [['tools', 'tool'], ['tasks', 'task'], ['conversations', 'conversation'], ['automations', 'automation'], ['alerts', 'alert'], ['ratings', 'rating'], ['instructions', 'standing instruction']];

  function redraw() {
    const el = document.getElementById('local-backups');
    if (el && S.data) el.outerHTML = block(S.data);
  }

  async function load({ force = false } = {}) {
    if (loading || (!force && view && Date.now() - at < 30_000)) return;
    loading = true;
    try {
      view = await h.api('/api/local-backups');
      failed = null;
      at = Date.now();
    } catch (err) {
      failed = err.message;
    } finally {
      loading = false;
    }
    // A password being typed or a choice being made isn't wiped by a refresh.
    if (!document.activeElement?.closest?.('#local-backups form')) redraw();
  }

  const list = (c) => KINDS.filter(([k]) => c?.[k]).map(([k, one]) => plural(c[k], one)).join(', ') || 'nothing';

  /** What a backup would bring next to what's here now. */
  function previewHtml(p) {
    if (!p.compatible) return `<div class="callout err small" role="alert">${esc(p.problem)}</div>`;
    return `<div class="bk-preview"><p class="small">Made ${p.exported_at ? esc(h.when(p.exported_at)) : 'on an unknown date'}${p.app_version ? ` by RunFex ${esc(p.app_version)}` : ''}. This version can read it.</p>
      <table class="bk-table"><thead><tr><th scope="col"></th><th scope="col">Here now, replaced</th><th scope="col">In the backup</th></tr></thead>
        <tbody>${KINDS.map(([k, one]) => `<tr><th scope="row">${esc(one[0].toUpperCase() + one.slice(1))}s</th><td>${p.now[k]}</td><td>${p.counts[k]}</td></tr>`).join('')}</tbody></table>
      ${p.notes.length ? `<ul class="small">${p.notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <p class="small">RunFex first keeps a recovery point: an exact copy of what’s here now, listed under Settings → Backup, so you can go back.</p></div>`;
  }

  const password = (id) => `<div class="field"><label for="${id}">Your password</label><input class="input" id="${id}" name="password" type="password" autocomplete="current-password" required maxlength="200"></div>`;
  const buttons = (label, tone = 'danger') => `<div class="form-actions"><button class="btn ${tone} small" type="submit">${label}</button><button class="btn ghost small" type="button" data-action="lb-close">Cancel</button></div><div class="error-text" data-error></div>`;

  function rowForm(b) {
    if (open.what === 'delete') {
      return `<form class="callout warn restore-box" data-form="lb-delete" data-id="${esc(b.id)}"><b>Delete this ${b.kind === 'recovery' ? 'recovery point' : 'backup'}?</b> This can’t be undone.${password('lb-pass')}${buttons('Delete it')}</form>`;
    }
    if (open.what === 'back') {
      return `<form class="callout warn restore-box" data-form="lb-back" data-id="${esc(b.id)}"><b>Go back to how RunFex was ${esc(h.when(b.created_at))}?</b> It happens the next time RunFex starts. Everything returns to that moment, including your sign-in password and keys as they were then. Only your limits on what leaves this computer stay as strict as they are now. What’s here now is kept as a recovery point too.${password('lb-pass')}${buttons('Go back at the next start')}</form>`;
    }
    return `<form class="callout warn restore-box" data-form="lb-restore" data-id="${esc(b.id)}"><b>Restore this backup?</b> It replaces everything in the app now. Your account and the Claude API key stay as they are.
      ${open.preview ? previewHtml(open.preview) : '<p class="small">Reading it…</p>'}${open.preview?.compatible ? `${password('lb-pass')}${buttons('Replace with this backup')}` : '<div class="form-actions"><button class="btn ghost small" type="button" data-action="lb-close">Close</button></div>'}</form>`;
  }

  function row(b) {
    const mine = open?.id === b.id;
    const back = view.going_back_to === b.id;
    const check = b.check ? (b.check.ok ? ` · Checked ${esc(h.rel(b.check.at))}, it’s fine` : ` · <span class="warn-text">${esc(b.check.problem)}</span>`) : '';
    const id = esc(b.id);
    const what = `from ${esc(h.when(b.created_at))}`;
    return `<div class="row bk-row"><div class="row-main"><div class="row-title">${esc(h.when(b.created_at))}</div>
        <div class="row-sub">${b.kind === 'recovery' ? 'Recovery point' : 'Backup'} · ${esc(REASONS[b.reason] ?? 'Origin unknown')} · ${esc(h.fmtBytes(b.size))}${b.app_version ? ` · RunFex ${esc(b.app_version)}` : ''}${check}</div>
        ${b.counts ? `<div class="row-sub faint">${esc(list(b.counts))}</div>` : ''}
        ${back ? '<div class="callout info small">RunFex goes back to this one the next time it starts. <button class="link" type="button" data-action="lb-back-off">Call it off</button></div>' : ''}
        ${mine ? rowForm(b) : ''}</div>
      ${mine || back ? '' : `<div class="row-end"><button class="btn small ghost" type="button" data-action="lb-check" data-id="${id}" aria-label="Check the one ${what}">Check</button>
        <button class="btn small" type="button" data-action="lb-open" data-what="${b.kind === 'recovery' ? 'back' : 'restore'}" data-id="${id}" aria-label="${b.kind === 'recovery' ? 'Go back to' : 'Restore'} the one ${what}">${b.kind === 'recovery' ? 'Go back…' : 'Restore…'}</button>
        <button class="btn small ghost" type="button" data-action="lb-open" data-what="delete" data-id="${id}" aria-label="Delete the one ${what}">${ICON.trash}</button></div>`}</div>`;
  }

  /** The part of the Backup card about this computer. */
  function block(d) {
    const wrap = (body) => `<div id="local-backups" class="local-backups"><b class="small">On this computer</b>${body}</div>`;
    if (d.demo) return wrap('<p class="muted small">Not part of the demo.</p>');
    if (!view) {
      if (!failed) load();
      return wrap(failed ? `<p class="small warn-text">${esc(failed)}</p>` : '<p class="muted small">Loading…</p>');
    }
    load();
    const opt = (v, label, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
    return wrap(`<p class="muted small">Copies in RunFex’s own data folder, for undoing a mistake. They don’t protect you if this computer’s disk fails or is lost: keep a downloaded backup somewhere else, or use cloud sync.</p>
      <form class="bk-schedule" data-form="lb-schedule">
        <div class="field"><label for="lb-every">Make one automatically</label><select class="input" id="lb-every" name="every">${Object.entries(EVERY).map(([v, l]) => opt(v, l, view.every)).join('')}</select></div>
        <div class="field"><label for="lb-keep">Scheduled backups to keep</label><select class="input" id="lb-keep" name="keep">${[0, 5, 10, 30].map((v) => opt(v, v ? `The newest ${v}` : 'All of them', view.keep)).join('')}</select></div>
        <button class="btn" type="submit">Save</button><div class="error-text" data-error></div>
      </form>
      <p class="faint small">${view.every === 'off' ? 'Nothing is made automatically.' : `${view.last_at ? `Last run ${esc(h.rel(view.last_at))}. ` : ''}Next ${esc(h.dueIn(view.next_at))}, while RunFex runs, if anything changed.`} Older scheduled backups are deleted only if you choose a number to keep. Ones you make and recovery points stay until you delete them.</p>
      ${view.last_error ? `<div class="callout warn small">The last scheduled backup didn’t work: ${esc(view.last_error)} RunFex tries again within the hour.</div>` : ''}
      <div class="form-actions"><button class="btn" type="button" data-action="lb-create">${ICON.plus ?? ''}Make a backup now</button></div>
      ${view.backups.length ? `<div class="rows">${view.backups.map(row).join('')}</div>` : '<p class="muted small">None yet.</p>'}
      <p class="fine">Backups never hold your password or keys. A recovery point does, protected the same way as in RunFex itself, so don’t copy one off this computer. Work you delete in RunFex stays in older copies until you delete those. <span class="stand-folder">${esc(view.folder)}</span></p>`);
  }

  const post = (path, body, method = 'POST') => h.api(`/api/local-backups/${path}`, { method, body });
  const update = (v) => {
    view = v;
    at = Date.now();
    redraw();
  };
  const close = () => {
    open = null;
    redraw();
  };

  return {
    block, previewHtml,
    /** Fills `el` with what restoring the picked file would do. */
    async previewFile(el, backup) {
      try {
        const p = await h.api('/api/restore/preview', { method: 'POST', body: { backup } });
        if (el.isConnected) el.innerHTML = previewHtml(p);
      } catch (err) {
        if (el.isConnected) el.innerHTML = `<div class="callout err small" role="alert">${esc(err.message)}</div>`;
      }
    },
    /** Whatever was restored, the list has a new recovery point. */
    changed() {
      open = null;
      at = 0;
    },
    actions: {
      async 'lb-create'(el) {
        el.disabled = true;
        try {
          update(await post('create', {}));
          h.toast('Backup made');
        } finally {
          if (el.isConnected) el.disabled = false;
        }
      },
      async 'lb-check'(el) {
        el.disabled = true;
        try {
          const r = await post('check', { id: el.dataset.id });
          update(r);
          h.toast(r.check.ok ? 'It’s whole, and this version can use it' : r.check.problem, !r.check.ok);
        } finally {
          if (el.isConnected) el.disabled = false;
        }
      },
      async 'lb-open'(el) {
        const { id, what } = el.dataset;
        open = { id, what, preview: null };
        redraw();
        if (what === 'restore') {
          let preview;
          try {
            preview = await post('preview', { id });
          } catch (err) {
            preview = { compatible: false, problem: err.message };
          }
          if (open?.id !== id || open.what !== what) return;
          open.preview = preview;
          redraw();
        }
        document.getElementById('lb-pass')?.focus();
      },
      'lb-close': close,
      async 'lb-back-off'() {
        update(await post('go-back', { id: null }));
        h.toast('RunFex starts as usual');
      },
      /** What a copy in the cloud holds, before replacing anything with it. */
      async 'cloud-preview'(el) {
        const form = el.closest('form');
        const out = form.querySelector('[data-preview]');
        const passphrase = form.elements.passphrase.value;
        if (!passphrase) {
          form.elements.passphrase.focus();
          return h.toast('Enter the copy’s passphrase to look inside.', true);
        }
        el.disabled = true;
        out.innerHTML = '<p class="small">Fetching and opening it…</p>';
        try {
          out.innerHTML = previewHtml(await h.api('/api/cloud-sync/preview', { method: 'POST', body: { id: form.dataset.id, passphrase } }));
        } catch (err) {
          out.innerHTML = `<div class="callout err small" role="alert">${esc(err.message)}</div>`;
        } finally {
          el.disabled = false;
        }
      },
    },
    forms: {
      async 'lb-schedule'(fd) {
        const v = await post('schedule', { every: fd.every, keep: Number(fd.keep) }, 'PUT');
        document.activeElement?.blur?.();
        update(v);
        h.toast(v.every === 'off' ? 'No automatic backups on this computer' : `RunFex makes a backup here ${EVERY[v.every].toLowerCase()}`);
      },
      async 'lb-delete'(fd, form) {
        const v = await post('delete', { id: form.dataset.id, password: fd.password });
        open = null;
        update(v);
        h.toast('Deleted');
      },
      async 'lb-back'(fd, form) {
        const v = await post('go-back', { id: form.dataset.id, password: fd.password });
        open = null;
        update(v);
        h.toast('Quit RunFex and open it again to go back');
      },
      async 'lb-restore'(fd, form) {
        const r = await post('restore', { id: form.dataset.id, password: fd.password });
        open = null;
        at = 0;
        await h.restored(r);
      },
    },
  };
}

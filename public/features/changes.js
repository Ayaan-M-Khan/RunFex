/**
 * "What changed" in a task's panel (server/changes.js): the files it changed, their diffs, and Put back with a preview
 * of what it would do. app.js passes in its helpers (`h`), adds `actions` to its own and draws `section` in the panel.
 */
const LABEL = { added: 'Added', changed: 'Changed', deleted: 'Deleted' };
const MANY = 5; // from this many files on, the list gets a search box and filters

export function createChanges(h) {
  const { S, esc, ICON, plural, fmtNum } = h;
  let cur = null; // the open panel's changes: { id, list, blocked, folder }
  let view = null; // how you're looking at them, kept while the panel redraws: { id, q, kind, open: Set of paths }
  let asking = null; // Put back's preview: { id, preview }, preview null while it loads
  let report = null; // the last Put back's leftovers: { id, skipped }

  const counts = (added, removed) => `<span class="chg-add">+${fmtNum(added)}</span> <span class="chg-del">−${fmtNum(removed)}</span>`;
  const fileAt = (el) => cur?.list[Number(el.dataset.i)];

  /** One file's diff: hunk headers, then lines kept, removed and added. */
  function diffHtml(f) {
    if (!f.diff) return `<p class="faint small chg-note">${esc(f.note ?? (f.binary ? 'Binary file: no line-by-line view.' : 'No line changes to show.'))}</p>`;
    const cls = (l) => (l.startsWith('@@') ? 'dh' : l.startsWith('… ') ? 'dm' : l[0] === '+' ? 'da' : l[0] === '-' ? 'dd' : '');
    // The lines sit in one box as wide as the longest line, so every line's tint reaches across when scrolled sideways.
    return `${f.note ? `<p class="faint small chg-note">${esc(f.note)}</p>` : ''}<pre class="diff" tabindex="0" aria-label="${esc(`Changes to ${f.path}`)}"><code>${f.diff.split('\n').map((l) => `<span class="${cls(l)}">${esc(l) || ' '}</span>`).join('')}</code></pre>`;
  }

  /** What can be done with a file, or why it can't be put back, above its diff. */
  function tools(f, i) {
    const copy = f.diff ? `<button class="btn small ghost" data-action="copy-diff" data-i="${i}">${ICON.copy}Copy diff</button>` : '';
    let note = '';
    let back = '';
    if (f.restored_at) note = `Put back ${h.rel(f.restored_at)}.${f.diff ? ' The diff shows what the task had changed.' : ''}`;
    else if (!S.data.demo && !cur.blocked) {
      if (f.can_put_back) back = `<button class="btn small ghost" data-action="put-back-file" data-i="${i}">${ICON.undo}${f.change === 'added' ? 'Delete this file' : f.change === 'deleted' ? 'Bring this file back' : 'Put back this file'}</button>`;
      else if (f.put_back_note) note = `Can’t be put back: ${f.put_back_note}.`;
    }
    if (!copy && !note && !back) return '';
    return `<div class="chg-tools">${note ? `<span class="faint small grow">${esc(note)}</span>` : ''}${back}${copy}</div>`;
  }

  /** A file's state in words, for the ones that aren't simply ready. */
  function state(f) {
    if (f.restored_at) return 'Put back';
    if (S.data.demo || cur.blocked) return '';
    return f.edited ? 'Changed since' : f.can_put_back ? '' : 'Can’t be put back';
  }

  const row = (f, i) => {
    const s = state(f);
    return `<li data-row="${i}"><details class="chg ${f.restored_at ? 'restored' : ''}" data-chg="${i}"><summary>
        <span class="chg-kind k-${esc(f.change)}">${esc(LABEL[f.change] ?? f.change)}</span>
        <code class="chg-path" title="${esc(f.path)}">${esc(f.path)}</code>
        <span class="chg-n">${s ? `<span class="chg-state">${s}</span>` : ''}${f.added != null ? counts(f.added, f.removed) : `<span class="faint">${f.binary ? 'Binary' : 'Not compared'}</span>`}</span></summary>
        <div class="chg-body"></div></details></li>`;
  };

  const shown = (f) => (view.kind === 'all' || f.change === view.kind) && f.path.toLowerCase().includes(view.q.trim().toLowerCase());

  function toolbar(files) {
    if (!files.length) return '';
    const kinds = ['added', 'changed', 'deleted'].filter((k) => files.some((f) => f.change === k));
    const find = files.length < MANY ? '' : `<input class="input chg-q" type="search" data-chg-q placeholder="Find a file" aria-label="Find a changed file" value="${esc(view.q)}">
      ${kinds.length > 1 ? `<div class="seg" role="group" aria-label="Which changes">${['all', ...kinds].map((k) => `<button type="button" class="seg-btn" data-action="changes-kind" data-kind="${k}" aria-pressed="${view.kind === k}">${k === 'all' ? 'All' : LABEL[k]} <span class="faint">${k === 'all' ? files.length : files.filter((f) => f.change === k).length}</span></button>`).join('')}</div>` : ''}`;
    return `<div class="chg-bar">${find}<span class="chg-bar-end">${files.length > 1 ? '<button class="btn small ghost" data-action="changes-expand"></button>' : ''}
      ${files.length > 1 && files.some((f) => f.diff) ? `<button class="btn small ghost" data-action="copy-diffs" title="Copy the diffs of the files listed">${ICON.copy}Copy diffs</button>` : ''}</span></div>`;
  }

  // ── Put back's preview ──
  const names = (list, line = (p) => `<code>${esc(p)}</code>`) => `<ul>${list.map((x) => `<li>${line(x)}</li>`).join('')}</ul>`;
  function group(title, list, line) {
    if (!list.length) return '';
    const head = `<b>${title}</b> <span class="faint">${list.length}</span>`;
    return list.length > 6 ? `<details class="pb-group"><summary>${head}</summary>${names(list, line)}</details>` : `<div class="pb-group">${head}${names(list, line)}</div>`;
  }
  function previewHtml(id) {
    const p = asking.preview;
    if (!p) return '<div class="pb-preview" role="status"><span class="faint small">Checking the files as they are now…</span></div>';
    const n = p.restore.length + p.remove.length + p.recreate.length + p.move.length + p.same.length;
    return `<div class="pb-preview" role="group" aria-label="Put back this task’s changes" tabindex="-1">
      <p>${n ? `<b>Put back ${plural(n, 'file')}?</b>${p.remove.length ? ` ${plural(p.remove.length, 'file')} will be deleted from the folder.` : ''}` : '<b>Nothing can be put back right now.</b>'}</p>
      ${group('Get their earlier contents', p.restore)}
      ${group('Deleted, because the task added them', p.remove)}
      ${group('Brought back', p.recreate)}
      ${group('Moved back', p.move, (m) => `<code>${esc(m.from)}</code> to <code>${esc(m.path)}</code>`)}
      ${group('Already as they were', p.same)}
      ${group('Left as they are', p.skip, (s) => `<code>${esc(s.path)}</code> · ${esc(s.why)}`)}
      ${p.more ? `<p class="fine">${plural(p.more, 'more file')} changed too, past the number RunFex keeps, and won’t be touched.</p>` : ''}
      <div class="form-actions">${n ? `<button class="btn small primary" data-action="confirm-put-back" data-id="${id}">${ICON.undo}Put back ${plural(n, 'file')}</button>` : ''}
        <button class="btn small ghost" data-action="cancel-put-back">${n ? 'Cancel' : 'Close'}</button></div></div>`;
  }

  /** The section in a task's panel. A file's diff is drawn when you open it, so a long list stays quick. */
  function section(c, t) {
    const id = t?.id ?? null;
    const demo = S.data.demo;
    cur = { id, list: c.list ?? [], blocked: c.put_back_blocked ?? null, folder: c.folder };
    if (view?.id !== id) view = { id, q: '', kind: 'all', open: new Set() };
    const files = cur.list;
    if (cur.blocked) asking = null;
    const head = c.files ? `${plural(c.files, 'file')} ${c.reviewed ? 'applied' : 'changed'} · ${counts(c.added, c.removed)}` : c.partial ? 'No changes found in the files RunFex could check' : 'No files changed';
    const back = files.filter((f) => f.restored_at).length;
    const open = asking?.id === id && id != null;
    const button = !t || !files.length || open || cur.blocked ? ''
      : demo ? `<button class="btn small" disabled title="Demo data is read-only">${ICON.undo}Put back</button>`
        : c.put_back_ready ? `<button class="btn small" data-action="put-back" data-id="${id}" title="See what would be undone in the folder">${ICON.undo}Put back…</button>` : '';
    const left = report?.id === id && report.skipped.length
      ? `<div class="callout warn pb-report"><b>Left as ${report.skipped.length === 1 ? 'it is' : 'they are'}:</b>${names(report.skipped, (s) => `<code>${esc(s.path)}</code> · ${esc(s.why)}`)}</div>` : '';
    // The list's state (filter, open rows) goes on once it's in the page.
    queueMicrotask(() => paint({ reopen: true }));
    return `<div class="section changes"><div class="chg-head"><h4>${c.reviewed ? 'Applied to your folder' : 'What changed'}</h4>${back ? `<span class="tag">${back === files.length && !c.more ? 'All put back' : `${plural(back, 'file')} put back`}</span>` : ''}${button}</div>
      <p class="chg-sum"><b>${head}</b> <span class="faint small">in <code>${esc(c.folder)}</code>, ${esc(h.when(c.from))} to ${esc(h.when(c.to))}</span></p>
      ${c.partial ? `<div class="callout info chg-partial">${ICON.info}<span><b>This list may be incomplete.</b> Part of the folder couldn’t be read, was a link, or was past the scan limit. RunFex lists only what it’s sure of, and Put back touches nothing else.</span></div>` : ''}
      ${c.left_out?.length ? `<p class="faint small">Not looked at, as this project is set up: ${c.left_out.map((x) => `<code>${esc(x)}</code>`).join(', ')}</p>` : ''}
      ${!demo && cur.blocked && files.some((f) => !f.restored_at) ? `<div class="callout info chg-blocked">${ICON.info}<span><b>Put back isn’t available.</b> ${esc(cur.blocked)}</span></div>` : ''}
      ${open ? previewHtml(id) : ''}${left}
      ${toolbar(files)}
      ${files.length ? `<ul class="chg-list">${files.map(row).join('')}</ul><p class="faint small chg-none" hidden>No changed file matches.</p>` : ''}
      ${c.more ? `<p class="fine">${plural(c.more, 'more file')} changed too; the first ${files.length} are listed.</p>` : ''}
      <p class="fine">${c.reviewed ? 'These are the files you accepted in the review.' : 'RunFex read the folder when the task started and again when it ended, without running anything in it. Changes you or other programs made there in that time are included.'} Earlier copies for putting files back are kept for 30 days.</p></div>`;
  }

  /** For a finished task that worked in a folder but has no list. */
  const missing = () => `<div class="section changes"><h4>What changed</h4><p class="muted small">RunFex has no list of the files this task changed. That happens when RunFex closes while a task is running. Look in the folder itself to see what it did.</p></div>`;

  function fill(box) {
    const i = Number(box.dataset.chg);
    const f = cur?.list[i];
    const body = box.querySelector('.chg-body');
    if (body && f && !body.childElementCount) body.innerHTML = tools(f, i) + diffHtml(f);
  }

  /** Applies the filter to the list on the page, and just after it's drawn, opens the rows that were open. */
  function paint({ reopen = false } = {}) {
    const root = document.querySelector('.section.changes');
    if (!root || !cur) return;
    let n = 0;
    let opened = 0;
    for (const li of root.querySelectorAll('[data-row]')) {
      const f = cur.list[Number(li.dataset.row)];
      const show = shown(f);
      li.hidden = !show;
      const box = li.firstElementChild;
      if (reopen && view.open.has(f.path)) box.open = true;
      if (show) {
        n += 1;
        if (box.open) opened += 1;
      }
    }
    const none = root.querySelector('.chg-none');
    if (none) none.hidden = n > 0;
    const all = root.querySelector('[data-action="changes-expand"]');
    if (all) {
      all.textContent = n && opened === n ? 'Collapse all' : 'Expand all';
      all.disabled = !n;
    }
    for (const b of root.querySelectorAll('[data-action="changes-kind"]')) b.setAttribute('aria-pressed', String(b.dataset.kind === view.kind));
  }

  // toggle doesn't bubble, so this listens while capturing.
  document.addEventListener('toggle', (e) => {
    const box = e.target;
    const f = box.matches?.('details.chg') ? cur?.list[Number(box.dataset.chg)] : null;
    if (!f) return;
    if (box.open) {
      view.open.add(f.path);
      fill(box);
    } else view.open.delete(f.path);
    paint();
  }, true);
  document.addEventListener('input', (e) => {
    if (e.target.dataset?.chgQ === undefined || !view) return;
    view.q = e.target.value;
    paint();
  });

  async function copyText(text, el) {
    try {
      await navigator.clipboard.writeText(text);
      h.toast('Copied');
    } catch {
      h.toast('Couldn’t copy. Select the text and press Ctrl+C.', true);
    }
    el.focus();
  }
  const asPatch = (f) => (f.diff ? `--- ${f.change === 'added' ? '/dev/null' : `a/${f.path}`}\n+++ ${f.change === 'deleted' ? '/dev/null' : `b/${f.path}`}\n${f.diff}\n` : `${LABEL[f.change] ?? f.change}: ${f.path} (${f.note ?? 'no diff'})\n`);

  /** After putting files back: says how it went, keeps what was left alone (and why) in the panel, and redraws it. */
  async function finished(id, r) {
    const n = r.put_back?.length ?? 0;
    const left = r.skipped?.length ?? 0;
    report = { id, skipped: r.skipped ?? [] };
    h.toast(n ? `Put back ${plural(n, 'file')}${left ? `; ${left} left as ${left === 1 ? 'it is' : 'they are'}` : ''}` : 'Nothing was put back. The panel says why.', !n);
    await h.load({ force: true });
    await h.openTask(id, { refresh: true });
  }
  const focusIn = (sel) => document.querySelector(`.section.changes ${sel}`)?.focus();
  const redraw = (id) => h.openTask(id, { refresh: true });

  const actions = {
    'changes-kind'(el) {
      view.kind = el.dataset.kind;
      paint();
    },
    'changes-expand'(el) {
      const boxes = [...document.querySelectorAll('.section.changes [data-row]:not([hidden]) > details')];
      const open = !boxes.every((b) => b.open);
      for (const b of boxes) b.open = open;
      el.focus();
    },
    'copy-diff': (el) => copyText(asPatch(fileAt(el)), el),
    'copy-diffs': (el) => copyText(cur.list.filter(shown).map(asPatch).join('\n'), el),
    // All of a task's changes: what would happen to each file first, then the button that does it.
    async 'put-back'(el) {
      const id = Number(el.dataset.id);
      report = null;
      asking = { id, preview: null };
      el.disabled = true;
      try {
        const preview = await h.api(`/api/tasks/${id}/put-back`);
        if (S.openTask?.id !== id || asking?.id !== id) return;
        asking = { id, preview };
        await redraw(id);
        focusIn('.pb-preview');
      } catch (err) {
        asking = null;
        if (S.openTask?.id === id) await redraw(id);
        throw err;
      }
    },
    async 'cancel-put-back'() {
      const id = asking?.id;
      asking = null;
      if (id == null) return;
      await redraw(id);
      focusIn('[data-action="put-back"]');
    },
    async 'confirm-put-back'(el) {
      el.disabled = true;
      const id = Number(el.dataset.id);
      try {
        const r = await h.api(`/api/tasks/${id}/put-back`, { method: 'POST', body: {} });
        asking = null;
        await finished(id, r);
      } catch (err) {
        asking = null;
        await redraw(id);
        throw err;
      }
    },
    'put-back-file'(el) {
      const f = fileAt(el);
      if (!f) return;
      const q = f.change === 'added' ? `Delete ${f.path}, which the task added?` : f.change === 'deleted' ? `Bring back ${f.path}, which the task deleted or moved?` : `Put back ${f.path} as it was before the task?`;
      const box = el.closest('.chg-tools');
      box.innerHTML = `<span class="small grow">${esc(q)}</span>
        <button class="btn small primary" data-action="confirm-put-back-file" data-i="${el.dataset.i}">${f.change === 'added' ? 'Delete' : 'Put back'}</button><button class="btn small ghost" data-action="cancel-put-back-file" data-i="${el.dataset.i}">Cancel</button>`;
      box.querySelector('.btn.primary')?.focus();
    },
    'cancel-put-back-file'(el) {
      const box = el.closest('.chg-body');
      el.closest('.chg-tools').outerHTML = tools(fileAt(el), Number(el.dataset.i));
      box.querySelector('[data-action="put-back-file"]')?.focus();
    },
    async 'confirm-put-back-file'(el) {
      const f = fileAt(el);
      const { id } = cur ?? {};
      if (!f || !id) return;
      el.disabled = true;
      try {
        await finished(id, await h.api(`/api/tasks/${id}/put-back`, { method: 'POST', body: { paths: [f.path] } }));
      } catch (err) {
        await redraw(id);
        throw err;
      }
    },
  };

  /** Opens one file's diff in the panel, whatever the list was filtered to, and returns its row; null when it's not listed. */
  function reveal(id, path) {
    if (cur?.id !== Number(id)) return null;
    const i = cur.list.findIndex((f) => f.path === path);
    if (i < 0) return null;
    view.q = '';
    view.kind = 'all';
    view.open.add(path);
    const q = document.querySelector('.section.changes [data-chg-q]');
    if (q) q.value = '';
    paint({ reopen: true });
    return document.querySelector(`.section.changes [data-chg="${i}"]`);
  }

  /** When the panel closes. */
  function reset() {
    cur = null;
    view = null;
    asking = null;
    report = null;
  }

  return { section, missing, diffHtml, actions, reset, reveal };
}

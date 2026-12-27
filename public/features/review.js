/**
 * Working in a separate copy: the "How it may change this folder" choice in the forms, and the review of what an AI
 * changed there (server/workspaces.js, server/workspace-review.js). app.js passes in its helpers (`h`), draws `section`
 * in a task's panel and adds `actions` to its own.
 */
const LABEL = { added: 'Added', changed: 'Changed', deleted: 'Deleted' };
const STATE = { pending: 'Not decided', applied: 'Applied', partly: 'Partly applied', rejected: 'Rejected', beside: 'Saved next to yours', kept: 'On the branch', discarded: 'Thrown away' };
const ENDED = {
  applied: 'Review finished. The files marked Applied are in your folder.',
  kept: 'Review finished. The changes were kept on a Git branch.',
  rejected: 'Review finished. Nothing was applied to your folder.',
  discarded: 'The remaining changes were thrown away.',
  none: 'Nothing was left to review. Your folder wasn’t changed.',
  gone: 'The separate copy is no longer on this computer, so nothing more can be applied.',
};
const MANY = 5; // from this many files on, the list gets a search box and filters

/** How a task may change its folder, in the words the forms and panels use. */
export const WAYS = {
  direct: ['Apply directly', 'The AI changes the files in your folder as it works. Put back can undo most of it.'],
  review: ['Review before applying', 'The AI works in a separate copy. Nothing is in your folder until you accept it.'],
  branch: ['Separate Git branch and folder', 'Like a review, on its own Git branch, which you can also keep. Nothing is pushed or merged.'],
  read: ['Read only', 'The AI can read the folder and answer, but not change anything in it.'],
};
export const wayText = (iso, team = false) => (iso === 'read' ? 'May read files only'
  : iso ? `${team ? 'The team works' : 'Works'} in a separate copy${iso === 'branch' ? ' on its own Git branch' : ''}. Your folder changes only when you accept something.` : null);

/** For a row in the task list: what waits for you. */
export const reviewNote = (t, { plural }) => (t.review?.id && t.review.state === 'open' && t.review.pending ? ` · <span class="warn-text">${plural(t.review.pending, 'change')} to review</span>` : '');
/** Changes when the open panel has to be drawn again. */
export const reviewSig = (t) => (t.review ? `${t.review.id}${t.review.state}${t.review.pending}` : '');

export function createReview(h) {
  const { S, esc, ICON, plural, fmtNum, api } = h;
  let cur = null; // the review on screen: { key, id, taskId, data, error }
  let view = null; // how you're looking at it, kept while the panel redraws: { key, q, kind, open: Set, decided }
  let ask = null; // a question before something that can't be undone: 'discard' | 'finish' | 'reject' | `theirs:<path>`
  let left = []; // files Accept all left alone, and why
  let bodies = new Map(); // path -> { v, side, data | error }
  let turn = 0;

  const counts = (a, r) => (a == null ? '' : `<span class="chg-add">+${fmtNum(a)}</span> <span class="chg-del">−${fmtNum(r)}</span>`);
  const root = () => document.querySelector('.section.review');
  const box = () => document.getElementById('review-box');
  const list = () => cur?.data?.files ?? [];
  const n = (v) => (Array.isArray(v) ? v.length : Number(v) || 0);
  const names = (l) => `<ul>${l.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  const callout = (kind, html) => `<div class="callout ${kind}">${kind === 'info' ? ICON.info : ICON.warn}<div class="min0">${html}</div></div>`;

  // ── One file ──
  const mark = (end) => (end === 'crlf' ? 'CRLF' : end === 'lf' ? 'LF' : 'no line break');
  function lines(hunk) {
    const mixed = new Set(hunk.lines.map((l) => l[2])).size > 1; // say it only where line ends are part of the change
    return hunk.lines.map(([op, text, end]) => `<span class="${op === '+' ? 'da' : op === '-' ? 'dd' : ''}">${esc(op + text)}${mixed ? `<i class="rv-end"> ${mark(end)}</i>` : ''}</span>`).join('')
      + (hunk.cut ? '<span class="dm">… more lines aren’t shown here</span>' : '');
  }
  const canDecide = () => !S.data.demo && !cur.data.blocked;

  function changesHtml(f, i, d) {
    if (d.note) return `<p class="faint small chg-note">${esc(d.note)}.</p>`;
    const parts = f.change === 'changed' && d.hunks.length > 1 && !f.conflict && !f.same;
    return d.hunks.map((k) => `<div class="rv-hunk"><div class="rv-hunk-head"><code>${esc(k.header)}</code>${parts ? `<span class="rv-pair">
        ${canDecide() ? `<button class="btn small ghost" data-action="rv-hunk" data-do="accept" data-i="${i}" data-hunk="${k.i}" aria-label="Accept part ${k.i + 1} of ${esc(f.path)}">${ICON.check}Accept part</button>` : ''}
        <button class="btn small ghost" data-action="rv-hunk" data-do="reject" data-i="${i}" data-hunk="${k.i}" aria-label="Reject part ${k.i + 1} of ${esc(f.path)}">${ICON.x}Reject part</button></span>` : ''}</div>
      <pre class="diff" tabindex="0" aria-label="${esc(`Part ${k.i + 1} of the changes to ${f.path}`)}"><code>${lines(k)}</code></pre></div>`).join('');
  }

  function conflictHtml(f, i) {
    const c = f.conflict;
    if (!c) return f.same ? '<p class="faint small chg-note">Your folder already has exactly this. Accepting it only marks it as decided.</p>' : '';
    const asking = ask === `theirs:${f.path}`;
    const free = c.kind !== 'blocked' && canDecide();
    return `<div class="rv-conflict" role="group" aria-label="${esc(`Conflict in ${f.path}`)}"><p><b>${ICON.warn}Your file is different now.</b> The AI didn’t start from what is in your folder: ${esc(c.why)}. Nothing is overwritten until you choose.</p>
      ${asking ? `<p>Your version will be replaced, and RunFex can’t keep a copy of it to put back.</p><div class="form-actions"><button class="btn small danger" data-action="rv-file" data-do="theirs" data-sure="1" data-i="${i}">Replace my file</button><button class="btn small ghost" data-action="rv-cancel">Cancel</button></div>`
        : `<div class="form-actions"><button class="btn small" data-action="rv-file" data-do="mine" data-i="${i}">Keep mine</button>
        ${free ? `<button class="btn small" data-action="rv-file" data-do="theirs" data-i="${i}">${f.change === 'deleted' ? 'Delete it anyway' : 'Take the AI’s'}</button>${f.change === 'deleted' ? '' : `<button class="btn small" data-action="rv-file" data-do="beside" data-i="${i}">Save the AI’s next to mine</button>`}` : ''}</div>`}</div>`;
  }

  function bodyHtml(f, i) {
    const b = bodies.get(f.path);
    const side = b?.side ?? 'changes';
    const sides = [['changes', 'Changes'], ...(f.change === 'added' ? [] : [['original', 'Original']]), ...(f.change === 'deleted' ? [] : [['proposed', 'Proposed']])];
    const diffable = f.added != null;
    const tools = `<div class="chg-tools">${diffable ? `<div class="seg" role="group" aria-label="${esc(`What to show of ${f.path}`)}">${sides.map(([k, v]) => `<button type="button" class="seg-btn" data-action="rv-side" data-side="${k}" data-i="${i}" aria-pressed="${side === k}">${v}</button>`).join('')}</div>` : ''}
      <span class="rv-pair">${diffable ? `<button class="btn small ghost" data-action="rv-copy" data-i="${i}">${ICON.copy}Copy diff</button>` : ''}
      ${f.conflict ? '' : `<button class="btn small ghost" data-action="rv-file" data-do="reject" data-i="${i}">${ICON.x}Reject</button>${canDecide() ? `<button class="btn small" data-action="rv-file" data-do="accept" data-i="${i}">${ICON.check}Accept${f.change === 'deleted' ? ' deletion' : ''}</button>` : ''}`}</span></div>`;
    const once = canDecide() && !f.conflict && !f.same && !f.put_back ? '<p class="faint small chg-note">Put back can’t undo this one later: RunFex keeps earlier copies of ordinary text files only.</p>' : '';
    const text = !b || b.loading ? '<p class="faint small chg-note" role="status">Reading the file…</p>'
      : b.error ? `<p class="err-text small chg-note">${esc(b.error)}</p>`
        : side === 'changes' ? changesHtml(f, i, b.data)
          : b.data.text ? `<pre class="diff" tabindex="0" aria-label="${esc(`${side === 'original' ? 'Original' : 'Proposed'} ${f.path}`)}"><code>${b.data.text.replace(/\r?\n$/, '').split(/\r?\n/).map((l) => `<span>${esc(l) || ' '}</span>`).join('')}</code></pre>` : '<p class="faint small chg-note">An empty file.</p>';
    return conflictHtml(f, i) + tools + once + text;
  }

  const row = (f, i) => `<li data-rv-row="${i}"><details class="chg" data-rv="${i}" ${view.open.has(f.path) ? 'open' : ''}><summary>
      <span class="chg-kind k-${esc(f.change)}">${esc(LABEL[f.change] ?? f.change)}</span><code class="chg-path" title="${esc(f.path)}">${esc(f.path)}</code>
      <span class="chg-n">${f.conflict ? '<span class="rv-state warn-text">Conflict</span>' : f.same ? '<span class="chg-state">Same as yours</span>' : ''}${f.added != null ? counts(f.added, f.removed) : `<span class="faint">${f.secret ? 'Hidden' : 'Not compared'}</span>`}</span></summary>
      <div class="chg-body">${view.open.has(f.path) ? bodyHtml(f, i) : ''}</div></details></li>`;

  // ── The whole review ──
  function toolbar(files) {
    const kinds = ['added', 'changed', 'deleted'].filter((k) => files.some((f) => f.change === k));
    const conflicts = files.filter((f) => f.conflict).length;
    const seg = [['all', 'All', files.length], ...(kinds.length > 1 ? kinds.map((k) => [k, LABEL[k], files.filter((f) => f.change === k).length]) : []), ...(conflicts ? [['conflict', 'Conflicts', conflicts]] : [])];
    if (files.length < 2) return '';
    return `<div class="chg-bar">${files.length < MANY ? '' : `<input class="input chg-q" type="search" data-rv-q placeholder="Find a file" aria-label="Find a file in this review" value="${esc(view.q)}">
      ${seg.length > 1 ? `<div class="seg" role="group" aria-label="Which files">${seg.map(([k, v, c]) => `<button type="button" class="seg-btn" data-action="rv-kind" data-kind="${k}" aria-pressed="${view.kind === k}">${v} <span class="faint">${c}</span></button>`).join('')}</div>` : ''}`}
      <span class="chg-bar-end"><button class="btn small ghost" data-action="rv-expand"></button><button class="btn small ghost" data-action="rv-copy-all" title="Copy the diffs of the files listed">${ICON.copy}Copy diffs</button></span></div>`;
  }
  const shown = (f) => (view.kind === 'all' || (view.kind === 'conflict' ? Boolean(f.conflict) : f.change === view.kind)) && f.path.toLowerCase().includes(view.q.trim().toLowerCase());

  function leftOut(l) {
    if (!l) return '';
    const some = (v, one, why) => (n(v) ? `${plural(n(v), one)} ${why}` : '');
    const parts = [
      n(l.secret) ? `${plural(n(l.secret), 'file')} that may hold passwords or keys${l.secret_names?.length ? `, such as ${l.secret_names.slice(0, 3).map((x) => `<code>${esc(x)}</code>`).join(', ')}` : ''}` : '',
      some(l.links, 'link', 'to other places'), some(l.nested, 'repository', 'inside this one').replace('repositorys', 'repositories'),
      some(l.ignored, 'file', 'that Git ignores'), some(l.unread, 'file', 'that couldn’t be read'),
      l.folders?.length ? `Folders of generated files: ${l.folders.slice(0, 6).map((x) => `<code>${esc(x)}</code>`).join(', ')}` : '',
    ].filter(Boolean);
    return parts.length ? `<details class="rv-more"><summary>What the AI didn’t have in its copy</summary>${names(parts)}</details>` : '';
  }

  function decidedHtml(rows) {
    if (!rows.length) return '';
    return `<details class="rv-more" data-rv-decided ${view.decided ? 'open' : ''}><summary>Already decided <span class="faint">${rows.length}</span></summary><ul class="chg-list rv-done">${rows.map((r) => `<li><span class="chg-kind k-${esc(r.change)}">${esc(LABEL[r.change] ?? r.change)}</span>
        <span class="min0"><code class="chg-path" title="${esc(r.path)}">${esc(r.path)}</code>${r.note ? `<span class="faint small block">${esc(r.note)}</span>` : ''}</span><span class="chg-state small">${esc(STATE[r.state] ?? r.state)}</span>
        ${r.can_undo && cur.data.state === 'open' ? `<button class="btn small ghost" data-action="rv-undo" data-path="${esc(r.path)}" aria-label="${esc(`Bring back what you rejected in ${r.path}`)}">${ICON.undo}Undo reject</button>` : ''}</li>`).join('')}</ul></details>`;
  }

  /** A finished, restored or handed-over review: to look at only. */
  function recordHtml(rec) {
    if (!rec?.files?.length) return '';
    return `<ul class="chg-list">${rec.files.map((f) => `<li><details class="chg"><summary><span class="chg-kind k-${esc(f.change)}">${esc(LABEL[f.change] ?? f.change)}</span><code class="chg-path" title="${esc(f.path)}">${esc(f.path)}</code>
        <span class="chg-n"><span class="chg-state">${esc(STATE[f.state] ?? f.state)}</span>${counts(f.added, f.removed)}</span></summary><div class="chg-body">${h.diffHtml({ path: f.path, diff: f.diff, note: f.note ?? (f.diff ? null : 'The lines weren’t kept') })}</div></details></li>`).join('')}</ul>
      ${rec.more ? `<p class="fine">${plural(rec.more, 'more file')} aren’t listed.</p>` : ''}`;
  }

  const wrap = (title, tag, html) => `<div class="section changes review" aria-busy="${Boolean(cur.busy)}"><div class="chg-head"><h4>${title}</h4>${tag ? `<span class="tag">${tag}</span>` : ''}</div>${html}</div>`;

  function html() {
    if (cur.error) return wrap('Review', '', `${callout('warn', esc(cur.error))}<button class="btn small" data-action="rv-reload">Try again</button>`);
    const d = cur.data;
    if (!d) return wrap('Review', '', '<p class="muted small" role="status">Reading the changes…</p>');
    const files = d.files ?? [];
    if (d.imported) return wrap('Review', 'To look at only', `<p class="muted small">This came from a backup. The separate copy isn’t part of a backup, so nothing here can be applied.</p>${recordHtml(d.record)}`);
    if (d.moved_to) return wrap('Review', 'Continued', `<p class="muted small">The follow-up <button class="link" data-action="open-task" data-id="${d.moved_to.id}">${esc(d.moved_to.name)}</button> went on in the same separate copy. Review everything there.</p>${recordHtml(d.record)}`);
    if (d.working) return wrap('Separate copy', 'In progress', `<p class="muted small">The AI works in a separate copy${d.branch ? ` on the branch <code>${esc(d.branch)}</code>` : ''}. Your folder isn’t changed. When it’s done, you review its changes here.</p>`);
    if (d.state !== 'open') return wrap('Review', '', `<p class="muted small">${ENDED[d.state] ?? 'This review is finished.'}${d.state === 'kept' && d.branch ? ` The branch is <code>${esc(d.branch)}</code>${d.commit ? ` (${esc(d.commit.slice(0, 8))})` : ''}. Nothing was pushed or merged.` : ''}</p>${recordHtml(d.record)}`);

    const added = files.reduce((a, f) => a + (f.added ?? 0), 0);
    const removed = files.reduce((a, f) => a + (f.removed ?? 0), 0);
    const conflicts = files.filter((f) => f.conflict).length;
    const ready = files.length - conflicts;
    const once = files.filter((f) => !f.conflict && !f.same && !f.put_back).length;
    const who = d.task ? `${esc(d.task.by)} made these changes${cur.taskId ? '' : ` in “${esc(d.task.name)}”`}` : `An AI made these changes in “${esc(d.name ?? 'a task that’s no longer here')}”`;
    const notes = [
      d.blocked ? callout('warn', `<b>These can’t be applied.</b> ${esc(d.blocked)}`) : '',
      d.commit ? callout('info', `<b>Kept on <code>${esc(d.branch)}</code></b> (${esc(d.commit.slice(0, 8))}). Nothing was pushed or merged.${files.length ? ' What’s still listed here isn’t on it.' : ''}`) : '',
      d.task?.status === 'failed' ? callout('warn', 'The task didn’t finish, so these changes may be incomplete.') : '',
      d.partial ? callout('warn', 'Part of the separate copy couldn’t be read, so this list may be incomplete.') : '',
      d.plain_why ? callout('info', `This is a plain copy, not a Git one. ${esc(d.plain_why)}`) : '',
      d.dirty && !d.include ? callout('info', `The AI worked from your last commit. ${plural(d.dirty, 'file')} you hadn’t committed ${d.dirty === 1 ? 'was' : 'were'} not in its copy, so changes to ${d.dirty === 1 ? 'it' : 'them'} show up as conflicts.`) : '',
      left.length ? callout('warn', `<b>${plural(left.length, 'file')} left for you to decide:</b>${names(left.map((x) => `<code>${esc(x.path)}</code> · ${esc(x.why)}`))}`) : '',
    ].join('');
    const bulk = !files.length ? '' : ask === 'reject'
      ? `<div class="rv-ask" role="group" aria-label="Reject all"><span class="grow">Reject ${plural(files.length, 'file')}? Until you finish the review, you can undo that.</span><button class="btn small" data-action="rv-all" data-do="reject">Reject all</button><button class="btn small ghost" data-action="rv-cancel">Cancel</button></div>`
      : `<div class="form-actions rv-bulk">${canDecide() && ready ? `<button class="btn small primary" data-action="rv-all" data-do="accept">${ICON.check}Accept ${conflicts ? `${plural(ready, 'file')} without a conflict` : files.length === 1 ? 'it' : `all ${fmtNum(files.length)} files`}</button>` : ''}
          <button class="btn small" data-action="rv-ask" data-what="reject">${ICON.x}Reject ${files.length === 1 ? 'it' : 'all'}</button>${canDecide() && once ? `<span class="faint small">Put back can’t undo ${once === files.length ? 'these' : `${fmtNum(once)} of these`}.</span>` : ''}</div>`;
    const extra = d.unreviewed?.length ? `<details class="rv-more" open><summary>Also changed in the copy, not part of this review <span class="faint">${d.unreviewed.length}</span></summary><p class="small muted">RunFex can’t apply these. Open the separate folder if you need something from them.</p>${names(d.unreviewed.slice(0, 30).map((x) => `<code>${esc(x)}</code>`))}${d.unreviewed.length > 30 ? `<p class="fine">and ${plural(d.unreviewed.length - 30, 'more')}</p>` : ''}</details>` : '';
    const git = d.kind === 'git';
    const ways = ask === 'discard'
      ? `<div class="callout err inline rv-ask" role="group" aria-label="Discard"><span class="grow">${files.length ? `Throw away the changes to ${plural(files.length, 'file')} and delete the separate copy?` : 'Delete the separate copy?'} It can’t be undone.</span><button class="btn small danger" data-action="rv-discard">Discard</button><button class="btn small ghost" data-action="rv-cancel">Keep</button></div>`
      : ask === 'finish' ? `<div class="callout err inline rv-ask" role="group" aria-label="Finish the review"><span class="grow">The copy still holds files that weren’t part of the review. Delete them with it?</span><button class="btn small danger" data-action="rv-finish" data-sure="1">Delete and finish</button><button class="btn small ghost" data-action="rv-cancel">Keep</button></div>`
        : `<div class="form-actions rv-ways">${!files.length ? `<button class="btn small primary" data-action="rv-finish">Finish review</button>` : ''}
          ${git && !(d.commit && files.every((f) => f.secret)) ? `<button class="btn small ghost" data-action="rv-branch" title="Commits the changes to ${esc(d.branch)}. Your own branch isn’t touched.">Keep as a branch</button>` : ''}
          ${files.length ? `<button class="btn small ghost" data-action="rv-patch">${ICON.download}Save as patch</button>` : ''}
          ${S.data.desktop_app && d.copy ? `<button class="btn small ghost" data-action="rv-open">${ICON.folder}Open the separate folder</button>` : ''}
          <button class="btn small ghost" data-action="rv-ask" data-what="discard">${ICON.trash}Discard…</button></div>`;
    return wrap('Review the changes', files.length ? `${plural(files.length, 'file')} waiting` : 'All decided', `
      <p class="chg-sum">${files.length ? `<b>${plural(files.length, 'file')}${files.some((f) => f.added != null) ? ` · ${counts(added, removed)}` : ''}</b> ` : ''}<span class="muted small">${files.length ? `${who} in a separate copy. Nothing is in <code>${esc(d.folder)}</code> until you accept it.` : d.decided.length ? 'Every file is decided. Finishing removes the separate copy; until then you can undo what you rejected.' : 'There are no changes to files here.'}</span></p>
      ${git ? `<p class="faint small rv-branch">Branch <code>${esc(d.branch)}</code>, from ${d.detached ? 'the commit you had checked out' : `<code>${esc(d.from_branch)}</code>`}${d.included ? `, with ${plural(d.included, 'file')} you hadn’t committed` : ''}.</p>` : ''}
      ${notes}${bulk}${toolbar(files)}
      ${files.length ? `<ul class="chg-list">${files.map(row).join('')}</ul><p class="faint small rv-none" hidden>No file matches.</p>` : ''}
      ${extra}${decidedHtml(d.decided)}${leftOut(d.left_out)}${ways}`);
  }

  function draw() {
    if (!box() || !cur) return;
    const at = focusKey();
    box().innerHTML = html();
    paint();
    if (at) refocus(at);
    for (const f of list()) if (view.open.has(f.path)) loadBody(f);
  }

  /** What has the focus in the review, so that drawing it again can give it back. */
  function focusKey() {
    const el = document.activeElement;
    if (!el || !box()?.contains(el)) return null;
    if (el.dataset.rvQ !== undefined) return { q: true, from: el.selectionStart, to: el.selectionEnd };
    const file = el.closest('details[data-rv]');
    const attrs = Object.entries(el.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v)}"]`).join('');
    return { sel: attrs || el.localName, file: file ? file.dataset.rv : null };
  }
  function refocus(at) {
    const el = at.q ? box().querySelector('[data-rv-q]') : (at.file != null ? box().querySelector(`details[data-rv="${at.file}"]`) : box())?.querySelector(at.sel);
    el?.focus({ preventScroll: true });
    if (at.q) el?.setSelectionRange(at.from, at.to);
  }

  /** Applies the search and filter to the list on the page. */
  function paint() {
    const el = root();
    if (!el) return;
    let seen = 0;
    let open = 0;
    for (const li of el.querySelectorAll('[data-rv-row]')) {
      const ok = shown(list()[Number(li.dataset.rvRow)]);
      li.hidden = !ok;
      if (ok) {
        seen += 1;
        if (li.firstElementChild.open) open += 1;
      }
    }
    const none = el.querySelector('.rv-none');
    if (none) none.hidden = seen > 0;
    const all = el.querySelector('[data-action="rv-expand"]');
    if (all) {
      all.textContent = seen && open === seen ? 'Collapse all' : 'Expand all';
      all.disabled = !seen;
    }
    for (const b of el.querySelectorAll('[data-action="rv-kind"]')) b.setAttribute('aria-pressed', String(b.dataset.kind === view.kind));
  }
  function drawFile(path) {
    const i = list().findIndex((f) => f.path === path);
    const body = root()?.querySelector(`details[data-rv="${i}"] > .chg-body`);
    if (!body) return;
    const at = body.contains(document.activeElement) ? focusKey() : null;
    body.innerHTML = bodyHtml(list()[i], i);
    if (at) refocus(at);
  }

  const fileUrl = (f, side) => `/api/workspaces/${cur.id}/file?path=${encodeURIComponent(f.path)}${side === 'changes' ? '' : `&side=${side}`}`;
  async function loadBody(f, side = bodies.get(f.path)?.side ?? 'changes') {
    const b = bodies.get(f.path);
    if (b && b.v === f.v && b.side === side && !b.error) return;
    const mine = { v: f.v, side, loading: true };
    bodies.set(f.path, mine);
    drawFile(f.path);
    try {
      mine.data = await api(fileUrl(f, side));
    } catch (err) {
      mine.error = err.message;
    }
    mine.loading = false;
    if (bodies.get(f.path) === mine) drawFile(f.path);
  }

  async function read() {
    const mine = ++turn;
    const at = cur;
    try {
      const data = at.id ? await api(`/api/workspaces/${at.id}`) : (await api(`/api/tasks/${at.taskId}`)).review;
      if (mine !== turn || cur !== at) return;
      if (!cur.error && JSON.stringify(data) === JSON.stringify(cur.data)) return; // nothing new to draw
      cur.data = data;
      cur.error = null;
    } catch (err) {
      if (mine !== turn || cur !== at) return;
      cur.error = err.message;
    }
    draw();
  }
  function show(id, taskId) {
    const key = `${id}:${taskId}`;
    if (cur?.key !== key) {
      reset();
      cur = { key, id, taskId, data: null, error: null };
      view = { key, q: '', kind: 'all', open: new Set(), decided: false };
    }
    queueMicrotask(() => {
      draw();
      read();
    });
    return '<div id="review-box"></div>';
  }

  /** In a task's panel. What was read before shows at once, then what the server says now. */
  function section(t) {
    if (S.data.demo) return '';
    if (t.review) return show(t.review.id, t.id);
    if (!['review', 'branch'].includes(t.isolation) || !['queued', 'running'].includes(t.status)) return '';
    return `<div class="section changes review"><div class="chg-head"><h4>Separate copy</h4></div><p class="muted small">${t.status === 'queued' ? 'The AI will work' : 'The AI works'} in a separate copy${t.isolation === 'branch' ? ' on its own Git branch' : ''}. Your folder isn’t changed. When it’s done, you review its changes here.</p></div>`;
  }

  /** A review whose task is gone opens by itself. */
  function openAlone(id) {
    h.openPanel(S.data.reviews.find((r) => r.id === id)?.name ?? 'Review', show(id, null), { wide: true });
  }

  /** Tasks page: what waits for you, including reviews whose task is gone. */
  function waitingCard() {
    const l = (S.data.reviews ?? []).filter((r) => r.pending || !r.task_id);
    if (S.data.demo || !l.length) return '';
    return `<section class="card rv-waiting" aria-labelledby="rv-w-title"><div class="card-head"><h3 id="rv-w-title">Waiting for your review</h3><span class="aside">Not in your folders yet</span></div><div class="rows">${l.slice(0, 5).map((r) => `<button class="row" data-action="${r.task_id ? 'open-task' : 'rv-alone'}" data-id="${esc(r.task_id ?? r.id)}">
        <div class="row-main"><div class="row-title">${esc(r.name)}</div><div class="row-sub"><code>${esc(r.folder)}</code></div></div><span class="small">${r.pending ? plural(r.pending, 'file') : 'Nothing left'}</span>${ICON.chevron}</button>`).join('')}</div>${l.length > 5 ? `<p class="fine">and ${plural(l.length - 5, 'more task')} below</p>` : ''}</section>`;
  }

  // ── Deciding ──
  /** Sends a decision, shows what the server answers, and keeps the focus near where you were. */
  async function act(url, body, { done, focus = null } = {}) {
    if (!cur || cur.busy) return null;
    const at = cur;
    at.busy = true;
    root()?.setAttribute('aria-busy', 'true');
    root()?.querySelectorAll('button').forEach((b) => (b.disabled = true));
    ask = null;
    let r = null;
    let problem = null;
    try {
      r = await api(`/api/workspaces/${at.id}${url}`, { method: 'POST', body });
    } catch (err) {
      problem = err;
    }
    at.busy = false;
    if (cur === at) {
      if (r) {
        turn += 1; // an answer still on its way is older than this one
        at.data = r;
        left = r.left ?? [];
      }
      draw();
      if (problem) await read(); // what's shown may be out of date: that's usually why it was refused
    }
    if (r) h.toast(done(r));
    await h.load({ force: true });
    if (cur === at) {
      if (at.taskId) await h.openTask(at.taskId, { refresh: true });
      const el = (focus !== null && root()?.querySelector(`details[data-rv="${Math.min(focus, list().length - 1)}"] > summary`)) || root()?.querySelector('.rv-bulk .btn, .rv-ways .btn, summary');
      el?.focus();
    }
    if (problem) throw problem;
    return r;
  }
  const fileAt = (el) => list()[Number(el.dataset.i)];
  const SAID = { accept: 'Applied', reject: 'Rejected', theirs: 'Applied the AI’s version of', beside: 'Saved the AI’s version next to', mine: 'Kept your version of' };

  async function copyText(text, el) {
    try {
      await navigator.clipboard.writeText(text);
      h.toast('Copied');
    } catch {
      h.toast('Couldn’t copy. Select the text and press Ctrl+C.', true);
    }
    el.focus();
  }
  async function diffOf(f) {
    const b = bodies.get(f.path);
    const d = b?.data?.hunks && b.v === f.v ? b.data : await api(fileUrl(f, 'changes'));
    if (d.note) return `${LABEL[f.change]}: ${f.path} (${d.note})\n`;
    return `--- ${f.change === 'added' ? '/dev/null' : `a/${f.path}`}\n+++ ${f.change === 'deleted' ? '/dev/null' : `b/${f.path}`}\n${d.hunks.map((k) => [k.header, ...k.lines.map((l) => l[0] + l[1]), ...(k.cut ? ['… more lines aren’t shown'] : [])].join('\n')).join('\n')}\n`;
  }

  const actions = {
    'rv-reload': () => read(),
    'rv-alone': (el) => openAlone(el.dataset.id),
    'rv-kind'(el) {
      view.kind = el.dataset.kind;
      paint();
    },
    'rv-expand'(el) {
      const all = [...root().querySelectorAll('[data-rv-row]:not([hidden]) > details')];
      const open = !all.every((x) => x.open);
      for (const x of all) x.open = open;
      el.focus();
    },
    'rv-side'(el) {
      const f = fileAt(el);
      const { side, i } = el.dataset;
      loadBody(f, side);
      root()?.querySelector(`details[data-rv="${i}"] [data-side="${side}"]`)?.focus();
    },
    'rv-copy': async (el) => copyText(await diffOf(fileAt(el)), el),
    async 'rv-copy-all'(el) {
      const parts = [];
      for (const f of list().filter(shown)) parts.push(await diffOf(f));
      await copyText(parts.join('\n'), el);
    },
    'rv-ask'(el) {
      ask = el.dataset.what;
      draw();
      root()?.querySelector('.rv-ask .btn')?.focus();
    },
    'rv-cancel'() {
      const was = ask;
      ask = null;
      draw();
      root()?.querySelector(was?.startsWith('theirs:') ? '.rv-conflict .btn' : `[data-what="${was}"], [data-action="rv-finish"]`)?.focus();
    },
    async 'rv-file'(el) {
      const f = fileAt(el);
      const action = el.dataset.do;
      if (action === 'theirs' && !f.conflict.kept && !el.dataset.sure) {
        ask = `theirs:${f.path}`;
        drawFile(f.path);
        root()?.querySelector('.rv-conflict .btn')?.focus();
        return;
      }
      await act('/decide', { path: f.path, v: f.v, action, ...(action === 'theirs' ? { seen: f.conflict.seen } : {}) }, { done: () => `${SAID[action]} ${f.path}`, focus: Number(el.dataset.i) });
    },
    async 'rv-hunk'(el) {
      const f = fileAt(el);
      const action = el.dataset.do;
      await act('/decide', { path: f.path, v: f.v, action, hunk: Number(el.dataset.hunk) }, { done: () => `${SAID[action]} a part of ${f.path}`, focus: Number(el.dataset.i) });
    },
    async 'rv-undo'(el) {
      const { path } = el.dataset;
      await act('/decide', { path, action: 'undo' }, { done: () => `${path} waits for you again` });
    },
    async 'rv-all'(el) {
      const action = el.dataset.do;
      await act('/decide-all', { action, rev: cur.data.rev }, { done: (r) => `${action === 'accept' ? 'Applied' : 'Rejected'} ${plural(r.done, 'file')}${r.left.length ? `; ${plural(r.left.length, 'file')} left for you` : ''}` });
    },
    async 'rv-branch'() {
      await act('/branch', {}, { done: (r) => `Kept on ${r.kept_branch}. Nothing was pushed.${r.secrets ? ` ${plural(r.secrets, 'file')} that may hold passwords stayed out of it.` : ''}${r.no_name ? ' Git has no name for you here, so RunFex is the author.' : ''}` });
    },
    async 'rv-patch'(el) {
      const id = cur.id;
      el.disabled = true;
      try {
        const res = await fetch(`/api/workspaces/${id}/patch`, { headers: { 'x-acc-request': '1' } });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Couldn’t make the patch.');
        h.saveFile(`runfex-${id}.patch`, await res.blob());
        h.toast('Saved the changes still waiting as a patch');
      } finally {
        el.disabled = false;
      }
    },
    'rv-discard': () => act('/discard', { confirm: true }, { done: () => 'Discarded. Your folder wasn’t changed by that.' }),
    async 'rv-finish'(el) {
      if (cur.data.unreviewed?.length && !el.dataset.sure) {
        ask = 'finish';
        draw();
        root()?.querySelector('.rv-ask .btn')?.focus();
        return;
      }
      await act('/finish', { confirm: Boolean(el.dataset.sure) }, { done: () => 'Review finished' });
    },
    'rv-open': () => api(`/api/workspaces/${cur.id}/open-folder`, { method: 'POST' }),
  };

  // toggle doesn't bubble, so this listens while capturing.
  document.addEventListener('toggle', (e) => {
    if (e.target.dataset?.rvDecided !== undefined && view) view.decided = e.target.open;
    const f = e.target.dataset?.rv === undefined ? null : list()[Number(e.target.dataset.rv)];
    if (!f) return;
    if (e.target.open) {
      view.open.add(f.path);
      if (!e.target.querySelector('.chg-body').childElementCount) drawFile(f.path);
      loadBody(f);
    } else view.open.delete(f.path);
    paint();
  }, true);
  document.addEventListener('input', (e) => {
    if (e.target.dataset?.rvQ === undefined || !view) return;
    view.q = e.target.value;
    paint();
  });

  function reset() {
    turn += 1;
    cur = null;
    view = null;
    ask = null;
    left = [];
    bodies = new Map();
  }

  // ── The choice in a form ──
  const options = new Map(); // form field id -> { folder, team, data }
  let optTurn = 0;
  let optTimer = 0;
  /** `id`: the field's own id; `folderId`: the folder input it goes with. */
  function modeField(id, folderId, value = undefined) {
    options.delete(id);
    // Until you choose one yourself, it shows (and the server uses) the way this project is set to work.
    return `<fieldset class="field rv-mode" id="${id}" data-rv-mode ${value === undefined ? '' : 'data-picked="1"'} data-folder-input="${folderId}" hidden><legend>How it may change this folder</legend>
      <div class="choice-row">${Object.entries(WAYS).map(([k, [name, text]]) => `<label class="choice" data-way="${k}"><input type="radio" name="isolation" value="${k}" ${(value ?? 'direct') === k ? 'checked' : ''}><span><b>${name}</b><span class="faint small block">${text}</span><span class="small block rv-why" hidden></span></span></label>`).join('')}</div>
      <div class="rv-include" aria-live="polite"></div></fieldset>`;
  }
  const formMode = (field) => field.closest('form')?.querySelector('[name="mode"]:checked')?.value;
  const isTeam = (field) => field.id === 'tt-way' || formMode(field) === 'team';
  const chosen = (field) => field.querySelector('[name="isolation"]:checked')?.value ?? 'direct';

  function paintMode(field) {
    const o = options.get(field.id);
    const now = chosen(field);
    const team = isTeam(field);
    for (const el of field.querySelectorAll('[data-way]')) {
      const input = el.querySelector('input');
      const m = o?.data?.modes?.find((x) => x.id === el.dataset.way);
      const problem = el.dataset.way === 'read' && team ? 'An AI team builds something, so it can’t be read only.' : m?.problem ?? null;
      const why = el.querySelector('.rv-why');
      why.hidden = !problem && !(m?.engines?.length && el.dataset.way === 'read');
      why.textContent = problem ?? (m?.engines?.length ? `With ${m.engines.join(', ')}` : '');
      why.classList.toggle('warn-text', Boolean(problem) && input.checked);
      why.classList.toggle('faint', !(problem && input.checked));
      // The one that's chosen stays chosen, with its problem in sight: it never falls back to changing files directly.
      input.disabled = Boolean(problem) && !input.checked;
    }
    const inc = field.querySelector('.rv-include');
    const d = o?.data;
    const apart = now === 'review' || now === 'branch';
    const keep = inc.querySelector('input')?.checked ?? true;
    const parts = [];
    if (!field.dataset.picked && d?.usual && d.usual !== 'direct') parts.push('<p class="faint small">Chosen in this project’s settings.</p>');
    if (o?.error) parts.push(`<p class="warn-text small">${esc(o.error)}</p>`);
    if (apart && d?.note) parts.push(`<p class="faint small">${esc(d.note)} RunFex uses a plain copy here.</p>`);
    if (apart && d?.git && d.dirty?.files) {
      const what = `${plural(d.dirty.files, 'file')} here ${d.dirty.files === 1 ? 'has' : 'have'} changes you haven’t committed (${d.dirty.sample.slice(0, 3).map((x) => `<code>${esc(x)}</code>`).join(', ')}${d.dirty.files > 3 ? ' and more' : ''}).`;
      parts.push(field.id === 'au-way' ? `<p class="faint small">${what} Each run includes what isn’t committed at that time.</p>`
        : `<label class="check rv-check"><input type="checkbox" name="include_changes" value="1" ${keep ? 'checked' : ''}><span>Include what you haven’t committed<span class="faint small block">${what} Your files, staged changes and stash stay as they are either way.</span></span></label>`);
    } else if (apart && field.id !== 'au-way' && !keep) parts.push('<input type="checkbox" name="include_changes" hidden>');
    if (apart) parts.push('<p class="faint small">Files that may hold passwords, installed packages and other generated folders aren’t copied, so a check that needs them may not run.</p>');
    inc.innerHTML = parts.join('');
  }

  /** The folder or the kind of task changed: shows what's possible there. */
  function folderChanged(field) {
    const folder = document.getElementById(field.dataset.folderInput)?.value.trim() ?? '';
    field.hidden = !folder || formMode(field) === 'compare';
    const o = options.get(field.id);
    clearTimeout(optTimer);
    const mine = ++optTurn;
    if (field.hidden) return;
    const team = isTeam(field);
    if (o?.folder === folder && o.team === team) return paintMode(field);
    options.delete(field.id);
    paintMode(field);
    optTimer = setTimeout(async () => {
      let next;
      try {
        next = { folder, team, data: await api('/api/workspaces/options', { method: 'POST', body: { folder, team } }) };
      } catch (err) {
        next = { folder, team, error: err.message };
      }
      if (mine !== optTurn || !field.isConnected) return;
      options.set(field.id, next);
      const usual = next.data?.usual;
      const input = !field.dataset.picked && usual ? field.querySelector(`[name="isolation"][value="${CSS.escape(usual)}"]`) : null;
      const moved = Boolean(input) && !input.checked;
      if (input) input.checked = true;
      paintMode(field);
      if (moved) h.modeChanged(field.id);
    }, 350);
  }
  const mountMode = () => document.querySelectorAll('[data-rv-mode]').forEach(folderChanged);
  /** What the form sends about it. Without a folder there's nothing to say. */
  function modeOf(id) {
    const field = document.getElementById(id);
    if (!field || field.hidden) return { isolation: null };
    const iso = chosen(field);
    const inc = field.querySelector('[name="include_changes"]');
    return { isolation: !field.dataset.picked ? undefined : iso === 'direct' ? null : iso, ...(id !== 'au-way' && inc ? { include_changes: inc.checked } : {}) };
  }
  for (const type of ['input', 'change']) {
    document.addEventListener(type, (e) => {
      const field = e.target.name === 'isolation' ? e.target.closest('[data-rv-mode]') : e.target.id ? document.querySelector(`[data-rv-mode][data-folder-input="${CSS.escape(e.target.id)}"]`) : null;
      if (field) {
        if (e.target.name === 'isolation') field.dataset.picked = '1';
        folderChanged(field);
        if (e.target.name === 'isolation' && type === 'change') h.modeChanged(field.id);
      } else if (type === 'change' && e.target.name === 'mode') mountMode();
    });
  }

  return { section, waitingCard, actions, reset, modeField, mountMode, modeOf };
}

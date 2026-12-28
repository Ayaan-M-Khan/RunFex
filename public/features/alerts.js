/**
 * Alerts: the same problem again is one entry, each opens what it's about, and problems, unread ones and every alert
 * there has been have their own list. The server says what an alert is about and whether trying again is safe to offer
 * (server/alert-list.js). app.js passes in its helpers.
 */
const isProblem = (n) => n.severity === 'err' || n.severity === 'warn';
const OPENS = {
  task: 'Open the task', tasks: 'Show the tasks', tool: 'Open the tool', automations: 'Open Automations', setting: 'Open its settings', security: 'Open Sign-in & security',
  stats: 'Open Statistics', update: 'See the update', reviews: 'Show the reviews',
};
const RETRY = { sync: 'Sync again', backup: 'Back up again', cloud: 'Back up again', task: 'Run again' };

/** Newest first, with alerts about the same problem together under the newest: [{ ...alert, earlier: [...] }]. */
export function grouped(alerts) {
  const out = [];
  const groups = new Map();
  for (const n of [...alerts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)) {
    const first = n.group && groups.get(n.group);
    if (first) {
      first.earlier.push(n);
      continue;
    }
    const one = { ...n, earlier: [] };
    out.push(one);
    if (n.group) groups.set(n.group, one);
  }
  return out.map((n) => ({ ...n, read: n.read && n.earlier.every((e) => e.read) ? 1 : 0 }));
}

export function createAlerts(h) {
  const { S, esc, ICON, plural, rel, when } = h;
  const FILTERS = ['all', 'unread', 'problems', 'history'];
  let past = { alerts: [], next: null, error: null, from: null, busy: false };
  let turn = 0;

  const filter = () => (FILTERS.includes(S.alertFilter) && !(S.data.demo && S.alertFilter === 'history') ? S.alertFilter : 'all');
  const entries = () => grouped(S.data.notifications).filter((n) => (filter() === 'unread' ? !n.read : filter() !== 'problems' || isProblem(n)));
  const idsOf = (id) => {
    const n = filter() === 'history' ? null : grouped(S.data.notifications).find((x) => x.id === Number(id));
    return n ? [n.id, ...n.earlier.map((e) => e.id)] : [Number(id)];
  };
  const find = (id) => S.data.notifications.find((n) => n.id === Number(id)) ?? past.alerts.find((n) => n.id === Number(id));

  // ── One alert ──
  function row(n) {
    const demo = S.data.demo;
    const go = n.link && OPENS[n.link.type];
    const main = `<button class="row ${n.read ? 'read' : ''}" data-action="alert-open" data-id="${n.id}"${go ? ` title="${esc(go)}"` : ''}>
        <div class="status-ico s-${esc(n.severity)}" role="img" aria-label="${n.read ? '' : 'Unread. '}${isProblem(n) ? 'Problem' : 'Information'}">${n.read ? '' : '<span class="new-dot"></span>'}${ICON[h.severityIcon[n.severity] ?? 'info']}</div>
        <div class="row-main"><div class="row-title">${esc(n.title)}</div><div class="row-sub">${esc(n.body)}</div>${n.snoozed_until ? `<div class="row-sub">Snoozed until ${esc(when(n.snoozed_until))}</div>` : ''}${n.cleared ? '<div class="row-sub">Cleared</div>' : ''}</div>
        <div class="row-time" title="${esc(when(n.created_at))}">${esc(rel(n.created_at))}</div><span class="row-go">${go ? ICON.chevron : ''}</span></button>`;
    const again = n.retry && !demo && filter() !== 'history' ? `<button class="btn small" data-action="alert-retry" data-id="${n.id}">${ICON.refresh}${RETRY[n.retry.type]}</button>` : '';
    const rate = n.rate && !demo ? h.rateRow(n.task_id, n.rate.part, n.rate.engine, n.rate.engine_label, n.rate.current) : '';
    const earlier = !n.earlier?.length ? '' : `<details class="alert-earlier" data-key="${esc(n.group)}"><summary>${n.earlier.length + 1} times since ${esc(when(n.earlier.at(-1).created_at))}</summary>
        <ul>${n.earlier.slice(0, 20).map((e) => `<li><span class="num">${esc(when(e.created_at))}</span><span>${esc(e.title === n.title ? e.body : e.title)}</span></li>`).join('')}</ul>${n.earlier.length > 20 ? `<p class="fine">and ${n.earlier.length - 20} before that</p>` : ''}</details>`;
    const more = again || rate || earlier ? `<div class="notif-rate">${rate}${again}${earlier}</div>` : '';
    const body = more ? `<div class="notif-rated">${main}${more}</div>` : main;
    if (demo || n.cleared || n.snoozed_until) return `<div class="notif-line">${body}</div>`;
    const act = (action, extra, text) => `<button class="btn small ghost" data-action="${action}" data-id="${n.id}" ${extra}>${text}</button>`;
    return `<div class="notif-line">${body}<details class="snooze"><summary class="btn small ghost icon-btn" aria-label="Read or snooze: ${esc(n.title)}" title="Read or snooze">${ICON.clock}</summary>
      <div class="snooze-menu" role="group" aria-label="Read or snooze">${act('alert-read', `data-read="${n.read ? 0 : 1}"`, n.read ? 'Mark as unread' : 'Mark as read')}${act('snooze-alert', 'data-until="hour"', 'Snooze for an hour')}${act('snooze-alert', 'data-until="tomorrow"', 'Snooze until 8 am tomorrow')}</div></details></div>`;
  }

  const days = (list) => h.byDay(list, (n) => n.created_at).map(([day, items]) => `<h3 class="day-head">${esc(day)}</h3><div class="rows">${items.map(row).join('')}</div>`).join('');

  // ── Every alert there has been ──
  function history() {
    if (past.from !== S.data && !past.busy) read();
    if (past.error && !past.alerts.length) return `<div class="callout err inline"><span class="grow">${esc(past.error)}</span><button class="btn small" data-action="alerts-older">Try again</button></div>`;
    if (!past.alerts.length) return past.from ? h.emptyBlock('No alerts yet', 'Every alert is kept here, also the ones you clear.') : '<div class="empty">Loading…</div>';
    return `${days(past.alerts)}${past.error ? `<div class="callout err small">${esc(past.error)}</div>` : ''}${past.next ? '<div class="task-foot"><button class="btn small ghost" data-action="alerts-older">Show older</button></div>' : ''}`;
  }

  /** Reads as much of it again as is on screen, or the page after it. */
  async function read(older = false) {
    const mine = ++turn;
    const data = S.data;
    past.busy = true;
    try {
      const r = await h.api(`/api/notifications/history?limit=${older ? 50 : Math.min(200, Math.max(50, past.alerts.length))}${older && past.next ? `&before=${past.next}` : ''}`);
      if (mine !== turn) return;
      past = { alerts: older ? [...past.alerts, ...r.alerts] : r.alerts, next: r.next, error: null, from: data, busy: false };
    } catch (err) {
      if (mine !== turn) return;
      past = { ...past, error: err.message, from: data, busy: false };
    }
    if (S.page === 'notifications' && filter() === 'history') h.renderPage({ soft: true });
  }

  function page() {
    const d = S.data;
    const c = d.alerts;
    const f = filter();
    const list = f === 'history' ? [] : entries();
    const read = c.total - c.unread;
    const segs = [['all', 'All', c.total], ['unread', 'Unread', c.unread], ['problems', 'Problems', c.problems], ...(d.demo ? [] : [['history', 'History', c.history]])];
    const seg = c.history ? `<div class="task-tools"><div class="seg" role="group" aria-label="Which alerts">${segs.map(([v, t, n]) => `<button type="button" class="seg-btn" data-action="alert-filter" data-filter="${v}" aria-pressed="${f === v}">${t} <span class="num faint">${n}</span></button>`).join('')}</div></div>` : '';
    const clearing = S.clearAlerts && read && !d.demo;
    const actions = d.demo ? '' : clearing
      ? `<div class="callout warn inline del-confirm" role="group" aria-label="Clear read alerts"><span class="grow">Clear ${plural(read, 'read alert')} from this list? Unread ones stay, and History keeps them all.</span><button class="btn small danger" data-action="clear-read-alerts">Clear</button><button class="btn small ghost" data-action="clear-read-cancel">Keep</button></div>`
      : `${c.unread ? '<button class="btn" data-action="read-all">Mark all as read</button>' : ''}${read ? `<button class="btn ghost" data-action="clear-read-ask">${ICON.trash}Clear read</button>` : ''}`;
    const snoozed = c.snoozed && !d.demo ? ` · ${plural(c.snoozed, 'snoozed alert')} <button class="link" data-action="wake-alerts">Bring back now</button>` : '';
    const none = f === 'unread' && c.total ? ['No unread alerts', 'You’ve read everything here.'] : f === 'problems' && c.total ? ['No problems', 'Nothing here needs fixing.'] : ['No alerts yet', 'Failed tasks, budget warnings and connection problems show up here.'];
    const rest = f !== 'history' && c.total > d.notifications.length ? `<p class="fine">These come from the latest ${d.notifications.length} alerts. <button class="link" data-action="alert-filter" data-filter="history">History has every one</button>.</p>` : '';
    return `<div class="page-head"><div><h2>Alerts</h2><p>${c.unread ? `${c.unread} unread` : 'All caught up'}${snoozed} · choose which alerts you get in <button class="link" data-action="jump-to" data-to="set-alerts">Settings</button>.</p></div>
      <div class="form-actions">${d.notifications.length ? `<button class="btn ghost" data-action="alerts-csv" title="Save the alerts here as a spreadsheet file">${ICON.download}CSV</button>` : ''}${actions}</div></div>
      ${seg}<section class="card">${f === 'history' ? history() : list.length ? days(list) : h.emptyBlock(...none)}</section>${rest}`;
  }

  // ── Actions ──
  const mark = (ids, read) => h.api('/api/notifications/mark', { method: 'POST', body: { ids, read } });

  const actions = {
    async 'alert-open'(el) {
      const n = find(el.dataset.id);
      if (!n) return;
      const ids = idsOf(n.id);
      h.go(n.link);
      if (!S.data.demo && ids.some((id) => !find(id)?.read)) {
        await mark(ids, true);
        await h.load({ force: true });
      }
    },
    async 'alert-read'(el) {
      const read = el.dataset.read === '1';
      // Unread again: only the latest of the same problem, which brings the entry back to Unread.
      await mark(read ? idsOf(el.dataset.id) : [Number(el.dataset.id)], read);
      el.closest('details')?.removeAttribute('open');
      await h.load({ force: true });
    },
    async 'snooze-alert'(el) {
      const ids = idsOf(el.dataset.id);
      await h.api(`/api/notifications/${el.dataset.id}/snooze`, { method: 'POST', body: { until: el.dataset.until, ids } });
      const it = ids.length > 1 ? 'They come back' : 'It comes back';
      h.toast(el.dataset.until === 'hour' ? `Snoozed for an hour. ${it} unread.` : `Snoozed until 8 am tomorrow. ${it} unread.`);
      await h.load({ force: true });
    },
    /** Tries again what the alert is about. A task that may have changed files asks first, in its panel. */
    async 'alert-retry'(el) {
      const n = find(el.dataset.id);
      if (!n?.retry || S.data.demo) return;
      const ids = idsOf(n.id);
      if (n.retry.type === 'task') {
        if (await h.retryTask(n.retry.id)) await mark(ids, true);
        return;
      }
      el.disabled = true;
      let r;
      if (n.retry.type === 'sync') r = await h.api(`/api/integrations/${n.retry.id}/sync`, { method: 'POST' });
      else if (n.retry.type === 'backup') r = await h.api('/api/local-backups/create', { method: 'POST' });
      else r = await h.api('/api/cloud-sync/upload', { method: 'POST' });
      const problem = r?.ok === false ? r.error : n.retry.type === 'cloud' ? r?.last_error : null;
      if (!problem) await mark(ids, true);
      h.toast(problem ? `Still not working: ${problem}` : n.retry.type === 'sync' ? 'It synced' : 'Backed up', Boolean(problem));
      await h.load({ force: true });
    },
    'alerts-older': () => read(Boolean(past.next)),
    'alert-filter'(el) {
      S.alertFilter = FILTERS.includes(el.dataset.filter) ? el.dataset.filter : 'all';
      h.renderPage();
      document.querySelector(`.seg [data-action="alert-filter"][data-filter="${S.alertFilter}"]`)?.focus();
    },
  };

  return {
    page, actions,
    /** You opened a task: the alerts about it are read, and it no longer needs you on Overview. */
    async taskOpened(id) {
      const about = (n) => n.link?.type === 'task' && n.link.id === id;
      const d = S.data;
      if (d.demo || !(d.notifications.some((n) => !n.read && about(n)) || d.attention.some((a) => ['failed', 'interrupted'].includes(a.kind) && (a.count > 1 || a.link.id === id)))) return;
      const r = await h.api('/api/notifications/mark', { method: 'POST', body: { task: id, read: true } });
      if (r.changed) await h.load({ force: true });
    },
  };
}

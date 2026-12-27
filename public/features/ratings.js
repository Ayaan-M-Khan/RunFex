/**
 * Your ratings of the AIs’ work: the Good and Not good buttons on a task, the list of everything you rated, and what
 * your ratings say about each AI. The server’s side is server/ratings.js.
 */
import { $, saveFile, toast } from '../core/dom.js';
import { esc, plural, rel } from '../core/format.js';
import { ICON } from '../core/icons.js';

/** How you rated a task, in its row: a thumb, green for Good, red for Not good, both when its parts differ. */
export function ratedMark(r) {
  if (!r || !(r.up || r.down)) return '';
  const kind = r.up && r.down ? 'mixed' : r.up ? 'good' : 'poor';
  const why = r.why?.length ? `: ${r.why.map((x) => RATE_REASONS[x] ?? x).join(', ')}` : '';
  const label = (kind === 'mixed' ? `You rated parts of it Good (${r.up}) and Not good (${r.down})` : kind === 'good' ? 'You rated it Good' : 'You rated it Not good') + why;
  return ` <span class="row-rated ${kind}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${ICON.thumb}</span>`;
}

/**
 * Finished work from the last two weeks you haven't rated, as one quiet line on Overview. Not in the demo, and not
 * once you've turned off "Ask me to rate recent work".
 */
export function rateNudge(d) {
  if (d.demo || d.settings?.ratings_ask === false) return '';
  const n = d.stats.to_rate_recent;
  if (!n) return '';
  return `<div class="hero-rate">${ICON.thumb}<span class="grow">${n === 1 ? 'A finished task from the last two weeks is' : `${n} finished tasks from the last two weeks are`} waiting for your rating.</span>
    <button class="btn small" data-action="open-torate">Rate ${n === 1 ? 'it' : 'them'}</button><button class="btn small ghost" data-action="ratings-ask-off">Don’t ask me</button></div>`;
}

/** How you rated an automation's runs, for its card: "3 Good · 1 Not good · 2 to rate". Empty when there's nothing. */
export function runRatingsText(r) {
  if (!r) return '';
  return [r.good ? `${r.good} Good` : null, r.poor ? `${r.poor} Not good` : null, r.to_rate ? `${r.to_rate} to rate` : null].filter(Boolean).join(' · ');
}

// Why a piece of work wasn't good: the same list as server/ratings.js. Optional, and one at most.
export const RATE_REASONS = { wrong: 'Wrong or made up', incomplete: 'Incomplete', instructions: 'Didn’t do what I asked', slow: 'Too slow', long: 'Too long' };
// What each part you can rate is called ("How was Codex’s plan?"), and what a rating of it counts for.
const RATE_PART = { result: 'work', answer: 'answer', combined: 'combined answer', planner: 'plan', builder: 'work', reviewer: 'review', debugger: 'diagnosis', tester: 'test writing', writer: 'documentation', reply: 'reply' };
const RATE_FOR = { planner: 'planning', reviewer: 'reviews', debugger: 'finding the cause of problems', writer: 'writing' };

/** After Not good: what was wrong, if you want to say. Pressing the chosen reason again takes it back. */
export function reasonChips(chosen, attrs) {
  return `<span class="rate-why" role="group" aria-label="What was wrong? (optional)"><span class="faint small">Why?</span>${Object.entries(RATE_REASONS)
    .map(([k, text]) => `<button type="button" class="chip rate-reason" ${attrs} data-reason="${k}" aria-pressed="${chosen === k}">${esc(text)}</button>`).join('')}</span>`;
}

export const signPct = (n) => (n > 0 ? `+${n}%` : n < 0 ? `−${-n}%` : '0%');
/** A thin bar from the middle: right for Good, left for Not good, full length at the most ratings can move an AI. */
export const leanBar = (n, max) => `<span class="lean" aria-hidden="true"><i class="${n < 0 ? 'neg' : 'pos'}" style="width:${Math.min(50, (50 * Math.abs(n)) / (max || 10))}%"></i></span>`;

/** What a rating was of: a link to the task or conversation, when it still exists. */
function ratingWhere(x) {
  if (x.task_id) return `<button class="link" data-action="open-task" data-id="${x.task_id}"><span class="ellipsis">${esc(x.title ?? 'a task')}</span></button>`;
  if (x.thread_id) return `<button class="link" data-action="open-conversation" data-id="${x.thread_id}"><span class="ellipsis">${esc(x.title ?? 'a conversation')}</span></button>`;
  return x.title ? `<span class="faint ellipsis">${esc(x.title)}</span>` : '';
}

/** One rating in a list. With `remove`, a button that takes it back. */
function ratingItem(x, remove = false) {
  const where = ratingWhere(x);
  const what = `${x.engine_label}’s ${x.part_label}`;
  if (x.removed) {
    return `<div class="route-row rating-row rating-gone"><span class="faint small min0 ellipsis">Removed your rating of ${esc(what)}${x.title ? ` · ${esc(x.title)}` : ''}</span>${x.undo ? `<button class="btn small ghost" data-action="rating-undo" data-id="${x.id}" data-token="${esc(x.undo)}" aria-label="${esc(`Undo: put back your rating of ${what}`)}">Undo</button>` : ''}</div>`;
  }
  return `<div class="route-row rating-row"><span class="rated-mark ${x.value > 0 ? 'good' : 'poor'}" role="img" aria-label="${x.value > 0 ? 'Good' : 'Not good'}">${ICON.thumb}</span>
    <div class="min0"><div class="route-title rated-title"><span class="rated-what">${esc(what)}</span>${where ? `<span aria-hidden="true">·</span>${where}` : ''}</div><div class="route-why ellipsis">${esc(x.kind)}${x.reason_label ? ` · ${esc(x.reason_label)}` : ''}</div></div>
    <span class="route-time">${esc(rel(x.at))}</span>${remove && x.id ? `<button class="btn icon-btn ghost rating-remove" data-action="rating-remove" data-id="${x.id}"${x.thread_id ? ` data-thread="${x.thread_id}"` : ''} aria-label="${esc(`Remove your rating of ${what}${x.title ? ` (${x.title})` : ''}`)}" title="Remove this rating">${ICON.x}</button>` : ''}</div>`;
}

/**
 * Good above the line and Not good below it, for each of the last six months. Months with none show only the line.
 * Hovering a month gives its counts; a table reads the same to a screen reader.
 */
function ratingMonths(months) {
  if (!months?.some((m) => m.up || m.down)) return '';
  const max = Math.max(1, ...months.flatMap((m) => [m.up, m.down]));
  const name = (m, style = 'short') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: style, year: style === 'long' ? 'numeric' : undefined, timeZone: 'UTC' });
  const cols = months.map((m) => `<div class="rm-col" title="${esc(`${name(m.month, 'long')}: ${m.up} Good, ${m.down} Not good`)}">
      <div class="rm-up">${m.up ? `<i style="height:${(100 * m.up) / max}%"></i>` : ''}</div>
      <div class="rm-down">${m.down ? `<i style="height:${(100 * m.down) / max}%"></i>` : ''}</div>
      <span class="rm-label">${esc(name(m.month))}</span></div>`).join('');
  return `<div class="rate-months"><div class="lineup-label rate-list-head"><span>By month</span><span class="rm-legend" aria-hidden="true"><span><i class="good"></i>Good</span><span><i class="poor"></i>Not good</span></span></div>
    <div class="rm-chart${months.some((m) => m.down) ? '' : ' no-down'}" aria-hidden="true">${cols}</div>
    <table class="sr-only"><caption>Your ratings by month</caption><thead><tr><th>Month</th><th>Good</th><th>Not good</th></tr></thead><tbody>${months.map((m) => `<tr><td>${esc(name(m.month, 'long'))}</td><td>${m.up}</td><td>${m.down}</td></tr>`).join('')}</tbody></table></div>`;
}

/**
 * Good / Not good for one AI's part of a task: an assistant task's result, an Ask all answer, or in an AI team its plan,
 * work, review or diagnosis. Automatic leans a little toward the AIs you rate well for that kind of work (ratings.js).
 */
export function rateRow(taskId, part, engine, label, current) {
  const v = current?.value ?? 0;
  const data = `data-id="${esc(String(taskId))}" data-part="${esc(part)}" data-engine="${esc(engine)}"`;
  const kind = RATE_FOR[part] ?? 'work like this';
  const btn = (value, text) => `<button type="button" class="btn small ghost rate-btn${value < 0 ? ' down' : ''}" data-action="rate" ${data} data-value="${value}" aria-pressed="${v === value}"
    title="${esc(v === value ? 'Press again to clear your rating' : value > 0 ? `Good: Automatic leans toward ${label} for ${kind}` : `Not good: Automatic leans away from ${label} for ${kind}`)}">${ICON.thumb}${text}</button>`;
  return `<div class="rate-row" data-rate="${esc(`${taskId}:${part}:${engine}`)}" data-label="${esc(label)}"><span class="faint small">How was ${esc(label)}’s ${RATE_PART[part] ?? 'work'}?</span>${btn(1, 'Good')}${btn(-1, 'Not good')}${v === -1 ? reasonChips(current.reason, `data-action="rate-reason" ${data}`) : ''}</div>`;
}

export function createRatings({ S, api, renderPage, openTask, openTaskFilter, taskOf, TASKS }) {
  /** Tasks on the To rate filter, with focus on the filter. */
  function openToRate() {
    openTaskFilter('torate');
  }

  /** Statistics: your latest ratings, or every one of them with Remove (a page at a time). */
  function allRatings(rt, demo) {
    const all = S.allRatings;
    if (!all || demo) {
      const more = !demo && rt.all_time ? `<button class="link" data-action="ratings-all">${rt.all_time > rt.recent.length ? `See all ${rt.all_time}` : 'See them all'} and remove any</button>` : '';
      return `<div class="lineup-label rate-list-head"><span>Your latest ratings</span>${more}</div><div class="route-list">${rt.recent.map((x) => ratingItem(x)).join('')}</div>`;
    }
    const f = all.filter;
    const filtered = Boolean(f.engine || f.value || f.kind);
    const left = all.total - all.rows.filter((x) => !x.removed).length;
    const engines = all.engines ?? [];
    const pick = engines.length > 1 || f.engine
      ? `<select class="input rate-filter-ai" data-action-change="ratings-filter-engine" aria-label="Which AI’s ratings"><option value="">Every AI</option>${engines.map((e) => `<option value="${esc(e.id)}"${f.engine === e.id ? ' selected' : ''}>${esc(e.label)} (${e.n})</option>`).join('')}</select>`
      : '';
    const kinds = all.kinds_rated ?? [];
    const kindPick = kinds.length > 1 || f.kind
      ? `<select class="input rate-filter-ai" data-action-change="ratings-filter-kind" aria-label="Which kind of work"><option value="">Every kind of work</option>${kinds.map((k) => `<option value="${esc(k.kind)}"${f.kind === k.kind ? ' selected' : ''}>${esc(k.label)} (${k.n})</option>`).join('')}</select>`
      : '';
    const csv = all.total ? `<button type="button" class="btn small ghost rate-csv" data-action="ratings-csv" title="${esc(filtered ? 'Download the ratings shown, as a spreadsheet file' : 'Download all your ratings, as a spreadsheet file')}">${ICON.download}Download CSV</button>` : '';
    const seg = `<div class="seg" role="group" aria-label="Which ratings">${[['', 'All'], ['good', 'Good'], ['poor', 'Not good']].map(([v, t]) => `<button type="button" class="seg-btn" data-action="ratings-filter-value" data-value="${v}" aria-pressed="${(f.value ?? '') === v}">${t}</button>`).join('')}</div>`;
    return `<div class="lineup-label rate-list-head"><span id="all-ratings-title" tabindex="-1">${filtered ? 'Matching ratings' : 'All your ratings'} · ${all.total}</span><button class="link" data-action="ratings-all-close">Done</button></div>
      <div class="rate-filter">${pick}${kindPick}${seg}${csv}</div>
      ${all.rows.length ? `<div class="route-list rate-all">${all.rows.map((x) => ratingItem(x, true)).join('')}</div>` : `<p class="muted small">${filtered ? 'None of your ratings match.' : 'No ratings left.'}</p>`}
      ${left > 0 ? `<div class="form-actions"><button class="btn small ghost" data-action="ratings-more">Show ${Math.min(50, left)} more</button></div>` : ''}`;
  }

  /** Loads the full list (from the start, or the next page), keeping the filter. */
  async function loadAllRatings(more = false) {
    const f = S.allRatings?.filter ?? { engine: null, value: null, kind: null };
    const kept = more ? S.allRatings?.rows ?? [] : [];
    const q = new URLSearchParams({ offset: String(kept.filter((x) => !x.removed).length), limit: '50' });
    if (f.engine) q.set('engine', f.engine);
    if (f.value) q.set('value', f.value);
    if (f.kind) q.set('kind', f.kind);
    const r = await api(`/api/ratings?${q}`);
    S.allRatings = { rows: [...kept, ...r.rows], total: r.total, engines: r.engines, kinds_rated: r.kinds_rated, filter: f };
  }

  /** An AI's page: how you've rated its work, and how that leans Automatic for it. */
  function toolRatingsCard(engine) {
    const tr = S.toolRatings;
    if (!engine || S.data.demo) return '';
    const head = (aside = '') => `<div class="card-head">${ICON.thumb}<h3>Your ratings of ${esc(engine.label)}</h3>${aside}</div>`;
    if (!tr || tr.engine !== engine.id) return `<section class="card">${head()}<p class="muted small">Loading…</p></section>`;
    const d = tr.data;
    if (!d.total) {
      return `<section class="card">${head()}<p class="muted small">You haven’t rated ${esc(engine.label)}’s work yet. Rate it with Good or Not good on a finished task, a step it did in an AI team, an Ask all answer or a chat reply, and Automatic leans toward it, or away from it, for that kind of work.</p></section>`;
    }
    const kinds = d.kinds.length
      ? `<div class="lean-kind">${d.kinds.map((k) => `<div class="lean-row" title="${esc(`${k.label}: ${k.up} Good, ${k.down} Not good`)}"><span class="ellipsis">${esc(k.label)}</span>${leanBar(k.lean_pct)}<b class="num">${esc(signPct(k.lean_pct))}</b><span class="sr-only">${esc(`${k.up} good, ${k.down} not good`)}</span></div>`).join('')}</div>`
      : `<p class="muted small">None of these ratings are from the last ${d.window_days} days, so they don’t lean Automatic now.</p>`;
    const reasons = d.reasons.length ? `<p class="small rate-reasons"><span class="faint">What you said was wrong:</span> ${d.reasons.map((r) => `<b>${esc(r.label)}</b>${r.n > 1 ? ` <span class="faint">(${r.n})</span>` : ''}`).join(' · ')}</p>` : '';
    return `<section class="card">${head(`<span class="aside">${d.up} Good · ${d.down} Not good</span>`)}
      ${ratingMonths(d.months)}
      ${d.steer ? '' : '<div class="callout inline rate-off">Your ratings aren’t steering Automatic right now. <a href="#settings">Turn it back on in Settings → Smart routing.</a></div>'}
      <div class="rate-card">
        <div class="min0"><div class="lineup-label">How they lean Automatic · last ${d.window_days} days</div>${kinds}${reasons}</div>
        <div class="min0"><div class="lineup-label rate-list-head"><span>Latest</span><a href="#stats">All your ratings on Statistics</a></div><div class="route-list">${d.rows.map((x) => ratingItem(x)).join('')}</div></div>
      </div></section>`;
  }

  /** The newest finished task still waiting for your rating, other than this one. */
  function nextToRate(fromId) {
    if (S.data?.demo) return null;
    const at = (t) => Date.parse(t.finished_at ?? t.updated_at) || 0;
    return [...new Map([...TASKS.tasks(), ...(S.data?.tasks ?? [])].map((t) => [t.id, taskOf(t.id) ?? t])).values()].filter((t) => t.to_rate && String(t.id) !== String(fromId)).sort((a, b) => at(b) - at(a))[0] ?? null;
  }
  function nextToRateBtn(fromId) {
    const n = nextToRate(fromId);
    return n ? `<div class="next-rate"><button type="button" class="btn small ghost" data-action="next-to-rate" data-from="${esc(String(fromId))}" title="${esc(`Next: ${n.name}`)}">Next to rate${ICON.chevron}</button></div>` : '';
  }

  /** Keeps a task's row in Tasks in step with its ratings (the To rate filter and the thumb in its row). */
  function noteTaskRated(id, ratings) {
    // An automation's count of rated runs moves with its last run's rating (the others are counted when it reloads).
    const bucket = (r) => (r.down ? 'poor' : r.up ? 'good' : 'to_rate');
    const after = Object.values(ratings ?? {});
    const now = bucket({ up: after.some((v) => v.value > 0), down: after.some((v) => v.value < 0) });
    for (const a of S.data?.automations ?? []) {
      const r = a.last_task?.rate;
      if (String(a.last_task?.id) !== String(id) || !r || !a.run_ratings) continue;
      // Before this rating: how the whole task was rated (any part), as Tasks has it, or else its main part.
      const was = taskOf(id);
      const before = a.last_task.bucket ?? (was ? bucket(was.rated ?? {}) : bucket({ up: r.current?.value > 0, down: r.current?.value < 0 }));
      if (before === now) continue;
      a.run_ratings[before] = Math.max(0, a.run_ratings[before] - 1);
      a.run_ratings[now]++;
      a.last_task.bucket = now;
      const dd = $(`#auto-rr-${a.id}`);
      if (dd) dd.textContent = runRatingsText(a.run_ratings) || 'None yet';
    }
    // An automation whose last run this was, and the task's "finished" alerts, show the same rating.
    const same = (r) => { if (r) r.current = ratings?.[`${r.part}:${r.engine}`] ?? null; };
    for (const a of S.data?.automations ?? []) if (String(a.last_task?.id) === String(id)) same(a.last_task.rate);
    for (const n of S.data?.notifications ?? []) if (String(n.task_id) === String(id)) same(n.rate);
    // Projects asks only about work you haven't rated, but keeps asking about what you just rated, so you can still
    // change your mind or say why; its counts catch up when it next reloads (every 30 seconds while open).
    (S.ratedHere ??= new Set()).add(String(id));
    for (const p of S.projects?.projects ?? []) for (const i of p.items) if (String(i.task_id) === String(id)) same(i.rate);
    const t = taskOf(id);
    if (!t) return;
    // Tasks → To rate keeps the row and its rating after you rate it (the server stops sending it once rated).
    const kept = t.rate ?? S.rateKept?.get(String(id));
    if (kept) (S.rateKept ??= new Map()).set(String(id), kept);
    same(kept);
    const vals = Object.values(ratings ?? {});
    const up = vals.filter((v) => v.value > 0).length;
    const down = vals.filter((v) => v.value < 0).length;
    const why = [...new Set(vals.filter((v) => v.value < 0 && v.reason).map((v) => v.reason))];
    const before = { asks: t.to_rate ? 1 : 0, poor: t.rated?.down ? 1 : 0 };
    t.rated = up || down ? (why.length ? { up, down, why } : { up, down }) : null;
    t.to_rate = !t.rated && t.status === 'completed';
    // The counts come from the server; this one task moves them until it's asked again.
    const st = S.data?.stats;
    if (st) {
      const more = (t.to_rate ? 1 : 0) - before.asks;
      st.to_rate = Math.max(0, st.to_rate + more);
      if (Date.parse(t.finished_at) >= Date.now() - 14 * 86_400_000) st.to_rate_recent = Math.max(0, st.to_rate_recent + more);
      st.not_good = Math.max(0, st.not_good + (down ? 1 : 0) - before.poor);
    }
    S.tasksStale = true;
  }

  /** Redraws a Good / Not good row after a change, with focus back on the same button. Returns the rating now. */
  function redrawRateRow(el, ratings) {
    const { id, part, engine } = el.dataset;
    const now = ratings?.[`${part}:${engine}`] ?? null;
    const row = el.closest('.rate-row');
    if (row) {
      const key = row.dataset.rate;
      const same = el.dataset.reason ? `[data-reason="${el.dataset.reason}"]` : `[data-value="${el.dataset.value}"]`;
      row.outerHTML = rateRow(id, part, engine, row.dataset.label, now);
      const again = [...document.querySelectorAll('.rate-row')].find((x) => x.dataset.rate === key);
      (again?.querySelector(`[data-action]${same}`) ?? again?.querySelector('.rate-btn'))?.focus();
    }
    S.statsAt = 0; // Statistics shows it next time
    return now?.value ?? 0;
  }

  /** The AI or the kind of work the list of ratings is narrowed to. */
  async function filterRatings(el, act) {
    if (!S.allRatings) return;
    S.allRatings.filter = { ...S.allRatings.filter, [act === 'ratings-filter-kind' ? 'kind' : 'engine']: el.value || null };
    try {
      await loadAllRatings();
    } catch (err) {
      return toast(err.message, true);
    }
    renderPage();
    $(`[data-action-change="${act}"]`)?.focus();
  }

  const actions = {
    /** Good or Not good for an AI's part of a task; pressing the one already chosen clears it. */
    async rate(el) {
      const value = el.getAttribute('aria-pressed') === 'true' ? 0 : Number(el.dataset.value);
      // What it was, so clearing it can be undone (with the reason you gave).
      const { id, part, engine } = el.dataset;
      const row = el.closest('.rate-row');
      const was = value === 0 ? { value: Number(el.dataset.value), reason: row?.querySelector('[data-action="rate-reason"][aria-pressed="true"]')?.dataset.reason ?? null } : null;
      const r = await api(`/api/tasks/${id}/rate`, { method: 'POST', body: { part, engine, value } });
      noteTaskRated(id, r.ratings);
      const now = redrawRateRow(el, r.ratings);
      if (now === 0 && was) {
        const key = `${id}:${part}:${engine}`;
        const label = row?.dataset.label ?? '';
        return toast('Rating cleared', false, { label: 'Undo', run: async () => {
          try {
            const back = await api(`/api/tasks/${id}/rate`, { method: 'POST', body: { part, engine, value: was.value, reason: was.value < 0 ? was.reason : null } });
            noteTaskRated(id, back.ratings);
            const again = [...document.querySelectorAll('.rate-row')].find((x) => x.dataset.rate === key);
            if (again) again.outerHTML = rateRow(id, part, engine, label, back.ratings?.[`${part}:${engine}`] ?? null);
            [...document.querySelectorAll('.rate-row')].find((x) => x.dataset.rate === key)?.querySelector('.rate-btn[aria-pressed="true"]')?.focus();
            S.statsAt = 0;
            toast('Rating put back');
          } catch (err) {
            toast(err.message, true);
          }
        } });
      }
      toast(now === 1 ? 'Thanks. Automatic takes your rating into account for this kind of work.' : now === -1 ? 'Noted. You can say why, if you like.' : 'Rating cleared');
    },
    /** Why an AI's part wasn't good (optional); pressing the chosen reason again takes it back. */
    async 'rate-reason'(el) {
      const reason = el.getAttribute('aria-pressed') === 'true' ? null : el.dataset.reason;
      const r = await api(`/api/tasks/${el.dataset.id}/rate`, { method: 'POST', body: { part: el.dataset.part, engine: el.dataset.engine, value: -1, reason } });
      noteTaskRated(el.dataset.id, r.ratings); // Tasks shows what was wrong
      redrawRateRow(el, r.ratings);
      toast(reason ? `Noted: ${RATE_REASONS[reason]}` : 'Reason taken back');
    },

    /** Statistics: clear every rating, after a plain-words confirmation. */
    'ratings-clear-ask'() {
      S.confirmClearRatings = true;
      renderPage();
      $('[data-action="ratings-clear"]')?.focus();
    },
    'ratings-clear-cancel'() {
      S.confirmClearRatings = false;
      renderPage();
      $('[data-action="ratings-clear-ask"]')?.focus();
    },
    async 'ratings-clear'(el) {
      el.disabled = true;
      try {
        const r = await api('/api/ratings', { method: 'DELETE' });
        toast(r.cleared ? `Cleared ${plural(r.cleared, 'rating')}. Automatic chooses without them now.` : 'There were no ratings to clear');
      } finally {
        S.confirmClearRatings = false;
        S.allRatings = null;
        S.toolRatings = null;
        S.statsAt = 0;
        if (S.chat.thread) S.chat.thread.ratings = {};
        renderPage();
        $('#ratings-title')?.focus(); // the buttons are gone; focus stays on the card
      }
    },

    async 'ratings-all'() {
      await loadAllRatings();
      renderPage();
      $('#all-ratings-title')?.focus();
    },
    async 'ratings-more'(el) {
      el.disabled = true;
      const at = S.allRatings?.rows.length ?? 0;
      await loadAllRatings(true);
      renderPage();
      [...document.querySelectorAll('[data-action="rating-remove"]')][at]?.focus();
    },
    'ratings-all-close'() {
      S.allRatings = null;
      renderPage();
      $('[data-action="ratings-all"]')?.focus();
    },
    /** Takes back one rating, from the full list on Statistics. Focus moves to the next one. */
    async 'rating-remove'(el) {
      const buttons = [...document.querySelectorAll('[data-action="rating-remove"]')];
      const at = buttons.indexOf(el);
      el.disabled = true;
      let r;
      try {
        r = await api(`/api/ratings/${el.dataset.id}`, { method: 'DELETE' });
        toast('Rating removed. Undo puts it back.');
      } catch (err) {
        el.disabled = false;
        return toast(err.message, true);
      }
      const row = S.allRatings?.rows.find((x) => String(x.id) === el.dataset.id);
      if (row) {
        row.removed = true;
        row.undo = r.undo ?? null;
        S.allRatings.total = Math.max(0, S.allRatings.total - 1);
      }
      S.statsAt = 0;
      S.toolRatings = null;
      // A conversation that's open shows the rating gone too.
      if (el.dataset.thread && String(S.chat.thread?.id) === el.dataset.thread) S.chat.thread.ratings = (await api(`/api/assistant/threads/${el.dataset.thread}`)).ratings ?? {};
      renderPage();
      const left = [...document.querySelectorAll('[data-action="rating-remove"]')];
      ($(`[data-action="rating-undo"][data-id="${el.dataset.id}"]`) ?? left[Math.min(at, left.length - 1)] ?? $('#all-ratings-title'))?.focus();
    },
    /** Puts back a rating just removed, where it was in the list. */
    async 'rating-undo'(el) {
      el.disabled = true;
      const rows = S.allRatings?.rows ?? [];
      const i = rows.findIndex((x) => String(x.id) === el.dataset.id);
      let r;
      try {
        r = await api('/api/ratings/undo', { method: 'POST', body: { token: el.dataset.token } });
      } catch (err) {
        if (i >= 0) rows[i].undo = null;
        renderPage();
        $('#all-ratings-title')?.focus();
        return toast(err.message, true);
      }
      if (i >= 0 && r.rating) {
        rows[i] = r.rating;
        S.allRatings.total += 1;
      }
      S.statsAt = 0;
      S.toolRatings = null;
      const th = r.rating?.thread_id;
      if (th && String(S.chat.thread?.id) === String(th)) S.chat.thread.ratings = (await api(`/api/assistant/threads/${th}`)).ratings ?? {};
      renderPage();
      ($(`[data-action="rating-remove"][data-id="${r.rating?.id}"]`) ?? $('#all-ratings-title'))?.focus();
      toast('Rating put back');
    },
    /** Downloads the ratings the list shows (all of them, or the filtered ones) as a CSV file. */
    async 'ratings-csv'(el) {
      // From Settings it's always every rating; on Statistics, the ones the list shows.
      const f = el.dataset.all ? {} : S.allRatings?.filter ?? {};
      const q = new URLSearchParams();
      for (const k of ['engine', 'value', 'kind']) if (f[k]) q.set(k, f[k]);
      el.disabled = true;
      try {
        const res = await fetch(`/api/ratings/export?${q}`, { headers: { 'x-acc-request': '1' } });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Couldn’t make the file. Try again.');
        const name = /filename="([\w.-]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'RunFex-ratings.csv';
        saveFile(name, await res.blob());
        toast('Saved your ratings as a CSV file');
      } catch (err) {
        toast(err.message, true);
      } finally {
        el.disabled = false;
      }
    },
    /** Filters the full list to Good or Not good. */
    async 'ratings-filter-value'(el) {
      if (!S.allRatings) return;
      S.allRatings.filter = { ...S.allRatings.filter, value: el.dataset.value || null };
      await loadAllRatings();
      renderPage();
      $(`[data-action="ratings-filter-value"][data-value="${el.dataset.value}"]`)?.focus();
    },

    /** Task panel: opens the next finished task waiting for a rating, with focus on its Good button. */
    async 'next-to-rate'(el) {
      const n = nextToRate(el.dataset.from);
      if (!n) return toast('Nothing else is waiting for your rating');
      await openTask(n.id);
      // The result and its rating row arrive once the task's details load.
      for (let i = 0; i < 40 && !$('#modal-root .rate-btn'); i++) await new Promise((r) => setTimeout(r, 100));
      $('#modal-root .rate-btn')?.focus();
    },
    'open-torate'() {
      openToRate();
    },
    /** Statistics and Overview stop asking about recent work; Settings → Smart routing turns it back on. */
    async 'ratings-ask-off'(el) {
      el.disabled = true;
      try {
        await api('/api/settings', { method: 'PUT', body: { ratings_ask: false } });
      } catch (err) {
        el.disabled = false;
        return toast(err.message, true);
      }
      if (S.stats?.ratings) S.stats.ratings.waiting = [];
      if (S.data?.settings) S.data.settings.ratings_ask = false;
      renderPage();
      ($('#ratings-title') ?? $('#content'))?.focus();
      toast('RunFex won’t ask about recent work again. Turn it back on in Settings → Smart routing.');
    },
  };

  return { allRatings, filterRatings, nextToRateBtn, openToRate, toolRatingsCard, actions };
}

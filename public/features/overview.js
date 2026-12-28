/** The Overview page and its command bar. Arranging it, and what needs you, are in features/home.js. */
import { $ } from '../core/dom.js';
import { esc, fmtNum, fmtUsd, or, plural, rel, reportingCost, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineById, engineLogo, logo } from '../core/logos.js';
import { writeStore } from '../core/store.js';
import { teamReady } from './billing.js';
import { suggestions } from './assistant.js';
import {
  accountLine, bar, barCls, dailyTotal, emptyBlock, KIND_LABEL, limitMeters, pill, SEVERITY_ICON, tile, toolStatus,
} from './parts.js';
import { rateNudge } from './ratings.js';

export function createOverview({ S, renderPage, home, lineupStrip, loadLocal, sending, taskRow, teamStrip }) {
  function connectPrompt(d) {
    const local = S.local;
    // Connected but not ready yet (not signed in, not installed): point to its page to finish.
    const pending = d.engines.filter((e) => e.kind === 'cli' && e.integration_id && !e.ready);
    const found = (local ?? []).filter((l) => l.installed && !l.connected_id);
    const buttons = [
      ...pending.map((e) => `<a class="btn primary" href="#tool-${e.integration_id}">${engineLogo(e, 'xs')}Finish setting up ${esc(e.label)}</a>`),
      ...found.map((l) => `<button class="btn" data-action="connect-local" data-id="${esc(l.id)}">${logo({ vendor: l.vendor, name: l.name, adapter: l.id }, 'xs')}Connect ${esc(l.name)}</button>`),
    ];
    if (!buttons.length) buttons.push('<button class="btn" data-action="add-tool">Connect an AI app</button>');
    const why = pending.length ? ` ${pending.map((e) => e.reason).join(' ')}` : '';
    return `<div class="hero-connect">
      <p>Connect Claude Code, Codex, Gemini CLI, GitHub Copilot or Cursor, already signed in on this computer, to ask questions and run tasks from here.${esc(why)}</p>
      <div class="form-actions">${buttons.join('')}<a class="btn ghost" href="#settings">Use an API key instead</a></div></div>`;
  }

  function hero(d) {
    const e = d.engine;
    const hour = new Date().getHours();
    const greet = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const ask = d.demo
      ? `<p class="hero-note">The assistant works with your real data. Exit demo to ask it something.</p>${d.team?.lineup ? `<div class="hero-team"><span class="lineup-label">AI team</span>${lineupStrip(d.team.lineup)}</div>` : ''}`
      : !e
        ? sending.blocked(d) || connectPrompt(d)
        : heroCommand(d);
    return `<section class="hero a-hero">
      <div class="hero-top"><div><div class="eyebrow">${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</div>
        <h2>${esc(greet)}, ${esc(S.user.username)}</h2></div>${home.arrangeButton()}</div>
      ${ask}
      ${rateNudge(d)}
    </section>`;
  }

  /** The overview's command bar: ask the assistant, or hand the goal to the AI team. */
  function heroCommand(d) {
    const e = d.engine;
    const team = S.heroMode === 'team';
    const all = S.heroMode === 'compare';
    const ready = teamReady(d.engines);
    const smart = d.engine_choice === 'auto' && ready.length > 1;
    const toggle = `<div class="mode-switch" role="group" aria-label="How to run it">
      <button type="button" class="mode-btn" data-action="hero-mode" data-mode="ask" aria-pressed="${!team && !all}">${ICON.chat}${smart ? 'Ask' : `Ask ${esc(e.label)}`}</button>
      <button type="button" class="mode-btn" data-action="hero-mode" data-mode="team" aria-pressed="${team}">${ICON.team}AI team</button>
      <button type="button" class="mode-btn" data-action="hero-mode" data-mode="compare" aria-pressed="${all}">${ICON.grid}Ask all</button></div>`;
    if (all) {
      return `${toggle}<form class="command" data-form="team-quick" data-mode="compare">
          <span class="command-engine team-mark">${ICON.grid}</span>
          <input class="command-input" name="goal" placeholder="Ask every connected AI the same thing…" autocomplete="off" maxlength="4000" aria-label="Question for every AI">
          <button class="btn primary" type="submit">${ICON.send}<span class="hide-sm">Ask all</span></button>
        </form>
        <div class="lineup">${ready.map((x) => `<span class="lineup-step">${engineLogo(x, 'xs')}<span>${esc(x.label)}</span></span>`).join('')}<span class="lineup-arrow" aria-hidden="true">→</span><span class="lineup-step">${d.team?.lineup ? engineById(d.team.lineup.builder.id, d.team.lineup.builder.label) : ''}<span><b>Combine</b> ${esc(d.team?.lineup?.builder.label ?? '')}</span></span></div>
        <p class="hero-foot">${ready.length > 1 ? `${esc(sending.askAllNote(ready.slice(0, 6).map((x) => x.id), d.team?.lineup?.builder.id))} You can read each answer on the task.` : 'Connect more AIs to compare their answers. With one, you get its answer.'}</p>`;
    }
    if (!team) {
      return `${toggle}<form class="command" data-form="ask">
          <span class="command-engine" id="route-logo" data-mount title="${esc(smart ? 'Automatic: the best AI for each request' : `${e.label}, ${e.via}`)}">${smart ? `<span class="logo sm hue-brand">${ICON.spark}</span>` : engineLogo(e, 'sm')}</span>
          <input class="command-input" name="text" data-route="ask" placeholder="${smart ? 'Ask anything, or hand it work. The best AI for it answers…' : `Ask ${esc(e.label)} about your tools, or tell it what to do…`}" autocomplete="off" maxlength="8000" aria-label="Ask the assistant">
          <button class="btn primary" type="submit">${ICON.send}<span class="hide-sm">Ask</span></button>
        </form>
        <div class="route-hint" id="route-hint" aria-live="polite" data-mount></div>
        <div class="chips">${suggestions(d).map((p) => `<button class="chip" data-action="ask" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        <p class="hero-foot">${smart ? `<b>Automatic</b>: each request goes to whichever of your ${ready.length} AIs suits it best, using your plans before any API key` : `Runs through <b>${esc(e.label)}</b> with ${esc(e.via)}`} · <a href="#assistant">Open chat</a> · <a href="#settings">Change</a></p>`;
    }
    return `${toggle}<form class="command" data-form="team-quick">
        <span class="command-engine team-mark">${ICON.team}</span>
        <input class="command-input" name="goal" data-route="team" placeholder="Describe what the team should make…" autocomplete="off" maxlength="4000" aria-label="Goal for the AI team">
        <button class="btn primary" type="submit">${ICON.play}<span class="hide-sm">Start</span></button>
      </form>
      <div id="team-lineup" data-mount>${teamStrip(d.team?.lineup)}</div>
      <div class="route-hint" id="route-hint" aria-live="polite" data-mount></div>
      <p class="hero-foot">Each AI does the part it’s best at, in the background. Follow it on the Tasks page. <button class="link" type="button" data-action="team-folder">${ICON.folder}Work on files in a folder</button> · <a href="#settings">Change who does what</a></p>`;
  }

  /** The dashboard's Up next: queued and scheduled tasks, then the next automation runs. */
  function upNext(d) {
    const scheduled = (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
    const autos = d.automations_paused ? [] : scheduled;
    const tasks = d.upcoming.slice(0, 6);
    const rows = [
      ...tasks.map((t) => taskRow(t, { compact: true })),
      ...autos.slice(0, Math.max(0, 6 - tasks.length)).map((a) => `<a class="row" href="#automations"><div class="status-ico s-scheduled">${ICON.repeat}</div>
        <div class="row-main"><div class="row-title">${esc(a.name)}</div><div class="row-sub">${esc(a.schedule_text)} · ${esc(a.mode_label)}</div></div>
        <div class="row-time" title="${esc(when(a.next_run_at))}">${esc(rel(a.next_run_at))}</div></a>`),
      ...(d.automations_paused && scheduled.length ? [`<a class="row" href="#automations"><div class="status-ico s-queued">${ICON.pause}</div>
        <div class="row-main"><div class="row-title">Automations are paused</div><div class="row-sub">${plural(scheduled.length, 'automation')} won’t run until you resume them</div></div></a>`] : []),
    ];
    return rows.length ? `<div class="rows">${rows.join('')}</div>` : emptyBlock('Nothing is scheduled', 'Queued tasks and your next automation runs appear here.', !d.demo ? '<button class="btn small" data-action="new-automation">New automation</button>' : '');
  }

  function welcome() {
    const local = S.local;
    const first = local?.find((l) => l.installed && !l.connected_id); // the one primary button
    const item = (l) => {
      const state = !l.installed ? 'Not installed' : l.signed_in ? 'Installed and signed in' : l.signed_in == null ? 'Installed, sign-in not checked' : 'Installed, not signed in';
      return `<div class="welcome-app">${logo({ vendor: l.vendor, name: l.name, adapter: l.id }, 'sm')}<div class="min0"><b>${esc(l.name)}</b><span class="faint small block">${esc(state)} · ${esc(l.account_kind)}</span></div>
        ${l.connected_id ? `<a class="btn small" href="#tool-${l.connected_id}">Open</a>` : `<button class="btn small ${l === first ? 'primary' : ''}" data-action="connect-local" data-id="${esc(l.id)}">Connect</button>`}</div>`;
    };
    return `<section class="hero welcome">
      <div class="eyebrow">Welcome, ${esc(S.user.username)}</div>
      <h2>Run the right AI. See what it changed.</h2>
      <p>Connect the AI tools you already use to route jobs and track their usage. For work in a project folder, open the task afterward to review its file changes and undo them if needed.</p>
      <div class="welcome-apps">${local === null ? '<div class="faint small"><span class="spin"></span> Looking for AI apps on this computer…</div>' : local.map(item).join('')}</div>
      <div class="form-actions"><button class="btn" data-action="add-tool">${ICON.key}Connect with an API key or track a tool</button><button class="btn ghost" data-action="toggle-demo">Explore with demo data</button></div>
      <p class="small welcome-restore">Used RunFex on another computer? <button class="link" data-action="go-cloud-sync">Bring it here from your Cloud Runner</button></p>
    </section>`;
  }

  const views = {
    dashboard() {
      const d = S.data;
      const s = d.stats;
      const tools = d.tools.filter((t) => t.kind !== 'builtin');
      if (!d.demo && !tools.length) return welcome();
      const warnAt = d.settings.usage_warn_pct;
      const ceilPct = s.ceiling_usd && s.cost_mtd != null ? (s.cost_mtd / s.ceiling_usd) * 100 : null;
      const running = d.tasks.filter((t) => t.status === 'running');
      const budgeted = d.tools.filter((t) => t.enabled && t.budget_usd);
      const limited = d.tools.filter((t) => t.enabled && t.limits);
      const limits = (d.budgets ?? []).filter((b) => b.scope !== 'team'); // one for each AI team task has no running total
      const sm = d.summary;
      const smSource = !sm ? '' : sm.source === 'ai' ? `AI-generated by ${sm.by ?? 'the assistant'} from your data` : sm.source === 'demo' ? 'Sample summary' : 'Generated from your data';
      const work = running.filter((t) => t.kind !== 'session');
      const stalled = work.filter((t) => t.stalled).length;
      const nextEta = work.map((t) => t.eta_at && !t.overdue && Date.parse(t.eta_at)).filter(Boolean).sort((a, b) => a - b)[0];
      const runningSub = stalled ? `${stalled} may be stuck` : nextEta ? `Next done ${rel(new Date(nextEta).toISOString())}` : s.sessions_running ? `${s.sessions_running} live · ${s.queued} queued` : `${s.queued} queued · ${s.scheduled} scheduled`;

      return `<div class="dash">
        ${hero(d)}
        ${home.layout({
          numbers: `<div class="tiles a-tiles">
          ${tile('Running now', s.running, runningSub, { cls: stalled ? 'warn' : s.running ? 'info' : '', icon: 'play' })}
          ${tile('Tokens today', fmtNum(s.tokens_today), 'Where reported, UTC day', { icon: 'bolt', trend: dailyTotal(d, 'tokens') })}
          ${tile('Spend this month', fmtUsd(s.cost_mtd), ceilPct != null ? `${Math.round(ceilPct)}% of ${fmtUsd(s.ceiling_usd)}` : reportingCost(s.tools_reporting_cost), { cls: ceilPct == null ? '' : barCls(ceilPct, warnAt), trend: dailyTotal(d, 'cost'), na: 'No cost data' })}
          ${tile('Completed today', s.completed_today, 'By your tools', { icon: 'check' })}
          ${tile('Failed today', s.failed_today, s.failed_today ? 'Details in Tasks' : 'Nothing has failed', { cls: s.failed_today ? 'err' : '', icon: 'x' })}
          ${tile('Tools connected', s.connected, s.needs_attention ? `${s.needs_attention} ${s.needs_attention === 1 ? 'needs' : 'need'} attention` : `${s.active} active now`, { cls: s.needs_attention ? 'warn' : '', icon: 'tools' })}
        </div>`,
          attention: home.attention(),
          running: `<section class="card a-running">
          <div class="card-head"><h3>Running now</h3>${home.waitingNote(s)}</div>
          ${running.length ? `<div class="rows">${running.slice(0, 6).map((t) => taskRow(t, { compact: true })).join('')}</div>` : emptyBlock('Nothing is running', 'Tasks and live sessions show up here as they happen.')}
        </section>`,
          recent: home.recent(),
          tools: `<section class="card a-tools">
          <div class="card-head"><h3>Your AI tools</h3><a class="aside" href="#map">${ICON.map} Map</a><button class="aside link aside-next" data-action="add-tool">${ICON.plus} Connect</button></div>
          <div class="rows">${tools.map((t) => {
            const st = toolStatus(t);
            const sub = t.current_activity ? `Running: ${t.current_activity}` : accountLine(t) ?? KIND_LABEL[t.kind];
            const fig = t.tokens_today != null ? `${fmtNum(t.tokens_today)} today` : t.cost_mtd != null ? `${fmtUsd(t.cost_mtd)} this month` : '';
            return `<a class="row tool-row" href="#tool-${t.id}">${logo(t, 'sm')}<div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(sub)}</div></div>
              <div class="row-end"><span class="num">${esc(fig)}</span>${pill(st.cls, st.label)}</div></a>`;
          }).join('')}</div>
        </section>`,
          summary: `<section class="card summary a-summary">
          <div class="card-head">${ICON.spark}<h3>Daily summary</h3></div>
          <p>${esc(sm?.text ?? 'No summary yet. It is generated after the first sync, or you can generate one now.')}</p>
          <div class="meta">
            ${sm ? `<span>${esc(smSource)} · ${esc(rel(sm.generated_at))}</span>` : ''}
            ${sm?.error ? `<span class="warn-text">${esc(sm.error)}</span>` : ''}
            ${!d.demo ? '<button class="btn small ghost" data-action="refresh-summary">Regenerate</button>' : ''}
          </div>
        </section>`,
          upcoming: `<section class="card a-upcoming">
          <div class="card-head"><h3>Up next</h3><a class="aside" href="#automations">Automations ${ICON.chevron}</a></div>
          ${upNext(d)}
        </section>`,
          backup: home.backup(),
          activity: `<section class="card a-activity">
          <div class="card-head"><h3>Recent activity</h3></div>
          ${d.feed.length ? `<div class="rows">${d.feed.slice(0, 8).map((e) => {
            const sev = e.kind.includes('failed') ? 'err' : e.kind === 'connection' && /fail|no longer|not found/.test(e.message) ? 'err' : e.kind.includes('completed') || /ready|reconnected/.test(e.message) ? 'ok' : 'info';
            return `<div class="row"><div class="status-ico s-${sev}">${ICON[SEVERITY_ICON[sev]]}</div><div class="row-main"><div class="row-sub strong">${esc(e.message)}</div></div><div class="row-time">${esc(rel(e.created_at))}</div></div>`;
          }).join('')}</div>` : emptyBlock('No activity yet', 'Syncs, task updates and connection changes are listed here.')}
        </section>`,
          limits: `<section class="card a-limits">
          <div class="card-head"><h3>Budgets and limits</h3><a class="aside" href="#usage">Usage ${ICON.chevron}</a></div>
          <div class="limits-grid">${s.ceiling_usd || budgeted.length ? `<div class="limit-budgets">${s.ceiling_usd ? `<div class="meter"><div class="meter-top"><span>All tools this month</span><b>${or(fmtUsd(s.cost_mtd), 'No cost data')} / ${esc(fmtUsd(s.ceiling_usd))}</b></div>${bar(ceilPct ?? 0, barCls(ceilPct ?? 0, warnAt))}</div>` : ''}
          ${budgeted.map((t) => `<div class="meter"><div class="meter-top"><span>${esc(t.name)}</span><b>${t.budget_pct == null ? '<span class="faint">No cost data</span>' : `${esc(fmtUsd(t.cost_mtd))} / ${esc(fmtUsd(t.budget_usd))}`}</b></div>${bar(t.budget_pct ?? 0, barCls(t.budget_pct ?? 0, warnAt))}</div>`).join('')}</div>` : ''}
          ${limits.length ? `<div class="limit-budgets">${limits.map((b) => `<div class="meter"><div class="meter-top"><span>${esc(b.covers)}, ${esc(b.limit_text)}</span><b>${b.used_text == null ? '<span class="faint">Not available</span>' : `${esc(b.used_text)} so far`}</b></div>${b.pct == null ? '' : bar(b.pct, barCls(b.pct, Math.min(...(d.settings.budget_warn ?? []), 100)))}</div>`).join('')}</div>` : ''}
          ${limited.map((t) => `<div class="limit-group"><div class="limit-name">${logo(t, 'xs')}${esc(t.name)} plan limits</div>${limitMeters(t)}</div>`).join('')}</div>
          ${!budgeted.length && !s.ceiling_usd && !limited.length && !limits.length ? emptyBlock('No budgets set', 'Set a monthly budget on a tool, or a ceiling in Settings, to track limits here.') : ''}
          <p class="fine">Claude.ai and ChatGPT plan limits aren’t available through their APIs. Codex’s limits appear here when Codex reports them in its logs.</p>
        </section>`,
        })}
      </div>`;
    },
  };

  const after = {
    dashboard() {
      const tools = S.data.tools.filter((t) => t.kind !== 'builtin');
      if ((!tools.length || !S.data.engine) && !S.demo && S.local === null) loadLocal().then(() => S.page === 'dashboard' && renderPage({ soft: true }));
    },
  };

  const actions = {
    'hero-mode'(el) {
      S.heroMode = ['team', 'compare'].includes(el.dataset.mode) ? el.dataset.mode : 'ask';
      writeStore('acc-hero-mode', S.heroMode);
      renderPage();
      $('.command-input')?.focus();
    },
  };

  return { views, after, actions };
}

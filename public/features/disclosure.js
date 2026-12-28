/**
 * What leaves this computer (server/disclosure.js, enforced in server/sending.js): the settings card, a project's own
 * list of AIs, the notice shown once before anything is sent, the question before several AIs get the same request, and
 * the lines that name the companies. The server refuses what isn't allowed whatever this page does.
 * app.js passes in its helpers (`h`) and adds the actions below to its own.
 */

import { teamReady } from './billing.js';
import { keepTabIn } from './shell.js';

/** Requests that send something to an AI. The one-time notice comes before the first of them. */
const RUNS = /^\/api\/(claude-tasks|team-tasks|automations|automations\/\d+(\/run)?|tasks\/\d+\/(retry|follow-up)|sessions\/\d+\/resume|summary\/refresh)$/;

const inWords = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');
const uniq = (list) => [...new Set(list)];

export function createDisclosure(h) {
  const { S, esc, ICON } = h;
  const D = () => S.data?.disclosure;
  const companies = () => D()?.companies ?? {};
  const label = (id) => S.data?.engines.find((e) => e.id === id)?.label ?? companies()[id]?.label ?? id;
  const company = (id) => companies()[id]?.company ?? label(id);
  const readyIds = () => (S.data?.engines ?? []).filter((e) => e.ready).map((e) => e.id);
  const teamIds = () => teamReady(S.data?.engines).map((e) => e.id);
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

  /** ", now part of …", for a company that belongs to another. */
  const owner = (ids, c) => {
    const id = ids.find((x) => company(x) === c && companies()[x]?.owner);
    return id ? `, ${companies()[id].owner}` : '';
  };
  /** "Anthropic (Claude Code), OpenAI (Codex) and Google (Gemini CLI)": each company once, with its AIs. */
  function names(ids) {
    const by = new Map();
    for (const id of uniq(ids)) by.set(company(id), [...(by.get(company(id)) ?? []), label(id)]);
    return inWords([...by].map(([c, ais]) => `${c} (${ais.join(', ')}${owner(ids, c)})`));
  }
  /** Where a company passes it on, for the AIs that do. */
  const alsoNote = (ids) => uniq(ids).filter((id) => companies()[id]?.also).map((id) => ` ${label(id)} passes it to ${companies()[id].also}.`).join('');

  // ── Dialogs ──
  /** A question in its own window over the page, so a form open underneath keeps what you typed. Resolves to the button's value, or '' when closed. `read` gets the window as it closes. */
  function ask(title, body, buttons, read = () => {}) {
    return new Promise((resolve) => {
      const box = document.createElement('dialog');
      box.className = 'send-dialog';
      box.setAttribute('aria-labelledby', 'send-title');
      box.innerHTML = `<form method="dialog"><h2 id="send-title">${esc(title)}</h2>${body}
        <div class="form-actions">${buttons.map(([value, text, kind], i) => `<button class="btn ${kind ?? ''}" value="${value}" ${i ? '' : 'autofocus'}>${esc(text)}</button>`).join('')}</div></form>`;
      box.addEventListener('keydown', (e) => {
        e.stopPropagation(); // Escape closes this, not the panel underneath
        if (e.key === 'Tab') keepTabIn(box, e);
      });
      box.addEventListener('close', () => {
        read(box);
        box.remove();
        resolve(box.returnValue);
      });
      document.body.append(box);
      box.showModal();
    });
  }

  const save = async (body) => {
    const view = await h.api('/api/disclosure', { method: 'PUT', body });
    if (S.data && !S.data.demo) S.data.disclosure = view;
  };

  const goSettings = () => {
    location.hash = '#settings';
    setTimeout(() => document.getElementById('set-sending')?.scrollIntoView(), 60);
  };

  let open = null;
  /**
   * The notice, once. `first`: something is about to be sent, so it can be called off. Only OK
   * counts as having seen it: closing it, or going to Settings first, shows it again next time. Resolves to whether to go on.
   */
  function notice(first) {
    open ??= (async () => {
      const ids = readyIds();
      const to = ids.length ? ids : Object.keys(companies());
      const was = S.data.settings?.summary_mode !== 'rules';
      const autos = S.data.automations.filter((a) => a.enabled && a.schedule?.every !== 'manual').length;
      let summary = was;
      const pick = await ask(first ? 'Before your first request to an AI' : 'What leaves this computer', `
        <p>RunFex runs on this computer, but the AIs don’t. What you send one goes to the company behind it, under your own account with that company:</p>
        <ul>${uniq(to.map(company)).map((c) => `<li><b>${esc(c)}</b> · ${esc(to.filter((id) => company(id) === c).map(label).join(', ') + owner(to, c))}</li>`).join('')}</ul>
        ${alsoNote(to) ? `<p class="muted small">${esc(alsoNote(to).trim())}</p>` : ''}
        <p>That includes what you type, the files you attach, the earlier messages in the same chat, your standing instructions, and dashboard data the AI looks up, such as task names and usage. An AI working in a folder can read the files there.</p>
        <label class="switch"><span><span class="switch-label">Write the daily summary with AI</span><span class="faint small">Every few hours, by itself, it sends an AI your tools’ names, status and errors, task names, spending and budgets. Off, or until you press ${first ? 'Continue' : 'OK'}, it’s built on this computer.</span></span><input type="checkbox" name="summary" ${was ? 'checked' : ''}></label>
        <p>${autos ? `Your ${autos === 1 ? 'scheduled automation' : `${autos} scheduled automations`} ${autos === 1 ? 'keeps' : 'keep'} running as you set ${autos === 1 ? 'it' : 'them'} up, and ${autos === 1 ? 'sends' : 'send'} things without asking each time. You can pause ${autos === 1 ? 'it' : 'them'} on the Automations page.` : 'Automations you schedule send things too, without asking each time.'}</p>
        <p class="muted small">In Settings you can choose which AIs are allowed, for everything or for one project, or turn on local-only mode so nothing goes to an AI.</p>`,
      first ? [['ok', 'Continue', 'primary'], ['settings', 'Open settings'], ['', 'Cancel', 'ghost']] : [['ok', 'OK', 'primary'], ['settings', 'Open settings']], (box) => (summary = box.querySelector('[name="summary"]').checked));
      if (pick === 'ok') {
        // Before the notice counts as seen, so no summary goes out if you turned it off here.
        if (summary !== was) {
          await h.api('/api/settings', { method: 'PUT', body: { summary_mode: summary ? 'ai' : 'rules' } });
          if (S.data.settings) S.data.settings.summary_mode = summary ? 'ai' : 'rules';
        }
        await save({ seen: true });
      }
      if (pick === 'settings') goSettings();
      return pick === 'ok';
    })().finally(() => (open = null));
    return open;
  }

  /** The AIs a request goes to when it's more than one, or []. */
  async function several(path, body) {
    const team = S.data.team?.lineup;
    let mode = body?.mode ?? 'team';
    let folder = body?.folder ?? null;
    let text = body?.goal ?? null;
    let way = body?.isolation; // undefined: the project's usual way. Some AIs can't take part in a separate copy.
    const id = Number(path.match(/\/(\d+)\//)?.[1]);
    if (path.startsWith('/api/automations/')) {
      const a = S.data.automations.find((x) => x.id === id);
      [mode, folder, text, way] = [a?.mode, a?.folder, a?.prompt, a?.isolation ?? null];
    } else if (path.startsWith('/api/tasks/')) {
      const t = S.data.tasks.find((x) => x.id === id);
      if (t?.kind !== 'team' || body?.engine) return []; // "Go on with" one of them
      [mode, folder, text, way] = [t.team?.mode ?? 'team', t.folder, body?.text ?? t.description, t.isolation ?? null];
    } else if (path !== '/api/team-tasks') return [];
    if (mode === 'compare') return uniq([...teamIds().slice(0, 6), team?.builder.id].filter(Boolean));
    if (mode !== 'team') return [];
    const q = new URLSearchParams({ ...(folder ? { folder: '1', dir: folder, ...(way === undefined ? {} : { isolation: way ?? '' }) } : {}), ...(text ? { text: String(text).slice(0, 1000) } : {}) });
    const { lineup } = await h.api(`/api/team?${q}`);
    return uniq(Object.values(lineup ?? {}).map((e) => e.id));
  }

  const stop = () => {
    throw new Error('Nothing was sent.');
  };

  /** Runs before a request that sends something to an AI: throws when you call it off. Chat messages pass 'chat'. */
  async function before(path, body) {
    const setsUp = /^\/api\/automations(\/\d+)?$/.test(path); // it only runs later, so the notice comes now, in local-only mode too
    if (!D() || S.data.demo || (D().local_only && !setsUp) || (path !== 'chat' && !RUNS.test(path)) || body?.enabled === false) return;
    if (!D().seen && !(await notice(true))) stop();
    if (!D().confirm_many || setsUp) return;
    const ids = await several(path, body);
    if (ids.length < 2) return;
    const go = await ask(`Send this to ${ids.length} AIs?`, `<p>It goes to ${esc(names(ids))}.${esc(alsoNote(ids))}</p>
      <p class="muted small">If one can’t do its part, another AI you allow${D().same_company ? ' from the same company' : ''} may take over. You turned this question on in Settings → What leaves this computer.</p>`, [['ok', 'Send', 'primary'], ['', 'Cancel', 'ghost']]);
    if (go !== 'ok') stop();
  }

  /** Someone who already used RunFex sees the notice once when they open it. A new install sees it before its first run. */
  function onOpen() {
    const d = S.data;
    if (d && !d.demo && D() && !D().seen && !D().new_install && !D().local_only && readyIds().length) notice(false).catch((err) => h.toast(err.message, true));
  }

  // ── Notes where it matters ──
  const note = (text) => `<p class="faint small send-note">${esc(text)}</p>`;

  /** Under Ask all. */
  function askAllNote(ids, combiner) {
    return `${ids.length ? `Your question goes to ${names(ids)}, under your account with each.${alsoNote(ids)}` : ''}${combiner && ids.length > 1 ? ` ${label(combiner)} then gets every answer, to combine them.` : ''}`;
  }

  /** Under an AI team's lineup: what one AI writes goes to the next one's company. */
  function teamNote(lineup) {
    const ids = lineup ? uniq(Object.values(lineup).map((e) => e.id)) : [];
    if (!ids.length) return '';
    return note(ids.length === 1 ? `Everything goes to ${names(ids)}.${alsoNote(ids)}`
      : `Your request, and what each AI writes, is passed on to the others: ${names(ids)}.${alsoNote(ids)}`);
  }

  /** In the automation form. It follows the choice of how it runs (see the listener below). */
  function automationNote(mode) {
    const d = S.data;
    // Only the AIs whose sign-in covers it: an automation may run without you there.
    const ids = (mode === 'compare' ? teamReady(d.engines).map((e) => e.id) : readyIds()).filter((id) => !d.engines.find((e) => e.id === id)?.not_for?.scheduled);
    const team = d.team?.lineup;
    const fixed = d.engine_choice !== 'auto' ? d.engine?.id : null;
    const what = 'Each run sends this prompt, any dashboard data the AI asks for, and files it reads in the folder you choose';
    if (!ids.length) return `${what}.`;
    const to = mode === 'compare' ? `to all of these: ${names([...ids.slice(0, 6), ...(team ? [team.builder.id] : [])])}`
      : mode === 'team' ? `to the AI team, which passes its work between ${names(Object.values(team ?? {}).map((e) => e.id))}`
        : fixed ? `to ${names([fixed])}` : `to the AI best suited to it: ${ids.length > 1 ? 'one of ' : ''}${names(ids)}`;
    return `${mode === 'compare' ? what.replace(', any dashboard data the AI asks for, and files it reads in the folder you choose', '') : what} ${to}.`;
  }
  document.addEventListener('change', (e) => {
    const box = e.target.matches?.('[data-auto-mode]') && document.getElementById('au-sends');
    if (box) box.textContent = automationNote(e.target.value);
  });

  /** Under the composer: which files go, and to whom. */
  function filesText() {
    const c = S.chat;
    const now = c.files ?? [];
    const old = uniq((c.thread?.items ?? []).filter((x) => x.role === 'user').flatMap((x) => (x.files ?? []).map((f) => f.name))).filter((n) => !now.some((f) => f.name === n));
    if (!now.length && !old.length) return '';
    const d = S.data;
    const ids = readyIds();
    const last = c.thread?.engine && ids.includes(c.thread.engine) ? c.thread.engine : null;
    const to = d.engine_choice !== 'auto' ? names([d.engine.id])
      : ids.length === 1 ? names(ids) : `the AI that answers: one of ${names(ids)}${last ? `. ${label(last)} answered last` : ''}`;
    const list = (l) => inWords(l.slice(0, 4)) + (l.length > 4 ? ` and ${l.length - 4} more` : '');
    return now.length ? `${list(now.map((f) => f.name))} ${now.length > 1 ? 'go' : 'goes'} with your next message${old.length ? `, along with ${list(old)} from earlier in this chat if there’s room` : ''}, to ${to}.`
      : `${list(old)} from earlier in this chat ${old.length > 1 ? 'go' : 'goes'} along again with your next message, if there’s room, to ${to}.`;
  }
  const filesNote = () => `<p class="chat-foot send-note" id="chat-sends" aria-live="polite" ${filesText() ? '' : 'hidden'}>${esc(filesText())}</p>`;
  function redrawFiles() {
    const box = document.getElementById('chat-sends');
    if (!box) return;
    box.textContent = filesText();
    box.hidden = !box.textContent;
  }

  /** In a chat's "Automatic: … → …" line, when the conversation now goes to another company. */
  const routeCompany = (r) => (r.company && !r.handoff ? ` <span class="faint">· This chat now goes to ${esc(r.company)}</span>` : '');

  /** Instead of "Connect an AI" when it's these settings that hold every AI back. '' when it isn't. */
  function blocked(d) {
    const held = d.engines.filter((e) => e.held);
    const local = d.disclosure?.local_only;
    if (d.demo || d.engine || !(local || held.length)) return '';
    return `<div class="callout info send-blocked">${ICON.shield}<span class="grow"><b>${local ? 'Local-only mode is on.' : 'No AI you allow is ready.'}</b> ${esc(local
      ? 'Nothing is sent to an AI: chats, tasks and AI teams don’t run, and scheduled automations are skipped until you turn it off. Everything already on this computer stays here to read.'
      : `${inWords(held.map((e) => e.label))} ${held.length === 1 ? 'is' : 'are'} connected but not on your list of allowed AIs.`)}</span><button class="btn small" type="button" data-action="sending-settings">Change</button></div>`;
  }

  /** The status bar's first item, in local-only mode. */
  const statusItem = () => (D()?.local_only && !S.data.demo ? `<button class="wb-si" type="button" data-action="sending-settings" title="Nothing is sent to an AI or your Cloud Runner">${ICON.shield}<span>Local only</span></button>` : '');
  /** Its tooltip otherwise: the AI that answers, and the company that gets it. */
  const engineTitle = (d) => (d.engine_choice !== 'auto' && d.engine ? `${d.engine.label} answers. It goes to ${company(d.engine.id)}` : 'Which AI answers');

  // ── Settings ──
  function settingsCard(d, dis) {
    const s = d.disclosure;
    if (!s) return '';
    const sw = (key, title, help) => `<label class="switch"><span><span class="switch-label">${esc(title)}</span><span class="faint small">${help}</span></span><input type="checkbox" id="send-${key}" data-action-change="sending-switch" data-key="${key}" ${s[key] ? 'checked' : ''} ${dis}></label>`;
    const own = [...s.projects].sort((a, b) => a.folder.localeCompare(b.folder));
    return `<section class="card span-2" id="set-sending" tabindex="-1"><div class="card-head">${ICON.shield}<h3>What leaves this computer</h3></div>
      <p class="muted small">AIs run at the companies that make them. Choose which may get your work. RunFex checks this right before anything is sent, whatever started it.</p>
      ${sw('local_only', 'Local-only mode', 'Nothing goes to an AI or to your Cloud Runner: no chats, tasks, AI teams, resumed sessions, cloud backups or usage stats. AI work under way stops at once. Scheduled automations are skipped, and the daily summary is built by fixed rules.')}
      <details class="send-more"><summary>What still connects in local-only mode</summary><ul class="small">
        <li>The check for a new RunFex version, on GitHub. It has its own switch under Desktop app.</li>
        <li>Usage and cost figures from the accounts you connected with a key (Anthropic, OpenAI). Your key and a date range are sent, none of your work.</li>
        <li>Each AI app’s own checks that it’s installed and signed in, and any install or sign-in you start.</li>
        <li>AI apps you use yourself outside RunFex. This switch doesn’t reach them.</li></ul></details>
      <div class="send-list"><b class="small">Allowed AIs</b>
        <div class="send-ais" role="group" aria-label="Allowed AIs">${checks(s.companies, s.allowed, () => true, 'data-action-change="sending-allowed"', dis)}</div>
        <p class="faint small">An AI that isn’t ticked gets nothing, even if it’s connected. A step it’s already working on finishes.</p></div>
      ${sw('confirm_many', 'Ask before sending to several AIs', 'Ask all and AI teams name the companies and wait for your OK when you start one. An AI in the chat can’t start one for you. Scheduled runs don’t ask.')}
      ${sw('same_company', 'Stay with the same company', 'When an AI can’t finish, or Automatic would switch AIs in a chat, a retry or a follow-up, the work won’t go to another company by itself. You can still choose one.')}
      <div class="send-list"><b class="small">For one project</b>
        ${own.length ? `<div class="rows">${own.map((p) => `<div class="row"><div class="row-main"><span class="stand-folder">${esc(p.folder)}</span><div class="row-sub">${esc(p.engines.length ? `Only ${inWords(p.engines.map(label))}` : 'No AI')}</div></div>
          <div class="row-end"><button type="button" class="btn small" data-action="project-ais" data-folder="${esc(p.folder)}" aria-label="Change the AIs for ${esc(p.folder)}" ${dis}>Edit</button></div></div>`).join('')}</div>` : ''}
        <p class="faint small">Limit the AIs for a project on its card in <a href="#projects">Projects</a>. The nearest folder with its own list counts, and it can only narrow the list above.</p></div>
    </section>`;
  }

  /** One checkbox an AI, with its company. */
  function checks(list, on, may, attr, dis) {
    return Object.entries(list).map(([id, c]) => `<label class="send-ai ${may(id) ? '' : 'off'}"><input type="checkbox" name="ai" value="${esc(id)}" ${attr} ${on.includes(id) && may(id) ? 'checked' : ''} ${may(id) ? dis : 'disabled'}>
      <span class="min0">${esc(c.label)}<span class="faint small block">${esc(may(id) ? `${c.company}${c.owner ? `, ${c.owner}` : ''}${c.also ? `, and ${c.also}` : ''}` : 'Not allowed in Settings')}</span></span></label>`).join('');
  }

  // ── A project ──
  function projectNote(p) {
    const e = p.engines;
    if (!e) return '';
    return `<div class="stand-note"><div class="faint small">${e.own ? 'AIs allowed here' : `AIs allowed here, from <code>${esc(e.folder)}</code>`}</div><p class="small">${esc(e.engines.length ? names(e.engines) : 'None: no AI may work in this project')}</p></div>`;
  }
  const projectButtons = (p) => (S.data.demo || !p.folder || !(p.can_work || p.engines?.own) ? ''
    : `<button class="btn small" data-action="project-ais" data-folder="${esc(p.engines?.own ? p.engines.folder : p.folder)}">${ICON.shield}Allowed AIs</button>`);

  function openProject(folder) {
    const s = D();
    const own = s.projects.find((p) => p.folder === folder);
    const from = own ?? S.projects?.projects?.find((p) => p.folder === folder)?.engines;
    h.openPanel('AIs allowed in this project', `
      <form class="form" data-form="project-ais" data-folder="${esc(folder)}">
        <p class="stand-folder">${esc(folder)}</p>
        <p class="muted small">Tasks, AI teams and automations in this folder, or in a folder inside it, go only to the AIs you tick. If a folder inside it has its own list, that one counts there. The other AIs don’t see this project’s tasks in your dashboard data either.</p>
        <div class="send-ais" role="group" aria-label="Allowed AIs">${checks(s.companies, from?.engines ?? s.allowed, (id) => s.allowed.includes(id), '', '')}</div>
        <p class="faint small">Tick none to keep every AI out. A task started in a folder around this one follows that folder’s list, and can read the files in here.</p>
        <div class="form-actions"><button class="btn primary" type="submit">Save</button>
          ${own ? `<button class="btn" type="button" data-action="project-ais-remove" data-folder="${esc(folder)}">Remove this list</button>` : ''}</div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
  }

  async function saveProject(folder, engines) {
    await h.api('/api/disclosure/project', { method: 'PUT', body: { folder, engines } });
    h.closeModal();
    S.projectsAt = 0;
    h.toast(engines ? 'Allowed AIs saved for this project' : 'This project follows your general list again');
    await h.load({ force: true });
  }

  // ── Backups ──
  function restoreNote(b) {
    if (!b || typeof b !== 'object') return '';
    const limits = Array.isArray(b.allowed) || b.projects?.length;
    return b.local_only || limits ? `<p>${b.local_only === true ? 'It turns local-only mode on. ' : ''}${limits ? 'Its limits on which AIs may be used are added to yours. ' : ''}A backup can’t allow anything you don’t allow now.</p>` : '';
  }

  const changes = {
    async 'sending-switch'(el) {
      const key = el.dataset.key;
      if (key === 'local_only' && el.checked) {
        const busy = S.data.tasks.filter((t) => t.runner && ['running', 'queued'].includes(t.status)).length + (S.chat.streaming ? 1 : 0);
        const go = !busy || await ask('Turn on local-only mode?', `<p>${esc(count(busy, 'request'))} to an AI ${busy === 1 ? 'is' : 'are'} running or waiting, and ${busy === 1 ? 'stops' : 'stop'} now. What was already sent can’t be called back. You can run ${busy === 1 ? 'it' : 'them'} again later.</p>`, [['ok', 'Turn it on', 'primary'], ['', 'Cancel', 'ghost']]) === 'ok';
        if (!go) return void (el.checked = false);
      }
      await save({ [key]: el.checked });
      h.toast(key !== 'local_only' ? 'Setting saved' : el.checked ? 'Local-only mode is on. Nothing goes to an AI' : 'Local-only mode is off');
      await h.load({ force: true });
    },
    async 'sending-allowed'(el) {
      await save({ allowed: [...document.querySelectorAll('#set-sending [name="ai"]:checked')].map((x) => x.value) });
      h.toast(`${label(el.value)} ${el.checked ? 'is allowed' : 'gets nothing from now on'}`);
      await h.load({ force: true });
    },
  };

  return {
    ask, before, onOpen, company, askAllNote, teamNote, automationNote, filesNote, redrawFiles, routeCompany, blocked, statusItem, engineTitle,
    settingsCard, projectNote, projectButtons, restoreNote,
    /** A switch or checkbox of the card. false: not one of these. */
    change(el) {
      const run = changes[el.dataset.actionChange];
      run?.(el).catch((err) => {
        el.checked = !el.checked;
        h.toast(err.message, true);
      });
      return Boolean(run);
    },
    actions: {
      'sending-settings': goSettings,
      'project-ais': (el) => openProject(el.dataset.folder),
      'project-ais-remove': (el) => saveProject(el.dataset.folder, null),
    },
    forms: {
      'project-ais': (fd, form) => saveProject(form.dataset.folder, [...form.querySelectorAll('[name="ai"]:checked')].map((x) => x.value)),
    },
  };
}

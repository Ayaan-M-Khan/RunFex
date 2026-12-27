/**
 * The Projects page: folders your AI apps worked in, and resuming their sessions (server/projects.js). A project’s own
 * settings are in features/projects.js.
 */
import { $, toast } from '../core/dom.js';
import { esc, fmtNum, plural, rel } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { logo } from '../core/logos.js';
import { writeStore } from '../core/store.js';
import { emptyBlock, pill } from './parts.js';
import { ratedMark, rateRow } from './ratings.js';
import { taskStatus } from './tasks.js';

const isGoneProject = (p) => Boolean(p.folder) && !p.exists;

/** Your ratings of a project's RunFex tasks, for its card: "2 rated Good · 1 to rate". */
function projectRatingsText(r) {
  if (!r) return null;
  return [r.good ? `${r.good} rated Good` : null, r.poor ? `${r.poor} rated Not good` : null, r.to_rate ? `${r.to_rate} to rate` : null].filter(Boolean).join(' · ') || null;
}

export function createProjectsPage({
  S, api, renderPage, closeModal, budgets, projectSettings, sending, shell, standing, updateRecent,
}) {
  function projectListHtml() {
    const all = S.projects?.projects ?? [];
    if (!all.length) return `<section class="card">${emptyBlock('No projects yet', 'When Claude Code, Codex, Gemini CLI or GitHub Copilot work in a folder on this computer, it shows up here with its sessions.')}</section>`;
    const q = (S.projectQuery ?? '').trim().toLowerCase();
    const has = (v) => v != null && String(v).toLowerCase().includes(q);
    const list = !q ? all : all.map((p) => {
      const hit = has(p.name) || has(p.folder);
      const items = hit ? p.items : p.items.filter((i) => has(i.name) || has(i.app.name) || has(i.model));
      return hit || items.length ? { ...p, items, more: hit ? p.more : 0 } : null;
    }).filter(Boolean);
    if (!list.length) return `<section class="card">${emptyBlock('No matches', `No project or session matches “${S.projectQuery.trim()}”.`)}</section>`;
    // Folders that are gone (deleted clones, test folders) wait in their own section at the bottom, closed at first.
    const gone = list.filter(isGoneProject);
    const count = q ? `<p class="faint small search-count">${list.length} of ${plural(all.length, 'project')}</p>` : '';
    const here = list.filter((p) => !isGoneProject(p));
    const group = (ps) => (ps.length ? `<section class="card proj-list">${ps.map((p) => projectCard(p, Boolean(q))).join('')}</section>` : '');
    const shown = count + group(here);
    if (!gone.length) return shown;
    const open = Boolean(q) || S.projectsGoneOpen;
    return `${shown}<div class="proj-gone${open ? ' open' : ''}">
      <button class="proj-gone-head" data-action="projects-gone-toggle" aria-expanded="${open}">${ICON.chevron}<span>${plural(gone.length, 'project')} whose folder no longer exists</span></button>
      ${open ? group(gone) : ''}</div>`;
  }

  /** Reads the projects, once at a time. The demo has its own. */
  function loadProjects() {
    const demo = Boolean(S.data?.demo);
    if (S.projectsLoading?.demo === demo) return S.projectsLoading.read;
    const read = api(demo ? '/api/demo/projects' : '/api/projects').then((r) => {
      if (demo !== Boolean(S.data?.demo) || !S.user) return;
      S.projects = { ...r, demo };
      S.projectsAt = Date.now();
    }).finally(() => {
      if (S.projectsLoading?.read === read) S.projectsLoading = null;
    });
    S.projectsLoading = { demo, read };
    return read;
  }

  function sawProject(key) {
    const p = S.projects?.projects.find((x) => x.key === key);
    if (!p?.folder || S.projects.demo) return;
    shell.recent.seen({ kind: 'project', id: p.key, name: p.name });
    updateRecent();
  }

  /** Opens Projects at one of them, open. */
  function openProject(key) {
    S.projectWanted = key;
    S.projectQuery = '';
    if (!S.projects?.projects.some((p) => p.key === key)) S.projectsAt = 0; // it may be newer than the list here
    closeModal();
    if (S.page === 'projects') renderPage();
    else location.hash = '#projects';
  }
  /** `sure`: the list was read just now, so a project that isn't in it is gone. */
  function showWantedProject({ sure = false } = {}) {
    const key = S.projectWanted;
    if (key == null || !S.projects || S.projects.demo !== Boolean(S.data?.demo) || !$('#project-list')) return;
    const p = S.projects.projects.find((x) => x.key === key);
    if (!p && !sure) return;
    S.projectWanted = null;
    if (!p) {
      shell.recent.forget('project', key);
      updateRecent();
      return toast('That project isn’t listed any more.', true);
    }
    S.projectOpen ??= new Set(firstProjectKey() ? [firstProjectKey()] : []);
    S.projectOpen.add(key);
    writeStore('acc-proj-open', JSON.stringify([...S.projectOpen].slice(-50)));
    if (isGoneProject(p)) S.projectsGoneOpen = true;
    $('#project-list').innerHTML = projectListHtml();
    sawProject(key);
    // After the page has been scrolled to its top.
    setTimeout(() => {
      const head = document.querySelector(`.proj-head[data-key="${CSS.escape(key)}"]`);
      head?.scrollIntoView({ block: 'start' });
      head?.focus({ preventScroll: true });
    });
  }

  /** The project open at first: the most recently active one whose folder still exists. */
  const firstProjectKey = () => (S.projects?.projects ?? []).find((p) => !isGoneProject(p))?.key ?? null;

  function projectCard(p, searching) {
    const first = firstProjectKey();
    const open = searching || (S.projectOpen ? S.projectOpen.has(p.key) : p.key === first);
    const apps = p.apps.map((a) => `<span class="proj-app" title="${esc(a.name)}: ${esc(plural(a.sessions, a.id === 'team' || a.id === 'claude-api' ? 'task' : 'session'))}">${logo({ adapter: a.id, vendor: a.vendor, name: a.name }, 'xs')}<span class="num">${a.sessions}</span></span>`).join('');
    const facts = [plural(p.sessions, 'session'), p.tasks ? plural(p.tasks, 'RunFex task') : null, p.tokens != null ? `${fmtNum(p.tokens)} tokens` : null, p.last_at ? `active ${rel(p.last_at)}` : null, projectRatingsText(p.ratings)].filter(Boolean).join(' · ');
    const tags = `${p.running ? ' <span class="tag accent">Active now</span>' : ''}${p.folder && !p.exists ? ' <span class="tag">Folder gone</span>' : ''}`;
    return `<div class="proj${open ? ' open' : ''}">
      <button class="proj-head" data-action="project-toggle" data-key="${esc(p.key)}" aria-expanded="${open}">
        <span class="proj-ico">${ICON.folder}</span>
        <span class="proj-main"><span class="proj-name">${esc(p.name)}${tags}</span>
          <span class="proj-path">${p.folder ? esc(p.folder) : 'These sessions didn’t record a folder.'}</span>
          <span class="proj-facts">${esc(facts)}</span></span>
        <span class="proj-apps">${apps}</span>
        <span class="proj-chev">${ICON.chevron}</span>
      </button>
      ${open ? `<div class="proj-body">
        ${sending.projectNote(p)}
        ${projectSettings.projectNote(p)}
        ${budgets.projectNote(p)}
        ${standing.projectNote(p)}
        <div class="rows">${p.items.map(projectItem).join('')}</div>
        ${p.more ? `<p class="faint small">${plural(p.more, 'older session')} not shown.</p>` : ''}
        <div class="form-actions">${standing.projectButtons(p)}${projectSettings.projectButtons(p)}${budgets.projectButtons(p)}${sending.projectButtons(p)}${p.folder && p.exists && S.data.desktop_app && !S.data.demo ? `<button class="btn small" data-action="project-open-folder" data-folder="${esc(p.folder)}">${ICON.folder}Open folder</button>` : ''}</div>
      </div>` : ''}
    </div>`;
  }

  function projectItem(i) {
    const st = taskStatus(i);
    const sub = [i.app.name, i.last_at ? rel(i.last_at) : null, i.tokens != null ? `${fmtNum(i.tokens)} tokens` : null, i.model].filter(Boolean).join(' · ');
    return `<div class="row proj-item">
      ${logo({ adapter: i.app.id, vendor: i.app.vendor, name: i.app.name }, 'xs')}
      <div class="row-main"><button class="link proj-item-title" data-action="open-task" data-id="${i.task_id}">${esc(i.name)}</button>${ratedMark(i.rated)}
        <div class="row-sub">${esc(sub)}${i.resume_why ? ` · <span class="faint" title="${esc(i.resume_why)}">can’t be resumed</span>` : ''}</div>
        ${i.rate && !S.data.demo && (!i.rated || S.ratedHere?.has(String(i.task_id))) ? rateRow(i.task_id, i.rate.part, i.rate.engine, i.rate.engine_label, i.rate.current) : ''}</div>
      <div class="row-end">${pill(st.pill, st.label)}${!i.resume ? '' : S.data.demo ? `<button class="btn small" disabled title="Demo data is read-only. With your own sessions this runs ${esc(i.resume.command)} in the project’s folder.">${ICON.play}Resume</button>`
        : `<button class="btn small" data-action="resume-session" data-id="${i.task_id}" title="Runs ${esc(i.resume.command)} in the project’s folder">${ICON.play}Resume</button>`}</div>
    </div>`;
  }

  const views = {
    projects() {
      const d = S.data;
      const head = `<div class="page-head"><div><h2>Projects</h2><p>Folders your AI apps and RunFex tasks worked in recently. Resume a session to pick it up where it left off.</p></div></div>`;
      // Loaded for the current mode: the demo has sample projects, so it never shows your real folders.
      if (!S.projects || S.projects.demo !== Boolean(d.demo)) return `${head}<section class="card"><div class="empty">Loading…</div></section>`;
      return `${head}<div class="task-tools"><input class="input task-search" id="project-search" type="search" placeholder="Search projects and sessions" value="${esc(S.projectQuery ?? '')}" aria-label="Search projects and sessions" autocomplete="off"></div>
        <div id="project-list">${projectListHtml()}</div>`;
    },
  };

  const after = {
    projects() {
      showWantedProject();
      if (S.projects?.demo === Boolean(S.data?.demo) && Date.now() - S.projectsAt < 30_000) return;
      loadProjects().then(() => {
        if (S.page !== 'projects') return;
        renderPage({ soft: true });
        showWantedProject({ sure: true });
      }).catch((err) => toast(err.message, true));
    },
  };

  const actions = {
    'projects-gone-toggle'() {
      S.projectsGoneOpen = !S.projectsGoneOpen;
      $('#project-list').innerHTML = projectListHtml();
    },
    'project-toggle'(el) {
      const key = el.dataset.key;
      S.projectOpen ??= new Set(firstProjectKey() ? [firstProjectKey()] : []);
      if (S.projectOpen.has(key)) S.projectOpen.delete(key);
      else {
        S.projectOpen.add(key);
        sawProject(key);
      }
      writeStore('acc-proj-open', JSON.stringify([...S.projectOpen].slice(-50)));
      $('#project-list').innerHTML = projectListHtml();
    },
    async 'resume-session'(el) {
      el.disabled = true;
      try {
        const r = await api(`/api/sessions/${el.dataset.id}/resume`, { method: 'POST' });
        toast(r.opened ? `${r.app} opened in a new window, continuing that session` : `Run this in ${r.folder}: ${r.command}`);
      } finally {
        if (el.isConnected) el.disabled = false;
      }
    },
  };

  return { loadProjects, openProject, projectListHtml, views, after, actions };
}

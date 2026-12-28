/** Starting work in the background: a task for one AI, or an AI team, and the folder it works in. */
import { $, toast } from '../core/dom.js';
import { esc } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineById } from '../core/logos.js';

/** What you asked a task to do, without the "Folder: …" line an AI team adds to it (the folder is its own field). */
export const askedOf = (t) => String(t.description ?? '').replace(/\n\nFolder: [^\n]*$/, '');

export function createNewTask({
  S, api, load, openPanel, closeModal, openTask, reviews, routing, sending, setTaskFilter, taskOf, teams,
}) {
  /** Who does each part of an AI team task, as a row of steps. */
  function lineupStrip(l) {
    if (!l) return `<p class="fine">${esc(S.data?.team?.why ?? 'Connect an AI to use the team.')}</p>`;
    const paid = [...new Set(teams.parts(l).filter(([, , who]) => who.per_use).map(([, , who]) => who.label))];
    return `<div class="lineup">${teams.parts(l).map(([, label, who], i) => `${i ? '<span class="lineup-arrow" aria-hidden="true">→</span>' : ''}<span class="lineup-step">${engineById(who.id, who.label)}<span><b>${label}</b> ${esc(who.label)}</span></span>`).join('')}</div>${paid.length ? `<p class="faint small">Billed per use: ${esc(paid.join(', '))}. You’re asked before it starts.</p>` : ''}`;
  }

  /** The same, with which companies get the work. */
  const teamStrip = (l) => lineupStrip(l) + sending.teamNote(l);

  /** The folders you used last, under a folder box: one click fills it in. */
  function recentChips(target) {
    const list = (S.data?.recent_folders ?? []).slice(0, 5);
    if (!list.length) return '';
    const base = (f) => f.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || f;
    return `<div class="recent-folders" role="group" aria-label="Recent folders"><span class="faint small">Recent</span>${list.map((f) => `<button type="button" class="chip" data-action="use-folder" data-target="${target}" data-folder="${esc(f)}" title="${esc(f)}">${ICON.folder}<span class="ellipsis">${esc(base(f))}</span></button>`).join('')}</div>`;
  }

  function openTeamTask(preset = {}) {
    const lineup = S.data.team?.lineup;
    openPanel('New AI team task', `
      <form class="form" data-form="team-task">
        <p class="muted small">Your connected AIs split the work: one plans, one builds, another reviews, and if the review finds problems one debugs and the builder fixes them. It runs in the background with live progress on the Tasks page, and the result is saved on the task.</p>
        <div class="field"><label for="tt-goal">What should the team make?</label><textarea class="input" id="tt-goal" name="goal" rows="5" maxlength="4000" required placeholder="A one-page landing page for a dog-walking business: headline, three services with prices, and a contact section.">${esc(preset.goal ?? '')}</textarea></div>
        <div class="field"><label for="tt-folder">Folder to work in (optional)</label>
          <div class="folder-row"><input class="input" id="tt-folder" name="folder" autocomplete="off" placeholder="Leave empty for a text result, or paste a folder path" value="${esc(preset.folder ?? '')}"><button class="btn" type="button" data-action="pick-folder">${ICON.folder}Choose…</button></div>
          ${recentChips('tt-folder')}
          <span class="help">With a folder, the builder can create and change files in it, and so can the test engineer and documentation writer if you use them. The planner, reviewer and debugger can only read them. None of them run shell commands, except Codex inside its own sandbox. Use a folder you have a copy of, such as a git project.</span></div>
        ${reviews.modeField('tt-way', 'tt-folder', preset.isolation)}
        <div class="field" id="tt-check-field"${preset.folder ? '' : ' hidden'}><label for="tt-check">Check command (optional)</label>
          <input class="input mono" id="tt-check" name="check" autocomplete="off" spellcheck="false" maxlength="300" placeholder="e.g. npm test">
          <span class="help">RunFex runs it after the build and after the fixes, and the team fixes what fails. It runs your project’s code, including what the AI wrote, so use it only for a folder you trust. One program and its arguments, without <code>&amp;&amp;</code> or <code>|</code>. If the AI changes what it runs, such as <code>package.json</code>, you’re asked first. Remembered for this folder.</span></div>
        <div><div class="lineup-label">Who does what</div><div id="tt-lineup">${teamStrip(lineup)}</div>${teams.formNote()}</div>
        <div class="form-actions"><button class="btn primary" type="submit">${ICON.play}Start team task</button><a class="btn ghost" href="#settings" data-action="close">Change roles</a></div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
    (preset.goal ? $('#tt-folder') : $('#tt-goal'))?.focus();
    reviews.mountMode();
    if (preset.folder) refreshLineup();
  }

  let lineupTimer = 0;
  /** With a folder, only apps on this computer can take part, so the lineup can change; and the check field shows. */
  function refreshLineup() {
    clearTimeout(lineupTimer);
    lineupTimer = setTimeout(async () => {
      const box = $('#tt-lineup');
      if (!box) return;
      const folder = $('#tt-folder')?.value.trim();
      const field = $('#tt-check-field');
      const input = $('#tt-check');
      if (field) field.hidden = !folder;
      // Fill in the check remembered for this folder, unless you've typed one yourself.
      if (input && folder && !input.dataset.typed && !S.demo) {
        api(`/api/check?folder=${encodeURIComponent(folder)}`)
          .then((r) => {
            if (input.dataset.typed || $('#tt-folder')?.value.trim() !== folder) return;
            input.value = r.command ?? '';
            input.dataset.loaded = folder;
          })
          .catch(() => {});
      }
      try {
        const way = reviews.modeOf('tt-way').isolation;
        const r = await api(`/api/team${folder ? `?folder=1&dir=${encodeURIComponent(folder)}${way === undefined ? '' : `&isolation=${way ?? ''}`}` : ''}`);
        box.innerHTML = r.lineup ? teamStrip(r.lineup) : `<p class="fine err-text">${esc(r.why ?? 'Working in a folder needs an AI app on this computer: Claude Code, Codex, Gemini CLI, GitHub Copilot or Cursor.')}</p>`;
      } catch {
        /* keep the last lineup */
      }
    }, 250);
  }

  async function startedTeam(r) {
    const l = r.lineup ?? {};
    const name = (id) => S.data.engines.find((e) => e.id === id)?.label ?? id;
    toast(r.mode === 'compare'
      ? `Asking ${l.answering?.length ?? 0} AIs: ${(l.answering ?? []).map(name).join(', ')}`
      : `Team started: ${name(l.planner)} plans, ${name(l.builder)} builds, ${name(l.reviewer)} reviews`);
    setTaskFilter('all');
    await load({ force: true });
    openTask(r.id);
  }

  function openNewTask(preset = {}) {
    const e = S.data.engine;
    openPanel('New assistant task', `
      <form class="form" data-form="claude-task">
        <p class="muted small">It’s worked on in the background and reports its progress, so you can see how far along it is and when it should finish. The result is saved on the task. The AI can read your dashboard data.</p>
        <div class="field"><label for="ct-name">Name</label><input class="input" id="ct-name" name="name" maxlength="80" required value="${esc(preset.name ?? '')}" placeholder="Monthly usage report"></div>
        <div class="field"><label for="ct-ins">What should it do?</label><textarea class="input" id="ct-ins" name="instructions" rows="6" maxlength="2000" required placeholder="Summarize this month’s usage by tool, flag anything close to a budget or limit, and suggest where to cut back.">${esc(preset.instructions ?? '')}</textarea>
          <span class="help">Be specific about what you want back. ${S.data.engine_choice === 'auto' ? 'On Automatic it goes to the best AI for it: building to Claude Code, debugging to Codex or Gemini, git to GitHub Copilot.' : `Runs with ${esc(e.via)}.`}</span></div>
        <div class="field"><label for="ct-folder">Folder to work in (optional)</label>
          <div class="folder-row"><input class="input" id="ct-folder" name="folder" autocomplete="off" placeholder="Leave empty for a text result" value="${esc(preset.folder ?? '')}"><button class="btn" type="button" data-action="pick-folder" data-target="ct-folder">${ICON.folder}Choose…</button></div>
          ${recentChips('ct-folder')}
          <span class="help">With a folder, the AI can change files in it. For git work (commit, push, pull, branches), give the repository’s folder: it then runs through GitHub Copilot or Claude Code and may only run git commands there. Force-pushes and hard resets are always blocked.</span></div>
        ${reviews.modeField('ct-way', 'ct-folder', preset.isolation)}
        ${routing.picker(S.data)}
        <div class="form-actions"><button class="btn primary" type="submit">Start task</button></div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
    $('#ct-name')?.focus();
    reviews.mountMode();
    routing.taskChanged();
  }

  const forms = {
    async 'team-task'(fd) {
      const folder = fd.folder?.trim() || null;
      // With a folder, the check command goes too (an empty one forgets the folder's saved command). Until the field
      // has been filled in for this folder or typed in, it's left out, and the server uses the folder's saved one.
      const box = $('#tt-check');
      const known = box && (box.dataset.typed || box.dataset.loaded === folder);
      const r = await api('/api/team-tasks', { method: 'POST', body: { goal: fd.goal, folder, ...reviews.modeOf('tt-way'), ...(folder && known ? { check: (fd.check ?? '').trim() } : {}) } });
      closeModal();
      await startedTeam(r);
    },

    async 'claude-task'(fd) {
      const r = await api('/api/claude-tasks', { method: 'POST', body: { name: fd.name, instructions: fd.instructions, folder: fd.folder?.trim() || null, engine: fd.engine || null, ...reviews.modeOf('ct-way') } });
      closeModal();
      toast(r.status === 'queued' ? 'Task queued. It starts when a running assistant task finishes.' : 'Task started');
      setTaskFilter('all');
      await load({ force: true });
    },
  };

  const actions = {
    'task-edit-again'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      if (t.team) openTeamTask({ goal: askedOf(t), folder: t.folder ?? '', isolation: t.isolation });
      else openNewTask({ name: t.name, instructions: askedOf(t), folder: t.folder ?? '', isolation: t.isolation });
    },

    'new-claude-task': () => openNewTask(),
    'new-team-task': () => openTeamTask(),

    'team-folder'() {
      const goal = $('.command-input')?.value.trim() ?? '';
      openTeamTask({ goal });
    },
    async 'pick-folder'(el) {
      el.disabled = true;
      try {
        const r = await api('/api/pick-folder', { method: 'POST' });
        const input = document.getElementById(el.dataset.target || 'tt-folder');
        if (r.path && input) {
          input.value = r.path;
          input.dispatchEvent(new Event('input', { bubbles: true })); // the form catches up as if you had typed it
        }
      } catch (err) {
        toast(err.message, true);
        document.getElementById(el.dataset.target || 'tt-folder')?.focus();
      } finally {
        el.disabled = false;
      }
    },

    /** A recent folder under a folder box: fills it in. */
    'use-folder'(el) {
      const input = document.getElementById(el.dataset.target);
      if (!input) return;
      input.value = el.dataset.folder;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    },
  };

  return { lineupStrip, openNewTask, openTeamTask, recentChips, refreshLineup, startedTeam, teamStrip, forms, actions };
}

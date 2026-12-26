/**
 * Standing instructions (server/standing.js): the general text in Settings, each project's on its card in Projects, and
 * what a task ran with in its panel and saved report. Also "New task here" on a project's card.
 * app.js passes in its helpers (`h`) and adds the actions and forms below to its own.
 */
export function createInstructions(h) {
  const { S, esc, ICON } = h;
  const MAX = 2000;
  let draft = null; // { by, text }: what you've typed in Settings and not saved, so a redraw of the page doesn't lose it

  const count = (n) => `${n.toLocaleString('en-US')} of ${MAX.toLocaleString('en-US')} characters`;
  const area = (id, text, placeholder, { rows, disabled = '' }) => `<textarea class="input" id="${id}" name="text" rows="${rows}" maxlength="${MAX}" data-standing-count="${id}-count" placeholder="${esc(placeholder)}" aria-describedby="${id}-count" ${disabled}>${esc(text)}</textarea>
    <span class="help" id="${id}-count">${count(text.length)}</span>`;

  document.addEventListener('input', (e) => {
    const box = e.target;
    if (!box.dataset?.standingCount) return;
    const out = document.getElementById(box.dataset.standingCount);
    if (out) out.textContent = count(box.value.length);
    if (box.id === 'stand-general') draft = { by: S.user, text: box.value };
  });

  /** After a save: the new texts in the page's data, and Projects read again. */
  async function saved(message) {
    S.projectsAt = 0;
    h.toast(message);
    await h.load({ force: true });
  }

  function settingsCard(d, dis) {
    const st = d.standing ?? { general: null, projects: [] };
    const text = d.demo ? st.general ?? '' : (draft?.by === S.user ? draft.text : null) ?? st.general ?? '';
    const own = [...st.projects].sort((a, b) => a.folder.localeCompare(b.folder));
    return `<section class="card span-2" id="set-standing" tabindex="-1"><div class="card-head">${ICON.pencil}<h3>Standing instructions</h3></div>
      <p class="muted small">Rules you write once. Every AI gets them in the chat, tasks, AI teams and Ask all, from the next message or run on. They’re preferences: they can’t change what a run is allowed to touch. The daily summary doesn’t get them.</p>
      <form class="form" data-form="standing">
        <div class="field"><label for="stand-general">For everything</label>
          ${area('stand-general', text, 'Answer in British English. Keep explanations short.', { rows: 4, disabled: dis })}</div>
        <div class="form-actions"><button class="btn" type="submit" ${dis}>Save instructions</button></div>
        <div class="error-text" data-error></div>
      </form>
      <div class="stand-projects"><b class="small">For one project</b>
        ${own.length ? `<div class="rows">${own.map((p) => `<div class="row"><div class="row-main"><span class="stand-folder">${esc(p.folder)}</span><div class="row-sub stand-line">${esc(p.text)}</div></div>
          <div class="row-end"><button type="button" class="btn small" data-action="standing-edit" data-folder="${esc(p.folder)}" aria-label="Edit the instructions for ${esc(p.folder)}" ${dis}>Edit</button></div></div>`).join('')}</div>` : ''}
        <p class="faint small">Add a project’s own on its card in <a href="#projects">Projects</a>. Tasks in that folder, or in a folder inside it, get them as well as the ones above.</p></div>
    </section>`;
  }

  /** The instructions that apply in a project, for its open card. */
  function projectNote(p) {
    const s = p.standing;
    if (!s) return '';
    return `<div class="stand-note"><div class="faint small">${s.own ? 'Standing instructions' : `Standing instructions from <code>${esc(s.folder)}</code>`}</div><p class="pre small">${esc(s.text)}</p></div>`;
  }

  /** Its buttons: a task in this folder, and its instructions (which can still be removed once the folder is gone). */
  function projectButtons(p) {
    if (S.data.demo || !p.folder) return '';
    const own = p.standing?.own;
    return `${p.can_work && S.data.engine ? `<button class="btn small" data-action="new-task-here" data-folder="${esc(p.folder)}">${ICON.spark}New task here</button>` : ''}
      ${p.can_work || own ? `<button class="btn small" data-action="standing-edit" data-folder="${esc(own ? p.standing.folder : p.folder)}">${ICON.pencil}${own ? 'Edit instructions' : 'Add instructions'}</button>` : ''}`.trim();
  }

  function openEditor(folder) {
    const same = (x) => x.folder === folder;
    const text = S.data.standing?.projects.find(same)?.text ?? '';
    h.openPanel(text ? 'Edit project instructions' : 'Add project instructions', `
      <form class="form" data-form="standing-project" data-folder="${esc(folder)}">
        <p class="muted small">Every AI that works in this folder, or in a folder inside it, gets these along with your general ones. If a folder inside it has its own, tasks there get those instead.</p>
        <p class="stand-folder">${esc(folder)}</p>
        <div class="field"><label for="stand-project">Instructions</label>
          ${area('stand-project', text, 'This project uses TypeScript and pnpm. Never edit generated/.', { rows: 7 })}</div>
        <div class="form-actions"><button class="btn primary" type="submit">Save</button>
          ${text ? `<button class="btn danger" type="button" data-action="standing-remove" data-folder="${esc(folder)}">Remove</button>` : ''}</div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
    document.getElementById('stand-project')?.focus();
  }

  const saveProject = async (folder, text) => {
    await h.api('/api/standing/project', { method: 'PUT', body: { folder, text } });
    h.closeModal();
    await saved(text.trim() ? 'Project instructions saved' : 'Project instructions removed');
  };

  // ── On a task ──
  const USED = { general: 'General', project: 'This project’s', both: 'General and this project’s' };
  const parts = (s) => [s.general && ['For everything', s.general], s.project && [`For ${s.project.folder}`, s.project.text]].filter(Boolean);

  /** What a task ran with, closed at first. tl-out keeps it open when the panel refreshes. */
  function taskSection(used, s) {
    if (!s) return '';
    return `<div class="section"><h4>Standing instructions</h4>
      <p class="muted small">${USED[used] ?? USED.general} instructions applied, as they were when it ran.</p>
      <div class="tl-out" id="stand-used"><details><summary>Show what applied</summary>
        ${parts(s).map(([title, text]) => `<div class="stand-note"><div class="faint small">${esc(title)}</div><p class="pre small">${esc(text)}</p></div>`).join('')}</details></div></div>`;
  }

  /** The same for a task's saved report, as Markdown lines. */
  const reportLines = (s) => (s ? ['', '## Standing instructions', '', 'As they were when it ran.', ...parts(s).flatMap(([title, text]) => ['', `**${title}:**`, '', text])] : []);

  /** Before a restore: the texts the file would put in place, since every AI follows them from then on. */
  function restoreNote(st) {
    const texts = [typeof st?.general === 'string' && st.general.trim() && ['For everything', st.general],
      ...(Array.isArray(st?.projects) ? st.projects : []).map((p) => typeof p?.text === 'string' && p.text.trim() && [`For ${p.folder}`, p.text])].filter(Boolean);
    return !texts.length ? '' : `<p>Its standing instructions replace yours, and every AI follows them from then on. Read them first if you didn’t make this file.</p>
      <div class="restore-texts" tabindex="0" role="region" aria-label="Standing instructions in the backup">${texts.map(([title, text]) => `<div class="stand-note"><div class="faint small">${esc(title)}</div><p class="pre small">${esc(text)}</p></div>`).join('')}</div>`;
  }

  return {
    restoreNote, settingsCard, projectNote, projectButtons, taskSection, reportLines,
    /** For the message after a restore: a file you didn't write yourself could bring rules every AI would follow. */
    restoredNote: (r) => (r.instructions ? '. Look over its standing instructions in Settings' : ''),
    actions: {
      'standing-edit': (el) => openEditor(el.dataset.folder),
      'standing-remove': (el) => saveProject(el.dataset.folder, ''),
      'new-task-here': (el) => h.openNewTask({ folder: el.dataset.folder }),
    },
    forms: {
      async standing(fd) {
        await h.api('/api/standing', { method: 'PUT', body: { text: fd.text } });
        draft = null;
        await saved(fd.text.trim() ? 'Standing instructions saved' : 'Standing instructions removed');
      },
      'standing-project': (fd, form) => saveProject(form.dataset.folder, fd.text),
    },
  };
}

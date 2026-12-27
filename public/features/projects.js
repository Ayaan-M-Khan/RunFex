/**
 * A project's own settings on Projects (server/profiles.js): the AI and model it prefers, how files may be changed, AI
 * team roles, the check command, an editor and the folders change tracking leaves out. app.js passes in its helpers.
 */
import { WAYS } from './review.js';

export function createProjects(h) {
  const { S, esc, ICON } = h;
  const ROLES = () => S.data.team?.roles ?? {};
  const labelOf = (id) => (id === 'auto' ? 'Automatic' : S.data.engines?.find((e) => e.id === id)?.label ?? id);
  let editors = null; // [{ id, label, installed }], asked for once

  const facts = (p) => {
    const f = p.profile ?? {};
    return [
      f.engine && ['AI', `${labelOf(f.engine)}${f.model ? `, model ${f.model}` : ''}`],
      f.way && ['Changing files', WAYS[f.way]?.[0] ?? f.way],
      f.roles && ['AI team', Object.entries(f.roles).map(([r, id]) => `${ROLES()[r]?.title ?? r}: ${labelOf(id)}`).join(', ')],
      p.check && ['Check command', p.check, true],
      f.skip?.length && ['Not tracked', f.skip.join(', '), true],
    ].filter(Boolean);
  };

  /** What's set for a project, on its open card. */
  function projectNote(p) {
    const list = facts(p);
    if (!list.length) return '';
    const from = p.profile && !p.profile.own ? ` from <code>${esc(p.profile.folder)}</code>` : '';
    return `<div class="stand-note"><div class="faint small">Project settings${from}</div>
      <dl class="proj-facts-list">${list.map(([k, v, code]) => `<div><dt>${k}</dt><dd>${code ? `<code>${esc(v)}</code>` : esc(v)}</dd></div>`).join('')}</dl></div>`;
  }

  function projectButtons(p) {
    if (S.data.demo || !p.folder) return '';
    const own = p.profile?.own;
    return `${p.can_work || own ? `<button class="btn small" data-action="project-settings" data-folder="${esc(p.folder)}">${ICON.gear}Project settings</button>` : ''}
      ${p.can_work && p.profile?.editor ? `<button class="btn small" data-action="project-open-editor" data-folder="${esc(p.folder)}">${ICON.external}Open in editor</button>` : ''}`.trim();
  }

  const select = (id, name, label, options, help = '') => `<div class="field"><label for="${id}">${label}</label><select class="input" id="${id}" name="${name}">${options}</select>${help ? `<span class="help">${help}</span>` : ''}</div>`;
  const opt = (v, text, cur, off = false) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''} ${off && v !== cur ? 'disabled' : ''}>${esc(text)}</option>`;

  async function openEditor(folder) {
    let now;
    try {
      [now, editors] = await Promise.all([h.api(`/api/projects/profile?folder=${encodeURIComponent(folder)}`), editors ?? h.api('/api/editors')]);
    } catch (err) {
      return h.toast(err.message, true);
    }
    const own = now.profile?.own ? now.profile : null;
    const p = own ?? now.profile ?? {}; // a new one starts from what already counts here
    const apps = (S.data.engines ?? []).filter((e) => e.kind === 'cli');
    const ai = (cur, none, extra = '') => `${opt('', none, cur ?? '')}${extra}${apps.map((e) => opt(e.id, e.ready ? e.label : `${e.label} · not ready`, cur)).join('')}`;
    h.openPanel('Project settings', `
      <form class="form" data-form="project-profile" data-folder="${esc(folder)}">
        <p class="muted small">For work in this folder, or in a folder inside it that has no settings of its own. You can still choose something else for any one request.</p>
        <p class="stand-folder">${esc(folder)}</p>
        ${now.profile && !own ? `<p class="faint small">These start from the settings of <code>${esc(now.profile.folder)}</code>, which count here now.</p>` : ''}
        <div class="form-row">
          ${select('pp-engine', 'engine', 'Preferred AI', ai(p.engine, 'Your general choice'))}
          <div class="field"><label for="pp-model">Model (optional)</label><input class="input" id="pp-model" name="model" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(p.model ?? '')}" placeholder="The one in its settings"></div>
        </div>
        <span class="help">If it isn’t ready, allowed here or able to do the work, another AI takes it and RunFex says why. The model is used only with the AI you choose here.
          <button type="button" class="link" data-action="project-ais" data-folder="${esc(folder)}">Choose which AIs are allowed here</button></span>
        ${select('pp-way', 'way', 'How AIs may change files', opt('', 'Not set: apply directly', p.way ?? '') + Object.entries(WAYS).map(([k, [name]]) => opt(k, name, p.way)).join(''), 'Read only doesn’t suit an AI team, so a team works in a separate copy you review instead.')}
        <fieldset class="field"><legend>AI team roles</legend><div class="form-row">${Object.entries(ROLES()).map(([r, x]) => `<div class="field"><label for="pp-${r}">${esc(x.title)}</label><select class="input" id="pp-${r}" name="role-${r}">${ai(p.roles?.[r], 'As in Settings', opt('auto', 'Automatic', p.roles?.[r]))}</select></div>`).join('')}</div></fieldset>
        <div class="field"><label for="pp-check">Check command (optional)</label><input class="input mono" id="pp-check" name="check" maxlength="300" autocomplete="off" spellcheck="false" value="${esc(now.check ?? '')}" placeholder="e.g. npm test">
          <span class="help">An AI team runs it after the build and after fixes. It runs this project’s code, so only set one for a folder you trust. One program and its arguments. It counts for this folder only.</span></div>
        <div class="field"><label for="pp-skip">Folders to leave out of change tracking (optional)</label><textarea class="input mono" id="pp-skip" name="skip" rows="3" spellcheck="false" placeholder="data/cache">${esc((p.skip ?? []).join('\n'))}</textarea>
          <span class="help">One on each line, written from the project’s folder. You won’t see what an AI changes in them, and Put back can’t undo it. RunFex also asks before running the check command, because it can’t tell whether something it uses changed. Folders like <code>node_modules</code> are left out already.</span></div>
        ${select('pp-editor', 'editor', 'Editor', opt('', 'None', p.editor ?? '') + editors.map((e) => opt(e.id, e.installed ? e.label : `${e.label} · not found`, p.editor, !e.installed)).join(''), 'Adds a button that opens this folder in it.')}
        <div class="form-actions"><button class="btn primary" type="submit">Save</button>
          <button class="btn" type="button" data-action="standing-edit" data-folder="${esc(folder)}">Standing instructions…</button>
          ${own ? `<button class="btn danger" type="button" data-action="project-settings-remove" data-folder="${esc(folder)}">Remove these settings</button>` : ''}</div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
    document.getElementById('pp-engine')?.focus();
  }

  async function save(body, message) {
    await h.api('/api/projects/profile', { method: 'PUT', body });
    h.closeModal();
    S.projectsAt = 0;
    h.toast(message);
    await h.load({ force: true });
  }

  return {
    projectNote, projectButtons,
    actions: {
      'project-settings': (el) => openEditor(el.dataset.folder),
      'project-settings-remove': (el) => save({ folder: el.dataset.folder, profile: null }, 'Project settings removed. The check command and instructions stay.'),
      'project-open-folder': (el) => h.api('/api/projects/open-folder', { method: 'POST', body: { folder: el.dataset.folder } }),
      async 'project-open-editor'(el) {
        try {
          const r = await h.api('/api/projects/open-editor', { method: 'POST', body: { folder: el.dataset.folder } });
          h.toast(`Opening in ${r.editor}`);
        } catch (err) {
          h.toast(err.message, true);
        }
      },
    },
    forms: {
      'project-profile': (fd, form) => {
        const roles = Object.fromEntries(Object.entries(fd).filter(([k, v]) => k.startsWith('role-') && v).map(([k, v]) => [k.slice(5), v]));
        return save({ folder: form.dataset.folder, check: fd.check ?? '', profile: { engine: fd.engine, model: fd.model, way: fd.way, roles, skip: fd.skip, editor: fd.editor } }, 'Project settings saved');
      },
    },
  };
}

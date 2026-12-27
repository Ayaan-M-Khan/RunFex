/**
 * AI teams beyond their timeline: how many fix rounds and which extra roles (Settings), and what a finished team comes
 * down to on its task and in its report (server/team-summary.js). app.js passes in its helpers.
 */
const ORDER = [['planner', 'Plan'], ['builder', 'Build'], ['tester', 'Tests'], ['writer', 'Documentation'], ['reviewer', 'Review'], ['debugger', 'Debug']];
const CHECK = { passed: 'Passed', failed: 'Failed', not_run: 'Not run' };
const CHANGE = { added: 'added', changed: 'changed', deleted: 'deleted' };
const FILE_STATE = { earlier: 'in the earlier attempt', put_back: 'put back since', pending: 'waiting for you', applied: 'accepted', partly: 'partly accepted', rejected: 'rejected', beside: 'saved beside yours', kept: 'on its branch', discarded: 'thrown away' };
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function createTeam(h) {
  const { S, esc, ICON } = h;

  /** Who does each part, as [role, short label, AI], without the roles nobody has. */
  const parts = (lineup) => ORDER.filter(([role]) => lineup?.[role]).map(([role, label]) => [role, label, lineup[role]]);

  // ── Settings ──
  function settingsRows(st, dis) {
    const { extras = {}, max_rounds: max = 3 } = S.data.team;
    const ready = S.data.engines.filter((e) => e.kind === 'cli');
    const cur = st.team_fix_rounds ?? 1;
    return `<div class="lineup-label">Extra roles</div>
      <p class="muted small">Off unless you turn them on. They work after the build when a team has a folder, before the check and the review. Each is one more AI step.</p>
      <div class="team-extras">${Object.entries(extras).map(([role, r]) => {
        const on = Boolean(st.team_extras?.[role]);
        const who = st.team_roles?.[role] ?? 'auto';
        return `<div class="team-extra"><label class="switch"><span><span class="switch-label">${esc(r.title)}</span><span class="faint small">${esc(r.does)}</span></span><input type="checkbox" data-action-change="team-extra" data-role="${esc(role)}" ${on ? 'checked' : ''} ${dis}></label>
          ${on ? `<label class="role-opt"><span class="faint small">Done by</span><select class="input" data-team-role="${esc(role)}" ${dis} aria-label="Who is the ${esc(r.title.toLowerCase())}">
            <option value="auto" ${who === 'auto' ? 'selected' : ''}>Automatic</option>${ready.map((e) => `<option value="${esc(e.id)}" ${who === e.id ? 'selected' : ''} ${e.ready ? '' : 'disabled'}>${esc(e.label)}${e.ready ? '' : ' · not ready'}</option>`).join('')}</select></label>` : ''}</div>`;
      }).join('')}</div>
      <label class="role-opt team-rounds"><span class="min0"><b>Fix rounds, at most</b><span class="faint small block">In a round the team fixes what the review or your check found, and looks again. Another round starts only while something is still wrong and the last fixes changed something. Each uses up to three more AI steps.</span></span>
        <select class="input" data-action-change="team-rounds" ${dis} aria-label="Fix rounds, at most">${Array.from({ length: max }, (_, i) => i + 1).map((i) => `<option value="${i}" ${cur === i ? 'selected' : ''}>${i}${i === 1 ? ' (usual)' : ''}</option>`).join('')}</select></label>`;
  }

  /** Under the lineup in the form for a new team task. */
  function formNote() {
    const st = S.data.settings ?? {};
    const rounds = st.team_fix_rounds ?? 1;
    const on = Object.entries(S.data.team?.extras ?? {}).filter(([role]) => st.team_extras?.[role]).map(([, r]) => r.title.toLowerCase());
    return `<p class="fine">At most ${n(rounds, 'fix round')}.${on.length ? ` With a folder, also a ${on.join(' and a ')}.` : ''}</p>`;
  }

  // ── A finished team ──
  function usageText(u) {
    if (!u) return 'Not available';
    const runs = n(u.runs, 'AI run');
    if (u.tokens == null) return `${runs}. None reported tokens.`;
    return `${runs}, ${h.fmtNum(u.tokens)} tokens${u.reported < u.runs ? ` reported by ${u.reported} of them, so the real figure is higher` : ''}`;
  }
  function checkText(c) {
    return `${CHECK[c.state]}${c.why ? `. ${c.why.replace(/^Not run: /, '').replace(/^./, (x) => x.toUpperCase())}` : ''}`;
  }
  function filesText(f) {
    if (!f) return 'Not available';
    return `${f.count ? n(f.count, 'file') : 'No files changed'}${f.partial ? '. Part of the folder couldn’t be compared, so there may be more' : ''}`;
  }
  const stepsText = (s) => `${s.steps.done.join(', ') || 'None'}${s.steps.not_reached.length ? `. Not reached: ${s.steps.not_reached.join(', ')}` : ''}`;

  function section(s) {
    if (!s) return '';
    const row = (dt, dd) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`;
    const files = s.files?.list.length
      ? `<details><summary>${esc(filesText(s.files))}</summary><ul class="team-files">${s.files.list.map((f) => `<li><code>${esc(f.path)}</code> <span class="faint">${esc(CHANGE[f.change] ?? '')}${FILE_STATE[f.state] ? `, ${FILE_STATE[f.state]}` : ''}</span></li>`).join('')}${s.files.more ? `<li class="faint">and ${s.files.more} more</li>` : ''}</ul></details>`
      : esc(filesText(s.files));
    return `<div class="section team-summary" id="team-summary"><h4>Summary</h4>
      ${s.decide.length ? `<div class="team-decide"><b>Needs your decision</b><ul>${s.decide.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <dl>
        ${row('Goal', `<span class="team-goal">${esc(s.goal ?? 'Not available')}</span>`)}
        ${row('Steps done', esc(stepsText(s)))}
        ${row('Fix rounds', `${s.rounds.used} of at most ${s.rounds.max}`)}
        ${s.folder ? row('Files changed', files) : ''}
        ${s.check ? row('Check', `${s.check.state === 'failed' ? `<span class="warn-text">${esc(checkText(s.check))}</span>` : esc(checkText(s.check))}${s.check.command ? ` <code>${esc(s.check.command)}</code>` : ''}`) : s.folder ? row('Check', 'Not run. No check command was set.') : ''}
        ${row('Still open', s.open.length ? `<ul class="team-open">${s.open.map((x) => `<li>${esc(x.text)}${x.by ? ` <span class="faint">${esc(x.by)}</span>` : ''}</li>`).join('')}${s.open_more ? `<li class="faint">and ${s.open_more} more in the review</li>` : ''}</ul>` : 'Nothing the team reported')}
        ${row('Used', esc(usageText(s.usage)))}
      </dl></div>`;
  }

  /** The same, for the saved report. */
  function reportLines(s) {
    if (!s) return [];
    const one = (x) => String(x).replace(/\s+/g, ' ');
    return ['', '## Summary', '', `- **Steps done:** ${stepsText(s)}`, `- **Fix rounds:** ${s.rounds.used} of at most ${s.rounds.max}`,
      ...(s.folder ? [`- **Files changed:** ${filesText(s.files)}`] : []),
      ...(s.check ? [`- **Check:** ${checkText(s.check)}${s.check.command ? ` (\`${s.check.command}\`)` : ''}`] : s.folder ? ['- **Check:** Not run. No check command was set.'] : []),
      `- **Used:** ${usageText(s.usage)}`,
      `- **Still open:** ${s.open.length ? '' : 'Nothing the team reported'}`.trimEnd(), ...s.open.map((x) => `  - ${one(x.text)}${x.by ? ` (${x.by})` : ''}`), ...(s.open_more ? [`  - and ${s.open_more} more in the review`] : []),
      ...(s.decide.length ? ['- **Needs your decision:**', ...s.decide.map((x) => `  - ${one(x)}`)] : [])];
  }

  return {
    parts, settingsRows, formNote, section, reportLines,
    /** A changed setting. false: not one of these. */
    change(el) {
      const act = el.dataset.actionChange;
      if (act !== 'team-extra' && act !== 'team-rounds') return false;
      const body = act === 'team-rounds' ? { team_fix_rounds: Number(el.value) } : { team_extras: { [el.dataset.role]: el.checked } };
      const back = act === 'team-rounds' ? '[data-action-change="team-rounds"]' : `[data-action-change="team-extra"][data-role="${el.dataset.role}"]`;
      h.api('/api/settings', { method: 'PUT', body })
        .then(() => h.toast('Saved'), (err) => h.toast(err.message, true))
        .then(() => h.load({ force: true }))
        .then(() => {
          h.renderPage();
          document.querySelector(back)?.focus();
        });
      return true;
    },
  };
}

/** A task’s work as something to keep: its report, its result as a file, and two tasks side by side. */
import { $, saveFile, toast } from '../core/dom.js';
import { dur, esc, rel, when } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { md } from '../core/markdown.js';
import { pill } from './parts.js';
import { RATE_REASONS } from './ratings.js';
import { taskStatus } from './tasks.js';

const REPORT_PART = { result: 'Result', answer: 'Answer', combined: 'Combined answer', planner: 'Plan', builder: 'Work', reviewer: 'Review', debugger: 'Diagnosis', tester: 'Tests', writer: 'Documentation' };

export function createTaskReports({ S, api, openPanel, shell, standing, taskOf, teams }) {
  /**
   * One task as a Markdown file: what it was, who ran it and when, why that AI, your note, each step of an AI team, the
   * result, the files it changed and how you rated it. Text from the AI is kept as written, inside the report.
   */
  function taskReport(t, detail) {
    const st = taskStatus(t).label;
    const lines = [`# ${t.name}`, ''];
    const fact = (k, v) => v && lines.push(`- **${k}:** ${v}`);
    fact('Status', st);
    fact('Run by', t.runner_label ?? t.tool_name);
    fact('Folder', t.folder && `\`${t.folder}\``);
    fact('Started', t.started_at && when(t.started_at));
    fact('Finished', t.finished_at && when(t.finished_at));
    fact('Took', t.finished_at && t.started_at && dur(Date.parse(t.finished_at) - Date.parse(t.started_at)));
    fact('Why this AI', t.route_why);
    fact('Handed over', t.handoff);
    if (t.error) lines.push('', `**Error:** ${t.error}`);
    if (t.note) lines.push('', '## My note', '', t.note);
    const ask = detail?.description ?? t.description;
    if (ask) lines.push('', `## ${t.team ? 'Goal' : 'Instructions'}`, '', ask);
    lines.push(...standing.reportLines(detail?.standing));
    lines.push(...teams.reportLines(detail?.team_summary));
    if (t.team?.stages?.length) {
      lines.push('', '## Steps', '');
      for (const s of t.team.stages) lines.push(`- **${s.label ?? s.role}** (${s.engine_label ?? s.engine}): ${s.status}${s.verdict ? `, ${s.verdict}` : ''}${s.note ? `. ${s.note}` : ''}${s.error ? `. ${s.error}` : ''}`);
    }
    if (detail?.result) lines.push('', '## Result', '', detail.result);
    const files = detail?.changes?.list ?? [];
    if (files.length) {
      lines.push('', '## Files changed', '');
      for (const f of files) lines.push(`- \`${f.path}\` (${f.change}${f.binary ? '' : `, +${f.added ?? 0} −${f.removed ?? 0}`})${f.restored_at ? ', put back' : ''}`);
    }
    const rated = Object.entries(detail?.ratings ?? {});
    if (rated.length) {
      lines.push('', '## How I rated it', '');
      for (const [key, r] of rated) {
        const [part, engine] = key.split(':');
        const who = S.data.engines.find((e) => e.id === engine)?.label ?? engine;
        lines.push(`- ${REPORT_PART[part] ?? part} by ${who}: ${r.value > 0 ? 'Good' : 'Not good'}${r.reason ? ` (${RATE_REASONS[r.reason] ?? r.reason})` : ''}`);
      }
    }
    lines.push('', `_Saved from RunFex${S.data.update?.current ? ` ${S.data.update.current}` : ''} on ${new Date().toLocaleString()}._`);
    return `${lines.join('\n')}\n`;
  }

  /** Two tasks' results side by side (Select on Tasks, then Compare): who ran each, when, how long, and the result. */
  async function openCompare(a, b) {
    const [da, db] = await Promise.all([a, b].map((t) => api(`/api/tasks/${t.id}`).catch(() => null)));
    const took = (t) => (t.started_at && t.finished_at ? dur(Date.parse(t.finished_at) - Date.parse(t.started_at)) : null);
    const col = (t, d) => {
      const st = taskStatus(t);
      const facts = [t.runner_label ?? t.tool_name, t.finished_at ? rel(t.finished_at) : null, took(t)].filter(Boolean).join(' · ');
      return `<section class="cmp-col min0"><div class="cmp-head"><button class="link" data-action="open-task" data-id="${t.id}"><b>${esc(t.name)}</b></button>${pill(st.pill, st.label)}</div>
        <p class="faint small">${esc(facts)}</p>
        ${t.error ? `<div class="callout err small">${esc(t.error)}${shell.copyButton(t.error, 'Copy error')}</div>` : ''}
        ${d?.result ? `<div class="result md cmp-body">${md(d.result)}</div>${shell.copyButton(d.result, 'Copy result')}` : `<p class="faint small">${t.kind === 'session' ? 'A session has no saved result; open it in its app.' : 'No result saved on this task.'}</p>`}</section>`;
    };
    S.compareSaved = { a, b, da, db };
    openPanel('Compare results', `<div class="cmp">${col(a, da)}${col(b, db)}</div><div class="form-actions cmp-actions"><button type="button" class="btn small ghost" data-action="compare-save">${ICON.download}Save as Markdown</button></div>`, { wide: true });
  }

  const actions = {
    'compare-save'() {
      const c = S.compareSaved;
      if (!c) return;
      const took = (t) => (t.started_at && t.finished_at ? dur(Date.parse(t.finished_at) - Date.parse(t.started_at)) : null);
      const part = (t, d) => [`## ${t.name}`, '', ...[['Status', taskStatus(t).label], ['By', t.runner_label ?? t.tool_name], ['Finished', t.finished_at ? new Date(t.finished_at).toLocaleString() : null], ['Took', took(t)]]
        .filter(([, v]) => v).map(([k, v]) => `- **${k}:** ${v}`), '', t.error ? `> Error: ${t.error}\n` : '', '### Result', '', d?.result ?? '_No result saved._', ''].join('\n');
      const text = [`# Compare: ${c.a.name} / ${c.b.name}`, '', part(c.a, c.da), part(c.b, c.db), `_Saved from RunFex on ${new Date().toLocaleString()}._`, ''].join('\n');
      saveFile('RunFex-compare.md', text, 'text/markdown');
      toast('Saved the comparison as a Markdown file');
    },

    'save-result'(el) {
      const text = $('#task-result-raw')?.textContent ?? '';
      const slug = el.dataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'result';
      saveFile(`${slug}.md`, text, 'text/markdown');
    },

    /** Task panel: saves the whole task as a Markdown report. */
    async 'task-report'(el) {
      const t = taskOf(el.dataset.id);
      if (!t) return;
      el.disabled = true;
      try {
        const detail = await api(`/api/tasks/${t.id}`);
        const slug = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'task';
        saveFile(`${slug}-report.md`, taskReport(t, detail), 'text/markdown');
      } catch (err) {
        toast(err.message, true);
      } finally {
        el.disabled = false;
      }
    },
  };

  return { openCompare, actions };
}

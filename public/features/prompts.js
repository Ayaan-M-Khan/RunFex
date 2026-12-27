/** What you asked in the command bar before, which Up and Down bring back. Kept in this browser only. */
import { readStore, writeStore } from '../core/store.js';

const PROMPTS_MAX = 30;

export function createPrompts({ S }) {
  /** What you sent from the command bar, newest last, on this computer only; forgotten when you sign out. */
  function prompts() {
    if (!S.prompts) {
      try {
        const p = JSON.parse(readStore('acc-prompts') ?? '[]');
        S.prompts = Array.isArray(p) ? p.filter((x) => typeof x === 'string' && x.length <= 8000).slice(-PROMPTS_MAX) : [];
      } catch {
        S.prompts = [];
      }
    }
    return S.prompts;
  }
  function rememberPrompt(text) {
    const t = String(text ?? '').trim();
    if (!t || S.demo) return;
    const list = prompts().filter((x) => x !== t);
    list.push(t);
    S.prompts = list.slice(-PROMPTS_MAX);
    writeStore('acc-prompts', JSON.stringify(S.prompts));
    S.promptAt = null;
  }
  /** Up: the one before (when the box is empty or showing one from history); Down: the next, then what you'd typed. */
  function stepPrompt(input, dir) {
    const list = prompts();
    if (!list.length) return false;
    const at = S.promptAt?.input === input ? S.promptAt.i : list.length;
    if (at === list.length && dir < 0 && input.value.trim() && input.value !== list.at(-1)) return false; // don't replace your typing
    const i = Math.min(list.length, Math.max(0, at + dir));
    if (i === at) return false;
    if (at === list.length) S.promptDraft = input.value;
    S.promptAt = { input, i };
    input.value = i === list.length ? S.promptDraft ?? '' : list[i];
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  return { rememberPrompt, stepPrompt };
}

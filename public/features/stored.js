/**
 * What RunFex keeps in the browser's own storage, and forgetting it. Every name starts with "acc-". Storage can be
 * unavailable (blocked by the browser), which is never an error here.
 */
/** Names of your folders, tasks and projects, and what you typed in the command bar. */
const PERSONAL = ['acc-proj-open', 'acc-prompts', 'acc-recent'];

function remove(storage, names) {
  for (const k of names) {
    try {
      storage().removeItem(k);
    } catch {
      /* storage unavailable */
    }
  }
}

/** Signing out: the next person to sign in here starts fresh, but the window looks the same. */
export const forgetPersonal = (storage = () => localStorage) => remove(storage, PERSONAL);

/** Delete everything: all of RunFex's own items, and nothing another app put there. */
export function forgetAll(storage = () => localStorage) {
  let names = [];
  try {
    const s = storage();
    names = Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k) => k?.startsWith('acc-'));
  } catch {
    /* storage unavailable */
  }
  remove(storage, new Set([...PERSONAL, ...names]));
}

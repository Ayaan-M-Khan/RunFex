/**
 * Alerts about your account: sign-ins, password, two-step verification and the linked Google account (kind 'security').
 * They stay on this computer. No AI is shown them (assistant-tools.js), and backups, cloud copies and the alerts CSV
 * leave them out (backup.js, public/app.js). None names an account: Sign-in & security shows which one is linked.
 *
 * Builds between 1.35.0 and the version after it wrote the linked Google address into one alert, which an AI could look
 * up and a backup held. cleanAccountAlerts() takes it out of what's stored; a restore does the same for what it brings.
 */
import { db, tx } from './db.js';

export const ACCOUNT_ALERT = 'security';
/** Whether an alert is about your account, by its kind or its key: a backup file can hold any kind it likes. */
export const isAccountAlert = (n) => n?.kind === ACCOUNT_ALERT || /^(?:signin|recovery|recovery-new|pw|2fa-on|2fa-off|glink|gunlink):/.test(n?.dedupe_key ?? '');

export const LINK_KEY = 'glink'; // the key's first part, which finds these alerts again
export const LINK_BODY = 'It can now sign in to RunFex on this computer. Sign-in & security shows which account it is. If this wasn’t you, unlink it there and change your password.';

const OLD_BODY = /[^\s"\\<>]+@[^\s"'\\<>]+(?= can now sign in to RunFex on this computer)/g;
const SOMEONE = 'A Google account';

/**
 * A conversation's messages without a linked address an AI looked up in such an alert: in the alert itself, and where
 * the AI repeated it. What you typed stays as you typed it. Returns the same list when there's nothing to take out.
 */
export function withoutLinkedAddress(messages) {
  const found = new Set();
  const theirs = (m) => m && Array.isArray(m.content); // your own messages are plain text
  for (const m of messages) if (theirs(m)) for (const a of JSON.stringify(m.content).match(OLD_BODY) ?? []) found.add(a);
  if (!found.size) return messages;
  const clean = (v) => {
    if (typeof v === 'string') return [...found].reduce((s, a) => s.replaceAll(a, SOMEONE), v);
    if (Array.isArray(v)) return v.map(clean);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
  };
  return messages.map((m) => (theirs(m) ? { ...m, content: clean(m.content) } : m));
}

/** Takes the address out of alerts and conversations stored by those builds. Runs at each start; changes nothing twice. */
export function cleanAccountAlerts() {
  tx(() => {
    db.prepare('UPDATE notifications SET body = ? WHERE dedupe_key LIKE ? AND body != ?').run(LINK_BODY, `${LINK_KEY}:%`, LINK_BODY);
    const save = db.prepare('UPDATE assistant_threads SET messages = ? WHERE id = ?');
    for (const t of db.prepare("SELECT id, messages FROM assistant_threads WHERE messages LIKE '%@% can now sign in to RunFex on this computer%'").all()) {
      try {
        const was = JSON.parse(t.messages);
        const now = withoutLinkedAddress(was);
        if (now !== was) save.run(JSON.stringify(now), t.id);
      } catch {
        /* a conversation that can't be read isn't sent to an AI either */
      }
    }
  });
}

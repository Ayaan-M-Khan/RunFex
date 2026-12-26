/**
 * Exact line diffs, for reviewing (workspace-review.js). changes.js ignores line endings, because it only shows what
 * changed; here a hunk is also written into a file, so every line keeps its own ending and the parts put together are
 * byte for byte one text or the other.
 */
import { edits, LIMITS } from './changes.js';

export const linesOf = (text) => (text ? text.match(/[^\n]*\n|[^\n]+$/g) : []);

const CONTEXT = 3;

/**
 * The hunks between two texts. Each has its place in both (`a`, `b`: [from, to) in lines, without context) and `lines`
 * to show: { op: ' ' | '-' | '+', text, end }, where `end` is 'crlf', 'lf' or 'none' (the last line has no line break).
 */
export function hunksOf(before, after) {
  const a = linesOf(before);
  const b = linesOf(after);
  const script = edits(a, b, LIMITS.maxEdits);
  const at = [];
  script.forEach((e, i) => e.op !== '=' && at.push(i));
  const end = (s) => (s.endsWith('\r\n') ? 'crlf' : s.endsWith('\n') ? 'lf' : 'none');
  const line = (op, s) => ({ op, text: s.replace(/\r?\n$/, ''), end: end(s) });
  const hunks = [];
  for (let h = 0; h < at.length; h++) {
    const first = at[h];
    let last = first;
    while (h + 1 < at.length && at[h + 1] - last <= 2 * CONTEXT) last = at[++h];
    const from = Math.max(0, first - CONTEXT);
    const to = Math.min(script.length - 1, last + CONTEXT);
    const lines = [];
    let added = 0;
    let removed = 0;
    let olds = 0;
    let news = 0;
    // How many lines of each text come before the first shown one, and before the change itself.
    const before_ = (i) => {
      let x = 0;
      let y = 0;
      for (let j = i - 1; j >= 0; j--) {
        if (!x && script[j].op !== '+') x = script[j].ax + 1;
        if (!y && script[j].op !== '-') y = script[j].bx + 1;
        if (x && y) break;
      }
      return [x, y];
    };
    const [a0, b0] = before_(first);
    const [aFrom, bFrom] = before_(from);
    for (let i = from; i <= to; i++) {
      const e = script[i];
      if (e.op === '+') {
        lines.push(line('+', b[e.bx]));
        added++;
        news++;
      } else {
        lines.push(line(e.op === '-' ? '-' : ' ', a[e.ax]));
        olds++;
        if (e.op === '-') removed++;
        else news++;
      }
    }
    let aLen = 0;
    let bLen = 0;
    for (let i = first; i <= last; i++) {
      if (script[i].op !== '+') aLen++;
      if (script[i].op !== '-') bLen++;
    }
    hunks.push({
      header: `@@ -${olds ? aFrom + 1 : aFrom},${olds} +${news ? bFrom + 1 : bFrom},${news} @@`,
      a: [a0, a0 + aLen], b: [b0, b0 + bLen], added, removed, lines,
    });
  }
  return hunks;
}

/** `before` with one hunk of the change taken in. */
export function withHunk(before, after, h) {
  const a = linesOf(before);
  return [...a.slice(0, h.a[0]), ...linesOf(after).slice(h.b[0], h.b[1]), ...a.slice(h.a[1])].join('');
}
/** `after` with one hunk of the change undone. */
export function withoutHunk(before, after, h) {
  const b = linesOf(after);
  return [...b.slice(0, h.b[0]), ...linesOf(before).slice(h.a[0], h.a[1]), ...b.slice(h.b[1])].join('');
}

/** A path as git writes it in a patch: quoted when it holds a character a patch can't carry as it is. */
function patchPath(p) {
  if (!/[\0-\x1f"\\\x7f-\uffff]/.test(p)) return p;
  return `"${[...Buffer.from(p, 'utf8')].map((c) => (c === 0x22 || c === 0x5c ? `\\${String.fromCharCode(c)}` : c < 0x20 || c > 0x7e ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c))).join('')}"`;
}

/** One text file's part of a patch that `git apply` takes. `before` null: a new file; `after` null: a deleted one. */
export function patchOf(file, before, after, { exec = false } = {}) {
  const [a, b] = [patchPath(`a/${file}`), patchPath(`b/${file}`)];
  const mode = exec ? '100755' : '100644';
  const hunks = hunksOf(before ?? '', after ?? '');
  const tab = (p) => (p.includes(' ') && !p.startsWith('"') ? `${p}\t` : p); // where a name with spaces ends
  const out = [`diff --git ${a} ${b}`, ...(before == null ? [`new file mode ${mode}`] : after == null ? [`deleted file mode ${mode}`] : [])];
  if (hunks.length) out.push(`--- ${before == null ? '/dev/null' : tab(a)}`, `+++ ${after == null ? '/dev/null' : tab(b)}`);
  for (const h of hunks) {
    out.push(h.header);
    for (const l of h.lines) {
      out.push(`${l.op}${l.text}${l.end === 'crlf' ? '\r' : ''}`);
      if (l.end === 'none') out.push('\\ No newline at end of file');
    }
  }
  return `${out.join('\n')}\n`;
}

/**
 * Small things every part of the page does: finding an element, messages at the bottom, keeping keyboard focus and
 * saving a file.
 */

export const $ = (sel, el = document) => el.querySelector(sel);
/** Scrolling moves smoothly, unless the system asks for less motion. */
export const glide = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let toastTimer;

/** A short message at the bottom. With an action ({ label, run }), it has a button and stays a little longer. */
export function toast(msg, isErr = false, action = null) {
  const t = $('#toast');
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      t.hidden = true;
      action.run();
    }, { once: true });
    t.append(' ', b);
  }
  t.className = isErr ? 'err' : '';
  t.setAttribute('role', isErr ? 'alert' : 'status');
  t.setAttribute('aria-live', isErr ? 'assertive' : 'polite');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isErr ? 6500 : action ? 7000 : 3200);
}

/** Where keyboard focus is inside `root`, as a selector (and which match it is) that finds the same control after a redraw. */
export function focusSpot(root) {
  const a = document.activeElement;
  if (!a || a === document.body || !root.contains(a)) return null;
  const sel = a.id ? `#${CSS.escape(a.id)}` : ['data-action', 'data-id', 'data-key', 'data-value', 'data-reason', 'data-turn', 'data-filter', 'data-setting', 'data-tab', 'name', 'href']
    .filter((n) => a.hasAttribute(n)).map((n) => `[${n}="${CSS.escape(a.getAttribute(n))}"]`).join('');
  if (!sel) return null;
  const full = a.id ? sel : `${a.tagName.toLowerCase()}${sel}`;
  return { sel: full, i: [...root.querySelectorAll(full)].indexOf(a) };
}

export function autosize(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight + 2, 200)}px`;
  el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden';
}

/** Puts focus back where it was before a dialog, on the same control if it was drawn again, else on the page. */
export function giveBackFocus(back, spot) {
  const el = back?.isConnected && back !== document.body ? back : spot && (document.querySelectorAll(spot.sel)[spot.i] ?? $(spot.sel));
  (el ?? $('#content'))?.focus({ preventScroll: true });
}

/** Hands a file to the browser (or the desktop app's save dialog). */
export function saveFile(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

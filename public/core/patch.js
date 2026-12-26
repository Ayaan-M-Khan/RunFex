/**
 * Brings what's on screen up to date with freshly made HTML by changing only what differs, so a background refresh
 * keeps keyboard focus, typed text, scroll positions, open sections and charts where they are.
 *
 * What code fills in after the page is drawn is marked data-mount and left alone, as is every canvas.
 */
const KEYS = ['id', 'data-key', 'data-id', 'href', 'data-value', 'data-action', 'name'];
const keyOf = (el) => {
  if (el.nodeType !== 1) return `#${el.nodeType}`;
  const keys = KEYS.filter((k) => el.hasAttribute(k)).map((k) => `${k}=${el.getAttribute(k)}`);
  return `${el.localName}|${keys.join('|')}`;
};

function patchAttributes(live, next, busy) {
  for (const { name } of [...live.attributes]) {
    // `open` is the reader's; a button switched off while its action runs stays off until it's done.
    if (next.hasAttribute(name) || name === 'open' || (name === 'disabled' && busy) || (name === 'style' && live.localName === 'textarea')) continue;
    live.removeAttribute(name);
  }
  for (const { name, value } of next.attributes) {
    const was = live.getAttribute(name);
    if (was === value || name === 'open') continue;
    // A box you've typed in keeps your text; one you haven't shows the new value.
    if (name === 'value' && live.localName === 'input' && live.value === (was ?? '')) live.value = value;
    live.setAttribute(name, value);
  }
}

/** What decides a checkbox's or an option's state, before the attributes change. */
const choice = (el) => (el.localName === 'input' && /^(checkbox|radio)$/.test(el.type) ? 'checked' : el.localName === 'option' ? 'selected' : null);

/**
 * `skip`: an element left exactly as it is, such as the form being typed in. `busy`: something you asked for is still
 * being done. Returns whether elements were added or removed.
 */
export function patchNode(live, next, { skip = null, busy = false } = {}) {
  if (live === skip || live.isEqualNode(next)) return false;
  if (live.nodeType !== 1) {
    if (live.nodeValue !== next.nodeValue) live.nodeValue = next.nodeValue;
    return false;
  }
  if (live.hasAttribute('data-mount') || live.localName === 'canvas') return false;
  if (live.lastHtml) live.lastHtml = null; // a card that redraws itself compares with this (months.js, statistics.js)
  const pick = choice(live);
  const picked = pick && live.hasAttribute(pick) !== next.hasAttribute(pick);
  patchAttributes(live, next, busy);
  if (picked) live[pick] = next.hasAttribute(pick);
  if (live.localName === 'textarea') {
    const typed = live.value !== live.defaultValue;
    if (!typed) live.value = next.defaultValue;
    live.defaultValue = next.defaultValue;
    return false;
  }
  return patchChildren(live, next, { skip, busy });
}

/** Matches children by what they are (their id, link or action) in order, then removes, adds and moves the rest. */
export function patchChildren(live, next, opts = {}) {
  let structural = false;
  const byKey = new Map();
  for (const n of live.childNodes) {
    const k = keyOf(n);
    if (byKey.has(k)) byKey.get(k).push(n);
    else byKey.set(k, [n]);
  }
  const pairs = [...next.childNodes].map((want) => [want, byKey.get(keyOf(want))?.shift() ?? null]);
  for (const n of [...byKey.values()].flat()) {
    n.remove();
    structural = true;
  }
  let at = live.firstChild;
  for (const [want, have] of pairs) {
    if (have && have === at) at = at.nextSibling;
    else live.insertBefore(have ?? want, at);
    if (!have) structural = true;
    else if (patchNode(have, want, opts)) structural = true;
  }
  return structural;
}

const parse = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html;
  return document.importNode(t.content, true);
};

/** Makes `el` hold `html`, touching nothing when it already does. Returns whether elements were added or removed. */
export function setHtml(el, html, opts = {}) {
  if (!el.firstChild) {
    el.innerHTML = html;
    return true;
  }
  const focused = el.contains(document.activeElement) ? document.activeElement : null;
  const changed = patchChildren(el, parse(html), opts);
  // Moving an element takes focus from it.
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  return changed;
}

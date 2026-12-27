/**
 * The window around the pages: Back and Forward, what you viewed last, how wide the explorer and the chat panel are,
 * which explorer sections are closed, and copying. app.js passes in its helpers. What's kept is in the browser's own
 * storage (stored.js): names of things you opened are forgotten when you sign out, sizes stay.
 */

/** The panels you can resize, in pixels. `side` is the explorer, `dock` the chat panel. */
export const PANELS = {
  side: { key: 'acc-side-w', css: '--side-w', min: 180, max: 420, usual: 248, label: 'Width of the explorer', grows: 'ArrowRight', shrinks: 'ArrowLeft' },
  dock: { key: 'acc-dock-w', css: '--dock-w', min: 320, max: 720, usual: 400, label: 'Width of the chat panel', grows: 'ArrowLeft', shrinks: 'ArrowRight' },
};
const STEP = 16;

/** A width that fits the panel, or its usual one for anything that isn't a number. */
export function fitWidth(panel, v) {
  const p = PANELS[panel];
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v ?? NaN);
  return Number.isFinite(n) ? Math.round(Math.min(p.max, Math.max(p.min, n))) : p.usual;
}

/** The width after a key on the panel's edge, or null for a key that does nothing there. */
export function widthAfterKey(panel, now, key) {
  const p = PANELS[panel];
  const to = { [p.grows]: now + STEP, [p.shrinks]: now - STEP, Home: p.min, End: p.max }[key];
  return to === undefined ? null : fitWidth(panel, to);
}

const RECENT_KEY = 'acc-recent';
const RECENT_MAX = 12;
const cleanRecent = (x) => {
  if (!x || typeof x !== 'object' || typeof x.name !== 'string' || !x.name.trim()) return null;
  const name = x.name.slice(0, 200);
  if (x.kind === 'task') return Number.isSafeInteger(x.id) && x.id > 0 ? { kind: 'task', id: x.id, name } : null;
  return x.kind === 'project' && typeof x.id === 'string' && x.id && x.id.length <= 1000 ? { kind: 'project', id: x.id, name } : null;
};

/** The tasks and projects you opened last, newest first. `read` and `write` are the browser's storage. */
export function createRecent({ read, write }) {
  const same = (a, b) => a.kind === b.kind && a.id === b.id;
  function list() {
    try {
      const stored = JSON.parse(read(RECENT_KEY) ?? '[]');
      return Array.isArray(stored) ? stored.map(cleanRecent).filter(Boolean).slice(0, RECENT_MAX) : [];
    } catch {
      return [];
    }
  }
  const save = (items) => write(RECENT_KEY, items.length ? JSON.stringify(items.slice(0, RECENT_MAX)) : null);
  return {
    list,
    seen(item) {
      const x = cleanRecent(item);
      if (x) save([x, ...list().filter((y) => !same(x, y))]);
    },
    forget(kind, id) {
      const now = list();
      const left = now.filter((y) => !same(y, { kind, id }));
      if (left.length < now.length) save(left);
    },
    clear: () => save([]),
  };
}

/** Tab goes round inside a dialog. Returns whether it had to turn back. */
export function keepTabIn(box, e) {
  const items = [...box.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null);
  if (!items.length) return false;
  const at = document.activeElement;
  // Focus can also be on something that isn't in the list, such as a part you scroll: what's before and after it counts.
  const side = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const more = items.includes(at) ? at !== items.at(e.shiftKey ? 0 : -1) : items.some((el) => at.compareDocumentPosition(el) & side);
  if (box.contains(at) && more) return false;
  e.preventDefault();
  items.at(e.shiftKey ? -1 : 0).focus();
  return true;
}

export function createShell({ S, esc, ICON, toast, readStore, writeStore, openTask, openProject }) {
  const recent = createRecent({ read: readStore, write: writeStore });
  const width = Object.fromEntries(Object.entries(PANELS).map(([k, p]) => [k, fitWidth(k, readStore(p.key))]));
  const apply = (panel) => document.documentElement.style.setProperty(PANELS[panel].css, `${width[panel]}px`);
  Object.keys(PANELS).forEach(apply);

  function setWidth(panel, v, { keep = true } = {}) {
    width[panel] = fitWidth(panel, v);
    apply(panel);
    for (const el of document.querySelectorAll(`[data-resize="${panel}"]`)) el.setAttribute('aria-valuenow', width[panel]);
    if (keep) writeStore(PANELS[panel].key, width[panel] === PANELS[panel].usual ? null : String(width[panel]));
  }

  /** The edge you drag, or move with the arrow keys. */
  const edge = (panel) => {
    const p = PANELS[panel];
    return `<div class="wb-edge wb-edge-${panel}" data-resize="${panel}" role="separator" tabindex="0" aria-orientation="vertical" aria-label="${p.label}" aria-valuemin="${p.min}" aria-valuemax="${p.max}" aria-valuenow="${width[panel]}" title="Drag, or use the arrow keys. Double-click for the usual width."></div>`;
  };

  // Back and Forward. The browser keeps the pages you've been to, also across a reload.
  const can = (way) => window.navigation?.[way === 'back' ? 'canGoBack' : 'canGoForward'] ?? true;
  let cameBack = false;
  window.navigation?.addEventListener('currententrychange', (e) => (cameBack = e.navigationType === 'traverse'));
  function go(way) {
    if (can(way)) history[way]();
  }
  const wayButton = (way, icon, label, keys) => `<button class="btn icon-btn ghost wb-way" data-action="go-${way}" aria-label="${label}" title="${label} (${keys})">${icon}</button>`;

  let closed = new Set();
  try {
    const stored = JSON.parse(readStore('acc-side-closed') ?? '[]');
    if (Array.isArray(stored)) closed = new Set(stored.filter((x) => typeof x === 'string').slice(0, 10));
  } catch { /* all open */ }

  function listen() {
    let drag = null;
    document.addEventListener('pointerdown', (e) => {
      const panel = e.button === 0 && e.target.closest?.('[data-resize]')?.dataset.resize;
      if (!panel) return;
      e.preventDefault(); // no text gets selected on the way
      e.target.focus({ preventScroll: true });
      drag = { panel, x: e.clientX, from: width[panel], sign: PANELS[panel].grows === 'ArrowRight' ? 1 : -1 };
      document.body.classList.add('resizing');
    });
    document.addEventListener('pointermove', (e) => {
      if (drag) setWidth(drag.panel, drag.from + drag.sign * (e.clientX - drag.x), { keep: false });
    });
    const done = () => {
      if (!drag) return;
      setWidth(drag.panel, width[drag.panel]);
      drag = null;
      document.body.classList.remove('resizing');
      window.dispatchEvent(new Event('resize')); // tabs fit themselves again
    };
    document.addEventListener('pointerup', done);
    document.addEventListener('pointercancel', done);
    window.addEventListener('blur', done);
    document.addEventListener('dblclick', (e) => {
      const panel = e.target.closest?.('[data-resize]')?.dataset.resize;
      if (panel) setWidth(panel, PANELS[panel].usual);
    });
    document.addEventListener('keydown', (e) => {
      const panel = e.target.dataset?.resize;
      if (!panel || e.ctrlKey || e.metaKey || e.altKey) return;
      const to = widthAfterKey(panel, width[panel], e.key);
      if (to === null) return;
      e.preventDefault();
      setWidth(panel, to);
    });
    document.addEventListener('toggle', (e) => {
      const name = e.target.dataset?.side;
      if (!name) return;
      if (e.target.open) closed.delete(name);
      else closed.add(name);
      writeStore('acc-side-closed', closed.size ? JSON.stringify([...closed]) : null);
    }, true);
  }

  /** What you viewed last. The demo shows none of it: those are your own tasks and folders. */
  const recentItems = () => (S.demo ? [] : recent.list());
  const openRecent = (x) => (x.kind === 'task' ? openTask(x.id) : openProject(x.id));

  return {
    edge, recent, recentItems, openRecent, listen, go,
    ways: () => wayButton('back', ICON.back, 'Back', 'Alt+Left') + wayButton('forward', ICON.forward, 'Forward', 'Alt+Right'),
    /** Says which way there's a page to go to. Focus stays on a button that has run out. */
    updateWays() {
      for (const way of ['back', 'forward']) document.querySelector(`[data-action="go-${way}"]`)?.setAttribute('aria-disabled', String(!can(way)));
    },
    /** Whether the page on screen was reached with Back or Forward, so it opens where you left it. */
    returned: () => cameBack,
    sectionOpen: (name) => (closed.has(name) ? '' : 'open'),
    recentHtml: (n) => recentItems().slice(0, n).map((x) => `<button class="wb-item" data-action="open-recent" data-kind="${x.kind}" data-id="${esc(x.id)}" title="${esc(x.name)}">${x.kind === 'task' ? ICON.tasks : ICON.folder}<span class="wb-item-name">${esc(x.name)}</span><span class="wb-item-meta">${x.kind === 'task' ? 'task' : 'project'}</span></button>`).join(''),
    /** A button that copies `text`. */
    copyButton: (text, label = 'Copy') => (text ? `<button type="button" class="btn small ghost copy-btn" data-action="copy-text" data-text="${esc(text)}">${ICON.copy}${label}</button>` : ''),
    resetWidths() {
      for (const k of Object.keys(PANELS)) setWidth(k, PANELS[k].usual);
    },
    actions: {
      'go-back': () => go('back'),
      'go-forward': () => go('forward'),
      'open-recent': (el) => openRecent({ kind: el.dataset.kind, id: el.dataset.kind === 'task' ? Number(el.dataset.id) : el.dataset.id }),
      async 'copy-text'(el) {
        try {
          await navigator.clipboard.writeText(el.dataset.text);
          toast('Copied');
        } catch {
          toast('Couldn’t copy. Select the text and press Ctrl+C.', true);
        }
      },
    },
  };
}

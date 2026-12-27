/**
 * Dialogs: opening and closing the panel over the page. The keyboard stays in it while it’s open and goes back where it
 * was after.
 */
import { $, focusSpot, giveBackFocus } from '../core/dom.js';
import { esc } from '../core/format.js';
import { ICON } from '../core/icons.js';

export function createDialogs({ S, renderPage, changes, reviews, TASKS }) {
  function openPanel(title, body, { center = false, wide = false, focus = true } = {}) {
    // One that's already open is redrawn in place, without sliding in again.
    const open = Boolean($('#modal-root .panel'));
    if (!open) {
      S.returnFocus = document.activeElement;
      S.returnSpot = focusSpot(document.body); // the same control, if a refresh redraws it meanwhile
    }
    const kept = open ? focusSpot($('#modal-root')) : null;
    $('#modal-root').innerHTML = `<div class="overlay ${center ? 'center' : ''} ${open ? 'still' : ''}" data-action="overlay">
      <div class="panel ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
        <div class="panel-head"><h2>${esc(title)}</h2><button class="btn icon-btn ghost" data-action="close" aria-label="Close">${ICON.close}</button></div>
        <div class="panel-body">${body}</div></div></div>`;
    // Redrawn while you're in it: focus stays on the control it was on.
    if (!focus && open) return void (kept ? giveBackFocus(null, kept) : null);
    // The first control you can use, or the dialog itself when it has none (or puts the cursor somewhere itself).
    const first = focus && [...document.querySelectorAll('#modal-root .panel-body :is(input, button)')].find((el) => !el.disabled && el.type !== 'hidden' && el.offsetParent);
    // Only text, and more than fits: the arrow keys scroll it.
    const text = $('#modal-root .panel-body');
    if (!first && text.scrollHeight > text.clientHeight + 1) text.tabIndex = 0;
    (first || (text.tabIndex === 0 ? text : $('#modal-root .panel'))).focus({ preventScroll: !first });
  }
  function closeModal() {
    const onClose = S.onModalClose;
    S.onModalClose = null;
    onClose?.();
    const hadPanel = Boolean($('#modal-root .panel'));
    $('#modal-root').innerHTML = '';
    const back = S.returnFocus;
    const spot = S.returnSpot;
    S.returnFocus = null;
    S.returnSpot = null;
    if (hadPanel) giveBackFocus(back, spot);
    S.add = null;
    S.openTask = null;
    changes.reset();
    reviews.reset();
    S.confirmTaskDelete = null;
    S.confirmRetry = null;
    // A rating changed in the panel: the list behind it shows it (To rate, the thumb in the row), focus back on the row.
    if (S.tasksStale) {
      S.tasksStale = false;
      TASKS.stale();
      const id = back?.dataset?.id;
      renderPage();
      if (hadPanel && id) ($(`.row[data-action="open-task"][data-id="${id}"]`) ?? $('[data-action="task-filter"][aria-pressed="true"]'))?.focus({ preventScroll: true });
    }
  }

  return { closeModal, openPanel };
}

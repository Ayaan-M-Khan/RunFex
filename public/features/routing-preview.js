/**
 * Where a request would go, shown as you type it (POST /api/route: no AI is asked, so it costs nothing).
 * app.js passes in its helpers.
 */

/**
 * Asks once you pause, and shows an answer only while it's still the one you're waiting for: typing again, clearing the
 * text or leaving the form makes any answer on its way too late to show.
 */
export function latestOnly({ wait = 280, ask, show }) {
  let turn = 0;
  let timer = 0;
  return {
    ask(...input) {
      const mine = ++turn;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const answer = await ask(...input).catch(() => null);
        if (mine === turn && answer) show(answer, ...input);
      }, wait);
    },
    cancel() {
      turn += 1;
      clearTimeout(timer);
    },
  };
}

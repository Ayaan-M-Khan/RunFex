/** What a click on a Windows notification opens: the task it's about, or the page that has more on it. */
export function clickTarget(n) {
  if (Number.isSafeInteger(n?.task) && n.task > 0) return { hash: '#tasks', task: n.task };
  if (n?.kind === 'update') return { hash: '#settings', task: null };
  return { hash: n?.kind === 'my_task_done' ? '#tasks' : '#notifications', task: null };
}

/** Shows notifications and keeps each one until it's gone: one nothing refers to is cleaned up, and its click with it. */
export function createNotifier(make, { open, keep = 20 }) {
  const live = new Set();
  return {
    live,
    show(n, options = {}) {
      const note = make({ title: n.title, body: n.body ?? '', ...options });
      live.add(note);
      if (live.size > keep) live.delete(live.values().next().value);
      const drop = () => live.delete(note);
      note.on('click', () => {
        drop();
        open(clickTarget(n));
      });
      note.on('close', drop);
      note.on('failed', drop);
      note.show();
      return note;
    },
  };
}

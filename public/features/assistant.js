/**
 * The assistant’s chat, on its page and in the panel beside every other page. Attached files and Ask another AI are in
 * features/chat.js.
 */
import { $, autosize, saveFile, toast } from '../core/dom.js';
import { esc, fileSlug } from '../core/format.js';
import { ICON } from '../core/icons.js';
import { engineById, engineLogo } from '../core/logos.js';
import { md } from '../core/markdown.js';
import { latest } from '../core/refresh.js';
import { writeStore } from '../core/store.js';
import { emptyBlock } from './parts.js';
import { RATE_REASONS, reasonChips } from './ratings.js';
import { reallyFailed } from './tasks.js';

export function suggestions(d) {
  const out = ['What needs my attention right now?'];
  if (d.tasks.some((t) => t.status === 'running' && t.kind !== 'session')) out.push('When will my running tasks finish?');
  const failed = d.tasks.find(reallyFailed);
  if (failed) out.push(`Why did “${failed.name}” fail, and what should I do?`);
  if (d.tools.some((t) => t.kind === 'local' && t.tokens_today)) out.push('How much have I used my AI apps today?');
  out.push('How is my spending this month compared to my budgets?');
  out.push('Draft a short report of this month’s AI usage');
  return out.slice(0, 4);
}

/**
 * Good / Not good on a chat reply: small thumbs beside Copy, on the last reply to each of your messages. They count
 * for the AI that wrote it and the kind of request it was, so Automatic leans toward the AIs whose replies you like.
 */
function replyRate(turn, r, label) {
  const v = r?.value ?? 0;
  const from = label ? ` from ${label}` : '';
  const why = v === -1 && r?.reason ? `: ${RATE_REASONS[r.reason] ?? r.reason}` : '';
  const btn = (value, name, now) => `<button type="button" class="bubble-rate${value < 0 ? ' down' : ''}" data-action="rate-reply" data-turn="${turn}" data-value="${value}"
    aria-pressed="${v === value}" aria-label="${esc(name)}" title="${esc(v === value ? `${now}. Press again to clear it.` : name)}">${ICON.thumb}</button>`;
  return btn(1, `Good reply${from}`, 'You rated this reply good') + btn(-1, `Not good reply${from}`, `You rated this reply not good${why}`);
}

/** `answering`: on Automatic, the AI answering the open conversation, named beside "Automatic". */
function engineOptions(d, answering = null) {
  return `<option value="auto" ${d.engine_choice === 'auto' ? 'selected' : ''}>Automatic${answering ? ` (${esc(answering.label)})` : ''}</option>
    ${d.engines.map((e) => `<option value="${e.id}" ${d.engine_choice === e.id ? 'selected' : ''} ${e.ready ? '' : 'disabled'}>${esc(e.label)} · ${esc(e.ready ? e.via : e.reason)}</option>`).join('')}`;
}

function assistantSetup(d) {
  // One suggestion at most: an app you already connected that still needs a step. Every other button stays neutral.
  const next = d.engines.find((e) => e.kind === 'cli' && e.integration_id && !e.ready);
  const action = (e) => (e.kind === 'api' ? `<a class="btn small" href="#settings">${e.ready ? 'Open Settings' : 'Add key'}</a>`
    : e.integration_id ? `<a class="btn small${e === next ? ' primary' : ''}" href="#tool-${e.integration_id}" aria-label="${e.ready ? 'Open' : 'Set up'} ${esc(e.label)}">${e.ready ? 'Open' : 'Set up'}</a>`
      : `<button class="btn small" data-action="connect-local" data-id="${e.id}" aria-label="Connect ${esc(e.label)}">Connect</button>`);
  return `<div class="assistant-setup">
    <div class="page-head"><div><h2>Choose an AI for the assistant</h2>
      <p>It answers questions about your tools and tasks, changes budgets, and runs tasks in the background. Connect an app signed in with your own account, or add a Claude API key.</p></div></div>
    <section class="card"><div class="rows">${d.engines.map((e) => `<div class="row">${engineLogo(e, 'sm')}<div class="row-main"><div class="row-title">${esc(e.label)}</div>
      <div class="row-sub">${esc(e.ready ? `Ready with ${e.via}` : e.integration_id ? e.reason : `Uses ${e.via}`)}</div></div>${action(e)}</div>`).join('')}</div></section>
  </div>`;
}

export function createAssistant({ S, api, load, renderPage, openPanel, closeModal, CHAT, billed, sending, shell, writes }) {
  function routeNote(r) {
    return `<div class="route-note" title="${esc(r.why ?? '')}">${engineById(r.engine, r.engine_label)}<span>Automatic: ${esc(r.category_label ?? 'this request')} → <b>${esc(r.engine_label)}</b>${r.from ? ` <span class="faint">(switched from ${esc(r.from)})</span>` : ''}${r.handoff ? ` <span class="faint">· ${esc(r.handoff)}</span>` : ''}${sending.routeCompany(r)}</span></div>`;
  }

  function chatItem(it, i) {
    if (it.role === 'user' && it.again) return CHAT.againLine(it);
    if (it.role === 'user') return `<div class="msg user"><div class="bubble">${esc(it.text)}${CHAT.sentFiles(it)}</div></div>${it.route ? routeNote(it.route) : ''}`;
    if (it.role === 'assistant') {
      // The AI that wrote this reply: on Automatic, different requests in one conversation can go to different AIs.
      const tid = it.engine ?? S.chat.thread?.route?.engine ?? S.chat.thread?.engine;
      const e = (tid && S.data?.engines.find((x) => x.id === tid)) || S.data?.engine;
      const idle = it.text && !S.chat.streaming;
      const copy = idle ? `<button class="bubble-copy" data-action="copy-reply" data-index="${i}" aria-label="Copy this reply" title="Copy">${ICON.check}<span>Copy</span></button>` : '';
      const rating = it.turn != null ? S.chat.thread?.ratings?.[it.turn] : null;
      const rate = idle && it.turn != null && !S.data?.demo ? replyRate(it.turn, rating, e?.label) : '';
      // After Not good: why, if you want to say (the chips stay until your next message).
      const why = rate && rating?.value === -1 && S.chat.why === it.turn
        ? `<div class="reply-why">${reasonChips(rating.reason, `data-action="reply-reason" data-turn="${it.turn}"`)}</div>` : '';
      const tools = copy || rate ? `<div class="bubble-tools${rating?.value ? ' rated' : ''}">${rate}${copy}</div>` : '';
      return `<div class="msg ai">${e ? engineLogo(e, 'xs') : `<span class="logo xs hue-brand">${ICON.spark}</span>`}<div class="bubble md">${CHAT.byline(S.chat.thread?.items ?? [], i, e?.label)}${it.text ? md(it.text) : '<span class="typing"><i></i><i></i><i></i></span>'}</div>${tools}</div>${why}`;
    }
    if (it.role === 'action') {
      const icon = it.pending ? '<span class="spin"></span>' : it.ok ? ICON.check : ICON.x;
      return `<div class="act ${it.pending ? '' : it.ok ? 'ok' : 'err'}">${icon}<span>${esc(it.label)}${it.error ? ` · ${esc(it.error)}` : ''}</span></div>`;
    }
    return `<div class="chat-note ${it.role === 'error' ? 'err' : ''}">${esc(it.text)}${it.role === 'error' ? shell.copyButton(it.text, 'Copy error') : ''}</div>`;
  }

  function renderMsgs() {
    const el = $('#msgs');
    if (!el) return;
    const c = S.chat;
    const items = c.thread?.items ?? [];
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    // Conversations from before per-message routing have one route for the whole thread; show it at the top.
    const r = c.thread?.route;
    const top = r && !items.some((it) => it.route) ? routeNote(r) : '';
    const askable = CHAT.askable(items);
    el.innerHTML = items.length
      ? top + items.map((it, i) => chatItem(it, i) + (i === askable ? CHAT.againRow(items) : '')).join('')
      : `<div class="chat-empty"><h3>What can I do for you?</h3>
          <div class="chips">${suggestions(S.data).map((p) => `<button class="chip" data-action="ask-here" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div></div>`;
    if (nearBottom || c.streaming) el.scrollTop = el.scrollHeight;
    const form = $('#chat-form');
    if (form) {
      form.querySelector('[data-role="send"]').hidden = c.streaming;
      form.querySelector('[data-role="stop"]').hidden = !c.streaming;
    }
  }

  let msgFrame = 0;
  const renderMsgsSoon = () => {
    if (!msgFrame) msgFrame = requestAnimationFrame(() => {
      msgFrame = 0;
      renderMsgs();
    });
  };

  const readThread = latest((id) => api(`/api/assistant/threads/${id}`));
  async function loadThreads() {
    S.chat.threads = await api('/api/assistant/threads');
    S.chat.loaded = true;
  }

  async function openThread(id) {
    const r = await readThread(id);
    if (!r) return; // you opened another one while this loaded
    S.chat.thread = r.value;
    S.chat.why = null;
    S.chat.againOpen = false;
    if (chatOnScreen()) renderChat();
  }

  /**
   * Sends a message, with any files attached to it, and reads the reply as it streams in. `again` (an AI's id) sends the
   * last message once more, to that AI, instead of new text. `engine`: the AI picked for this message alone.
   */
  async function sendChat(text, { files = [], again = null, engine = null, billingOk = false } = {}) {
    const c = S.chat;
    text = text.trim();
    if ((!text && !again) || c.streaming) return;
    await sending.before('chat');
    if (!c.thread) {
      c.thread = await api('/api/assistant/threads', { method: 'POST' });
      c.threads.unshift({ id: c.thread.id, title: 'New conversation', updated_at: c.thread.updated_at });
    }
    const thread = c.thread;
    const asked = { role: 'user', text, ...(again ? { again } : {}), ...(files.length ? { files: files.map(({ name, size }) => ({ name, size })) } : {}) };
    thread.items.push(asked);
    // A message that couldn't be sent goes back to the composer whole: its text and its files.
    const giveBack = (unsent, { lost = true } = {}) => {
      if (again || lost) thread.items = thread.items.filter((x) => x !== asked);
      if (again) return;
      c.draft = unsent;
      if (files.length) c.files = [...files, ...(c.files ?? [])].slice(0, 4);
    };
    c.againOpen = false;
    c.streaming = true;
    c.draft = '';
    c.why = null; // a reply's 'Why?' chips close when you send the next message
    let current = null; // the assistant bubble being written
    let bill = null; // an AI billed per use that you're asked about before anything is sent
    let turnEngine = again ?? engine; // the AI this request went to, once the server says
    const assistantBubble = () => {
      if (!current) {
        current = { role: 'assistant', text: '', engine: turnEngine };
        thread.items.push(current);
      }
      return current;
    };
    assistantBubble();
    renderMsgs();
    const finishPending = () => thread.items.forEach((it) => {
      if (it.pending) {
        it.pending = false;
        it.ok = true;
      }
    });
    const dropEmpty = () => {
      if (current && !current.text) thread.items.splice(thread.items.indexOf(current), 1);
      current = null;
    };

    writes.count += 1;
    try {
      const res = await fetch(`/api/assistant/threads/${thread.id}/messages`, {
        method: 'POST',
        headers: { 'x-acc-request': '1', 'content-type': 'application/json' },
        body: JSON.stringify(again ? { again: true, engine: again, billing_ok: billingOk } : { text, billing_ok: billingOk, ...(engine ? { engine } : {}), ...(files.length ? { files: files.map(({ name, text: t }) => ({ name, text: t })) } : {}) }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw Object.assign(new Error(j.error || `Request failed (${res.status}).`), { unsent: text });
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === 'route') {
            thread.route = ev;
            turnEngine = ev.engine;
            asked.route = ev;
            if (current) current.engine = ev.engine;
          } else if (ev.type === 'text') {
            finishPending();
            assistantBubble().text += ev.delta;
          } else if (ev.type === 'searching') {
            dropEmpty();
            thread.items.push({ role: 'action', label: 'Searching the web', pending: true });
          } else if (ev.type === 'tool') {
            dropEmpty();
            thread.items.push({ role: 'action', label: ev.label, pending: true });
          } else if (ev.type === 'tool_done') {
            const it = [...thread.items].reverse().find((x) => x.role === 'action' && x.pending);
            if (it) Object.assign(it, { pending: false, ok: ev.ok, label: ev.label, error: ev.error });
          } else if (ev.type === 'turn') {
            if (current?.text) current = null;
            assistantBubble();
          } else if (ev.type === 'billing') {
            dropEmpty();
            bill = ev;
            giveBack(ev.unsent ?? text);
          } else if (ev.type === 'notice' || ev.type === 'error') {
            dropEmpty();
            thread.items.push({ role: ev.type === 'error' ? 'error' : 'notice', text: ev.type === 'error' ? ev.message : ev.text, handoff: Boolean(ev.handoff) });
            if (ev.unsent) giveBack(ev.unsent);
          } else if (ev.type === 'done') {
            if (S.chat.thread?.id === ev.thread.id) {
              const notes = thread.items.filter((x) => (x.role === 'error' || x.role === 'notice') && !x.handoff);
              S.chat.thread = { ...ev.thread, items: [...ev.thread.items, ...notes] };
            }
            const entry = c.threads.find((x) => x.id === ev.thread.id);
            if (entry) entry.title = ev.thread.title;
          }
          renderMsgsSoon();
        }
      }
    } catch (err) {
      dropEmpty();
      thread.items.push({ role: 'error', text: err.message });
      giveBack(err.unsent ?? text, { lost: Boolean(err.unsent) }); // cut off midway: it may have arrived, so it stays
    } finally {
      writes.count += 1;
      c.streaming = false;
      finishPending();
      if (chatOnScreen()) {
        c.draft ||= $('#chat-input')?.value ?? ''; // what you typed for your next message while this one was answered
        renderChat();
        $('#chat-input')?.focus();
      }
      load({ force: true }); // the assistant may have changed budgets or started tasks
    }
    // Asked once it's back in the composer, so saying no, or closing the question, loses nothing.
    if (bill && !billingOk && (await billed.confirm(bill)) && S.chat.thread === thread && !c.streaming) {
      const sent = new Set(files);
      c.files = (c.files ?? []).filter((f) => !sent.has(f));
      const box = $('#chat-input');
      if (box && !again) box.value = ''; // it's on its way, so it isn't your next message too
      await sendChat(text, { files, again, engine, billingOk: true });
    }
  }

  /** Opens the chat in a new conversation and sends a prompt, from the overview, a tool page or a task. */
  function askAssistant(prompt, { engine = null } = {}) {
    S.chat.thread = null;
    S.chat.pending = prompt;
    S.chat.pendingEngine = engine; // picked for this message alone
    if (S.page === 'assistant') renderPage();
    else if (dockShown()) renderDock();
    else location.hash = '#assistant';
  }

  async function useEngine(id, { quiet = false } = {}) {
    if (S.data.settings.assistant_engine === id) return;
    await api('/api/settings', { method: 'PUT', body: { assistant_engine: id } });
    await load({ force: true });
    if (!quiet) toast(id === 'auto' ? 'The assistant picks an AI automatically' : `The assistant now uses ${S.data.engines.find((e) => e.id === id)?.label ?? id}`);
  }

  /** The chat: which AI answers, the conversation picker, the messages and the composer. One copy is on screen at a time. */
  function chatBody(d, { docked = false } = {}) {
    const c = S.chat;
    // On Automatic, each message can go to a different AI: name the one answering this conversation now.
    const auto = d.engine_choice === 'auto';
    const answering = auto && c.thread?.engine ? d.engines.find((x) => x.id === c.thread.engine) ?? null : null;
    const e = answering ?? d.engine;
    const option = (t) => `<option value="${t.id}" ${c.thread?.id === t.id ? 'selected' : ''}>${esc(t.title)}</option>`;
    const pins = c.threads.filter((t) => t.pinned);
    const options = pins.length ? `<optgroup label="Pinned">${pins.map(option).join('')}</optgroup>${pins.length < c.threads.length ? `<optgroup label="Recent">${c.threads.filter((t) => !t.pinned).map(option).join('')}</optgroup>` : ''}` : c.threads.map(option).join('');
    return `<div class="chat-bar">
        <label class="engine-pick">${engineLogo(e, 'xs')}<select class="input" id="engine-pick" data-action-change="pick-engine" aria-label="Which AI answers" ${c.streaming ? 'disabled' : ''}>${engineOptions(d, answering)}</select></label>
        <select class="input" id="thread-pick" data-action-change="pick-thread" aria-label="Conversation" ${c.streaming ? 'disabled' : ''}>
          ${c.thread ? '' : '<option value="" selected>New conversation</option>'}${options}</select>
        <button class="btn ${docked ? 'icon-btn' : ''}" data-action="new-chat" title="New chat" aria-label="New chat" ${c.streaming ? 'disabled' : ''}>${ICON.plus}${docked ? '' : '<span class="hide-sm">New chat</span>'}</button>
        ${c.thread ? `<button class="btn icon-btn ghost" data-action="pin-chat" aria-pressed="${Boolean(c.thread.pinned)}" aria-label="Pin this conversation" title="${c.thread.pinned ? 'Unpin' : 'Pin: listed first, and never cleaned up'}" ${c.streaming ? 'disabled' : ''}>${ICON.pin}</button>
          <button class="btn icon-btn ghost" data-action="rename-chat" aria-label="Rename this conversation" title="Rename" ${c.streaming ? 'disabled' : ''}>${ICON.pencil}</button>
          <button class="btn icon-btn ghost" data-action="save-chat" aria-label="Save this conversation as a Markdown file" title="Save as a file" ${c.streaming || !c.thread.items?.length ? 'disabled' : ''}>${ICON.download}</button>
          <button class="btn icon-btn ghost" data-action="delete-chat" aria-label="Delete this conversation" title="Delete this conversation" ${c.streaming ? 'disabled' : ''}>${ICON.trash}</button>` : ''}
      </div>
      <section class="card chat">
        <div class="msgs" id="msgs" aria-live="polite"></div>
        <form class="composer" id="chat-form" data-form="chat">
          ${CHAT.composerFiles()}
          ${CHAT.clipButton()}
          <textarea class="input" id="chat-input" name="text" rows="1" maxlength="8000" placeholder="${auto && !answering ? 'Message the assistant…' : `Message ${esc(e.label)}…`}" aria-label="Message the assistant">${esc(c.draft)}</textarea>
          <button class="btn primary icon-btn" type="submit" data-role="send" aria-label="Send">${ICON.send}</button>
          <button class="btn icon-btn" type="button" data-action="stop-chat" data-role="stop" aria-label="Stop" hidden>${ICON.stop}</button>
        </form>
      </section>
      ${sending.filesNote()}
      <p class="chat-foot">${d.engine_choice === 'auto' && d.engines.filter((x) => x.ready).length > 1 ? 'Automatic: each request goes to the AI best suited to that kind of work, and quick follow-ups stay with the AI answering.' : `Answers come from ${esc(e.label)} with ${esc(e.via)}${e.kind === 'api' ? ', and each message uses tokens' : ''}.`} ${e.tools === false ? 'It reads a snapshot of your dashboard but can’t change anything here.' : `It changes budgets, syncs tools or starts tasks only when you ask${e.kind === 'api' && d.settings.assistant_web_search ? '. Web search is on' : ''}.`} Replies are AI-generated and can be wrong. <a href="#privacy">What’s shared</a></p>`;
  }

  /** A conversation as a Markdown file: who said what, each reply labelled with the AI that wrote it. */
  function chatMarkdown(th) {
    const name = (id) => S.data?.engines.find((e) => e.id === id)?.label ?? 'The assistant';
    const out = [`# ${th.title}`, '', `Saved from RunFex on ${new Date().toLocaleString()}. Replies are AI-generated and can be wrong.`, ''];
    for (const it of th.items ?? []) {
      if (it.role === 'user' && it.again) out.push(`> The same message, asked ${CHAT.engineName(it.again)}`, '');
      else if (it.role === 'user') out.push(`**You:** ${it.text}`, '', ...CHAT.markdownFiles(it));
      else if (it.role === 'assistant') {
        if (it.text) out.push(`**${name(it.engine ?? th.route?.engine ?? th.engine)}:**`, '', it.text, '');
      } else if (it.role === 'action') out.push(`> ${it.ok === false ? 'Didn’t work' : 'Done'}: ${it.label}${it.error ? ` (${it.error})` : ''}`, '');
      else if (it.text) out.push(`> ${it.text}`, '');
    }
    return `${out.join('\n').trim()}\n`;
  }

  /** Opens a conversation from the palette: on the Assistant page, or in the side panel if it's open. */
  async function openConversation(id) {
    if (S.page !== 'assistant' && !dockShown()) location.hash = '#assistant';
    await openThread(id);
  }

  const chatOnScreen = () => S.page === 'assistant' || dockShown();
  const dockShown = () => Boolean(S.dock) && S.page !== 'assistant' && Boolean(S.data) && !S.data.demo && Boolean(S.data.engine);

  /** Draws the messages, loads conversations the first time, and sends a prompt that's waiting. */
  function mountChat() {
    if (!S.data || S.data.demo || !S.data.engine || !$('#msgs')) return;
    renderMsgs();
    autosize($('#chat-input'));
    const ready = S.chat.loaded ? Promise.resolve() : loadThreads();
    if (S.chat.pending) {
      const prompt = S.chat.pending;
      const engine = S.chat.pendingEngine;
      S.chat.pending = null;
      S.chat.pendingEngine = null;
      ready.then(() => sendChat(prompt, { engine })).catch((err) => {
        // Not sent: it waits in the composer.
        S.chat.draft ||= prompt;
        if (chatOnScreen()) renderChat();
        toast(err.message, true);
      });
      return;
    }
    if (!S.chat.loaded) {
      ready
        .then(() => {
          if (!chatOnScreen()) return;
          // The one you used last, not the first in the list: pinned ones are listed first.
          const last = S.chat.threads.reduce((a, t) => (!a || t.updated_at > a.updated_at ? t : a), null);
          if (!S.chat.thread && last && !S.chat.streaming) return openThread(last.id);
          renderChat();
        })
        .catch((err) => toast(err.message, true));
    }
  }

  /** Redraws whichever chat is showing: the Assistant page, or the side panel. */
  function renderChat() {
    if (S.page === 'assistant') renderPage();
    else renderDock();
  }

  /** The chat side panel (Ctrl+L), next to any page. */
  function renderDock() {
    const el = $('#dock');
    if (!el) return;
    const show = dockShown();
    // Keep what you were typing, and where you were typing it, across a redraw and while the panel is closed.
    const ta = $('#dock #chat-input');
    if (ta && (ta.value || !show)) S.chat.draft = ta.value;
    el.hidden = !show;
    document.body.classList.toggle('dock-open', show);
    $('[data-action="toggle-dock"]')?.setAttribute('aria-pressed', String(Boolean(S.dock)));
    if (!show) {
      el.innerHTML = '';
      return;
    }
    const refocus = document.activeElement === ta || (S.dockFocusUntil ?? 0) > Date.now();
    el.innerHTML = `${shell.edge('dock')}<div class="dock-head"><span class="dock-title">${ICON.chat}Chat</span><span class="faint small">Ctrl+L</span>
        <a class="btn icon-btn ghost" href="#assistant" title="Open as a page" aria-label="Open the chat as a page">${ICON.external}</a>
        <button class="btn icon-btn ghost" data-action="toggle-dock" aria-label="Close the chat panel" title="Close (Ctrl+L)">${ICON.close}</button></div>
      <div class="dock-body">${chatBody(S.data, { docked: true })}</div>`;
    mountChat();
    if (refocus) {
      const input = $('#dock #chat-input');
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  }

  function toggleDock(force) {
    if (S.data?.demo) return toast('The chat works with your real data. Exit the demo to use it.');
    if (!S.data?.engine) {
      location.hash = '#assistant';
      return;
    }
    S.dock = force ?? !S.dock;
    writeStore('acc-dock', S.dock ? '1' : null);
    // The conversation loads a moment later and redraws the panel; keep the cursor in the message box through that.
    S.dockFocusUntil = S.dock ? Date.now() + 4000 : 0;
    if (S.dock && S.page === 'assistant') location.hash = '#dashboard';
    renderDock();
  }

  /** The AI chosen for the chat, there or in Settings. */
  async function pickEngine(el) {
    try {
      await useEngine(el.value);
    } catch (err) {
      toast(err.message, true);
    }
    renderPage();
    if (S.page !== 'assistant') renderDock();
  }

  const views = {
    assistant() {
      const d = S.data;
      if (d.demo) return `<div class="assistant-demo">${emptyBlock('The assistant works with your real data', 'Exit demo to chat about your tools and tasks.', '<button class="btn" data-action="toggle-demo">Exit demo</button>')}</div>`;
      if (!d.engine) return sending.blocked(d) || assistantSetup(d);
      return `<div class="chat-page">${chatBody(d)}</div>`;
    },
  };

  const after = {
    assistant() {
      mountChat();
    },
  };

  const forms = {
    async 'rename-thread'(fd, form) {
      const r = await api(`/api/assistant/threads/${form.dataset.id}`, { method: 'PATCH', body: { title: fd.title } });
      if (S.chat.thread?.id === r.id) S.chat.thread.title = r.title;
      const entry = S.chat.threads.find((x) => x.id === r.id);
      if (entry) entry.title = r.title;
      closeModal();
      toast('Conversation renamed');
      renderChat();
    },
  };

  const actions = {
    async 'ask-tool'(el) {
      await useEngine(el.dataset.engine, { quiet: true });
      askAssistant(el.dataset.prompt);
    },

    ask: (el) => askAssistant(el.dataset.prompt),
    'ask-here': (el) => sendChat(el.dataset.prompt),

    'new-chat'() {
      S.chat.thread = null;
      S.chat.draft = '';
      S.chat.files = [];
      if ($('#chat-input')) $('#chat-input').value = ''; // the side panel keeps what's typed across a redraw
      renderChat();
      $('#chat-input')?.focus();
    },
    'delete-chat'(el) {
      el.closest('.chat-bar').innerHTML = `<span class="muted small grow">Delete “${esc(S.chat.thread.title)}”? This can’t be undone.</span>
        <button class="btn danger" data-action="confirm-delete-chat">Delete</button><button class="btn ghost" data-action="cancel-delete-chat">Cancel</button>`;
    },
    'cancel-delete-chat': () => renderChat(),
    async 'confirm-delete-chat'() {
      const id = S.chat.thread.id;
      await api(`/api/assistant/threads/${id}`, { method: 'DELETE' });
      S.chat.threads = S.chat.threads.filter((t) => t.id !== id);
      S.chat.thread = null;
      toast('Conversation deleted');
      renderChat();
    },
    'ask-again': (el) => sendChat('', { again: el.dataset.engine }),
    async 'pin-chat'() {
      const th = S.chat.thread;
      if (!th) return;
      const r = await api(`/api/assistant/threads/${th.id}`, { method: 'PATCH', body: { pinned: !th.pinned } });
      th.pinned = r.pinned;
      const entry = S.chat.threads.find((x) => x.id === r.id);
      if (entry) entry.pinned = r.pinned;
      S.palThreads = null;
      S.chat.draft = $('#chat-input')?.value ?? S.chat.draft;
      renderChat();
      $('[data-action="pin-chat"]')?.focus();
      toast(r.pinned ? 'Pinned. It’s listed first and never cleaned up.' : 'Unpinned');
    },
    async 'stop-chat'() {
      if (S.chat.thread) await api(`/api/assistant/threads/${S.chat.thread.id}/stop`, { method: 'POST' });
    },
    async 'copy-reply'(el) {
      const it = S.chat.thread?.items?.[Number(el.dataset.index)];
      if (!it?.text) return;
      try {
        await navigator.clipboard.writeText(it.text);
        el.classList.add('done');
        setTimeout(() => el.isConnected && el.classList.remove('done'), 1500);
      } catch {
        toast('Couldn’t copy. Select the text and press Ctrl+C.', true);
      }
    },

    async 'map-chat'(el) {
      await useEngine(el.dataset.engine);
      location.hash = '#assistant';
    },

    'toggle-dock'() {
      toggleDock();
    },
    /** Good or Not good on a chat reply; pressing the one already chosen clears it. Not good then asks why (optional). */
    async 'rate-reply'(el) {
      const th = S.chat.thread;
      if (!th) return;
      const turn = Number(el.dataset.turn);
      const value = el.getAttribute('aria-pressed') === 'true' ? 0 : Number(el.dataset.value);
      const r = await api(`/api/assistant/threads/${th.id}/rate`, { method: 'POST', body: { turn, value } });
      if (S.chat.thread?.id !== th.id) return;
      S.chat.thread.ratings = r.ratings;
      S.chat.why = value === -1 ? turn : null;
      S.statsAt = 0;
      renderMsgs();
      $(`#msgs [data-action="rate-reply"][data-turn="${turn}"][data-value="${el.dataset.value}"]`)?.focus();
      toast(value === 1 ? 'Thanks. Automatic takes your rating into account for this kind of request.' : value === -1 ? 'Noted. You can say why, if you like.' : 'Rating cleared');
    },
    async 'reply-reason'(el) {
      const th = S.chat.thread;
      if (!th) return;
      const turn = Number(el.dataset.turn);
      const reason = el.getAttribute('aria-pressed') === 'true' ? null : el.dataset.reason;
      const r = await api(`/api/assistant/threads/${th.id}/rate`, { method: 'POST', body: { turn, value: -1, reason } });
      if (S.chat.thread?.id !== th.id) return;
      S.chat.thread.ratings = r.ratings;
      S.statsAt = 0;
      renderMsgs();
      $(`#msgs [data-action="reply-reason"][data-turn="${turn}"][data-reason="${el.dataset.reason}"]`)?.focus();
      toast(reason ? `Noted: ${RATE_REASONS[reason]}` : 'Reason taken back');
    },
    'open-conversation': (el) => openConversation(el.dataset.id),
    'rename-chat'() {
      const th = S.chat.thread;
      if (!th) return;
      openPanel('Rename conversation', `<form class="form" data-form="rename-thread" data-id="${th.id}">
        <div class="field"><label for="rn-title">Name</label><input class="input" id="rn-title" name="title" maxlength="80" required value="${esc(th.title)}" autocomplete="off"></div>
        <div class="form-actions"><button class="btn primary" type="submit">Save name</button><button class="btn ghost" type="button" data-action="close">Cancel</button></div>
        <div class="error-text" data-error></div></form>`, { center: true });
      $('#rn-title')?.select();
    },
    'save-chat'() {
      const th = S.chat.thread;
      if (!th?.items?.length) return;
      const slug = fileSlug(th.title, 'conversation');
      saveFile(`${slug}.md`, chatMarkdown(th), 'text/markdown');
    },
  };

  return {
    askAssistant, chatOnScreen, dockShown, openConversation, openThread, pickEngine, renderChat, renderDock, renderMsgs,
    sendChat, toggleDock, useEngine, views, after, forms, actions,
  };
}

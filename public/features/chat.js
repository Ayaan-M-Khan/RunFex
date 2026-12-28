/**
 * The chat's extras: text files attached to a message, and asking another AI the same message. app.js owns the chat
 * itself and passes its helpers in. The file rules here mirror server/attachments.js, which checks everything again;
 * they run first so a file with a password in it never leaves the window.
 */
export const LIMITS = { count: 4, each: 40 * 1024, total: 100 * 1024, name: 120, packed: 210_000 };

const NOT_TEXT = /\.(pdf|docx?|xlsx?|xlsm|pptx?|od[tsp]|rtf|zip|gz|tgz|bz2|xz|7z|rar|tar|jar|png|jpe?g|gif|webp|bmp|ico|heic|tiff?|psd|mp[34]|m4a|wav|ogg|flac|mov|avi|mkv|webm|exe|dll|msi|so|dylib|bin|dmg|iso|class|pyc|wasm|woff2?|ttf|otf|db|sqlite3?|parquet)$/i;
const NOT_TEXT_CHARS = /[\x00-\x07\x0e-\x1a\x1c-\x1f\x7f]/;
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY( BLOCK)?-----(\s|\\[rn])/;

/** The same names as isSecretFile in server/changes.js. */
export function looksSecret(file) {
  const name = file.toLowerCase();
  return /^\.env(\.|$)/.test(name) || ['.npmrc', '.pypirc', '.netrc', '.git-credentials', '.htpasswd'].includes(name)
    || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name) || /\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc|ppk)$/.test(name)
    || !/\.(css|scss|less)$/.test(name) && /(^|[._-])(secrets?|credentials?|passwords?|passwd|tokens?)([._-]|$)/.test(name);
}

const utf8 = (s) => new TextEncoder().encode(s).length;
export const fileSize = (n) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);

/** Why a file can't be attached from its name alone, or null. Checked before the file is read. */
export function refuseName(name) {
  if (!name || name.length > LIMITS.name || /[\\/]/.test(name) || /^\.+$/.test(name) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(name)) return `A file’s name must be plain text of up to ${LIMITS.name} characters.`;
  if (looksSecret(name)) return `“${name}” wasn’t attached: files like this often hold passwords or keys.`;
  if (NOT_TEXT.test(name)) return `“${name}” isn’t a text file. Attach code, Markdown, CSV, JSON or logs.`;
  return null;
}

/** A file's bytes as text (UTF-8, or the UTF-16 some Windows programs write), or null when it isn't text. */
export function decodeText(buf) {
  const b = new Uint8Array(buf);
  const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    const text = new TextDecoder(enc, { fatal: true }).decode(b);
    return NOT_TEXT_CHARS.test(text) ? null : text;
  } catch {
    return null;
  }
}

/** Why a read file can't join the ones already attached, or null. */
export function refuseText(name, text, files) {
  if (text == null) return `“${name}” isn’t a text file. Attach code, Markdown, CSV, JSON or logs.`;
  if (!text.trim()) return `“${name}” is empty.`;
  if (PRIVATE_KEY.test(text)) return `“${name}” wasn’t attached: it holds a private key.`;
  if (utf8(text) > LIMITS.each) return `“${name}” is over ${LIMITS.each / 1024} KB. Attach the part that matters.`;
  if (utf8(text) + files.reduce((n, f) => n + f.size, 0) > LIMITS.total) return `“${name}” would put this message over ${LIMITS.total / 1024} KB of files.`;
  // What counts for the request is the text escaped as JSON, where quotes, line breaks and escape codes take more room.
  if (utf8(JSON.stringify([...files, { name, text }])) > LIMITS.packed) return `“${name}” has too many special characters to send with this message.`;
  return null;
}

const CLIP = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 7.2l-5.6 5.6a3.4 3.4 0 0 1-4.8-4.8l5.8-5.8a2.3 2.3 0 0 1 3.2 3.2l-5.7 5.7a1.1 1.1 0 0 1-1.6-1.6l5.1-5.1"/></svg>';

export function chatExtras({ S, $, esc, ICON, toast, engineLogo, engineById, renderMsgs, company, onFiles }) {
  const files = () => S.chat.files ?? [];
  const engines = () => (S.data?.engines ?? []).filter((e) => e.ready);
  const engineName = (id) => S.data?.engines?.find((e) => e.id === id)?.label ?? 'Another AI';

  const chip = (f, i = null) => `<span class="file-chip" title="${esc(f.name)}">${ICON.file}<span class="ellipsis">${esc(f.name)}</span><span class="faint">${fileSize(f.size)}</span>${
    i == null ? '' : `<button type="button" data-action="detach-file" data-index="${i}" aria-label="Remove ${esc(f.name)}" title="Remove">${ICON.x}</button>`}</span>`;
  const chips = () => files().map(chip).join('');

  function redrawFiles() {
    const row = $('#chat-files');
    if (!row) return;
    row.innerHTML = chips();
    row.hidden = !files().length;
    onFiles();
  }

  /** Reads files you picked, dropped or pasted, and attaches the ones that are text. Says why for each that isn't. */
  async function add(list) {
    const problems = [];
    for (const f of list) {
      if (files().length >= LIMITS.count) {
        problems.push(`Attach up to ${LIMITS.count} files to a message.`);
        break;
      }
      const name = f.name.trim();
      let why = refuseName(name);
      // UTF-16 takes two bytes a character, so a file can shrink when it's read; past twice the limit it can't fit.
      if (!why && f.size > LIMITS.each * 2 + 2) why = `“${name}” is over ${LIMITS.each / 1024} KB. Attach the part that matters.`;
      if (!why) {
        let text = null;
        try {
          text = decodeText(await f.arrayBuffer());
        } catch {
          why = `“${name}” couldn’t be read. If it’s a folder, attach the files in it.`;
        }
        // Checked against the files attached by now: another batch may have been read meanwhile.
        why ??= files().length >= LIMITS.count ? `Attach up to ${LIMITS.count} files to a message.` : refuseText(name, text, files());
        if (!why && !files().some((x) => x.name === name && x.text === text)) S.chat.files = [...files(), { name, size: utf8(text), text }];
      }
      if (why) problems.push(why);
    }
    redrawFiles();
    if (problems.length) toast([...new Set(problems)].join(' '), true);
    $('#chat-input')?.focus();
  }

  const carriesFiles = (dt) => [...(dt?.types ?? [])].includes('Files');
  const zone = (e) => (carriesFiles(e.dataTransfer) && $('#chat-form') ? e.target.closest?.('.chat-page, #dock') : null);
  const mark = (on) => $('#chat-form')?.classList.toggle('drop-here', on);

  /** Drag and drop onto the chat, and pasting files into it. Listens once for the whole page. */
  function listen() {
    document.addEventListener('dragover', (e) => {
      const over = zone(e);
      mark(Boolean(over));
      if (!over) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget) mark(false);
    });
    document.addEventListener('drop', (e) => {
      mark(false);
      if (!zone(e)) return;
      e.preventDefault();
      add([...e.dataTransfer.files]);
    });
    document.addEventListener('paste', (e) => {
      if (e.target.id !== 'chat-input') return;
      const got = [...(e.clipboardData?.files ?? [])];
      // Office apps put a picture of the text beside the text: then the text is what you meant.
      if (!got.length || e.clipboardData.getData('text/plain')) return;
      e.preventDefault();
      add(got);
    });
  }

  /** The latest reply's position in the list, when another ready AI could answer the same message; else -1. */
  function askable(items) {
    if (S.chat.streaming || S.data?.demo || engines().length < 2) return -1;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].role === 'user') return -1;
      if (items[i].role === 'assistant' && items[i].turn != null) return others(items).length ? i : -1;
    }
    return -1;
  }

  /** The ready AIs that haven't answered the last message yet. */
  function others(items) {
    const done = new Set();
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].role === 'assistant' && items[i].turn != null) done.add(items[i].engine);
      if (items[i].role === 'user' && !items[i].again) break;
    }
    return engines().filter((e) => !done.has(e.id));
  }

  return {
    add,
    listen,
    redrawFiles,
    askable,
    /** Files on a message you sent. */
    sentFiles: (it) => (it.files?.length ? `<div class="sent-files">${it.files.map((f) => chip(f)).join('')}</div>` : ''),
    composerFiles: () => `<div class="composer-files" id="chat-files" role="group" aria-label="Attached files" ${files().length ? '' : 'hidden'}>${chips()}</div>`,
    clipButton: () => `<button class="btn icon-btn ghost" type="button" data-action="attach-files" aria-label="Attach text files" title="Attach text files: code, Markdown, CSV, JSON or logs">${CLIP}</button>
        <input type="file" id="chat-file-input" data-action-change="chat-files" multiple hidden>`,
    /** Where the same message went to another AI: one quiet line instead of your message again. */
    againLine: (it) => `<div class="route-note">${engineById(it.again, engineName(it.again))}<span>Same message, asked <b>${esc(engineName(it.again))}</b></span></div>`,
    /** Who wrote a reply, in words, when a message has answers from more than one AI. */
    byline(items, i, label) {
      let from = i;
      while (from >= 0 && items[from].role !== 'user') from -= 1;
      const next = items.slice(i + 1).find((x) => x.role === 'user');
      return label && (items[from]?.again || next?.again) ? `<div class="reply-by">${esc(label)}</div>` : '';
    },
    againRow(items) {
      const open = Boolean(S.chat.againOpen);
      return `<div class="again-row"><button type="button" class="btn small ghost" data-action="again-menu" aria-expanded="${open}">Ask another AI</button>${open
        ? `<span class="again-list" role="group" aria-label="Which AI should answer the same message">${others(items).map((e) => `<button type="button" class="chip" data-action="ask-again" data-engine="${esc(e.id)}" title="${esc(`Sends your message, its files and the chat so far to ${company(e.id)}`)}">${engineLogo(e, 'xs')}${esc(e.label)} <span class="faint">${esc(company(e.id))}</span></button>`).join('')}</span>` : ''}</div>`;
    },
    /** For chatMarkdown: the files on a message, by name only. */
    markdownFiles: (it) => (it.files?.length ? [`*Attached: ${it.files.map((f) => `${f.name} (${fileSize(f.size)})`).join(', ')}*`, ''] : []),
    engineName,
    actions: {
      'attach-files': () => $('#chat-file-input')?.click(),
      'detach-file'(el) {
        S.chat.files = files().filter((_, i) => i !== Number(el.dataset.index));
        redrawFiles();
        ($('#chat-files [data-action="detach-file"]') ?? $('#chat-input'))?.focus();
      },
      'again-menu'() {
        S.chat.againOpen = !S.chat.againOpen;
        renderMsgs();
        const row = $('.again-row');
        row?.scrollIntoView({ block: 'nearest' });
        row?.querySelector(S.chat.againOpen ? '.chip' : 'button')?.focus();
      },
    },
  };
}

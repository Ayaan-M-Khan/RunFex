/**
 * Creating the account, signing in, and signing in with Google. What you can change about it once you’re in is in
 * features/security.js.
 */
import { $, toast } from '../core/dom.js';
import { esc } from '../core/format.js';
import { EYE, GOOGLE_G, ICON } from '../core/icons.js';
import { readStore, writeStore } from '../core/store.js';
import { forgetPersonal } from './stored.js';

/** The username last signed in here, so the next sign-in only asks for the password. Kept on this computer only. */
export const LAST_USER = 'acc-last-user';

/** How strong a new password looks, 0–4, from its length and variety. The server's rules decide. */
function passwordScore(pw, username = '') {
  if (!pw) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((r) => r.test(pw)).length;
  let score = pw.length >= 20 ? 3 : pw.length >= 16 ? 2 : pw.length >= 12 ? 1 : 0;
  if (score && kinds >= 3) score += 1;
  if (username && pw.toLowerCase().includes(username.toLowerCase())) score = Math.min(score, 1);
  if (new Set(pw).size < 6) score = 0;
  return Math.min(4, score);
}
const SCORE_LABEL = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

export function createSignIn({ S, api, closeModal, about, boot, closePalette, refresh }) {
  async function showAuth(view = null, message = '') {
    refresh.forget();
    closeModal();
    if (S.pal) closePalette({ restore: false });
    stopGoogleFlow();
    document.body.classList.remove('dock-open');
    clearTimeout(S.timer);
    S.mapInst?.destroy();
    S.mapInst = null;
    const st = await fetch('/api/auth/status').then((r) => r.json()).catch(() => ({ setupRequired: false }));
    if (S.googleFlow) {
      if ($('.si-wait')) return; // Continue with Google was pressed meanwhile: that attempt goes on, not this older step
      stopGoogleFlow();
    }
    S.desktop = Boolean(st.desktop);
    S.auth = {
      setup: Boolean(st.setupRequired), google: Boolean(st.google), googleReason: st.google_reason ?? null, googleOnly: Boolean(st.google_only), version: st.version ?? '',
      view: view ?? (st.setupRequired ? 'welcome' : 'login'), challenge: null, message,
    };
    renderAuth();
  }
  /** Another step of signing in, with a reason to show when something went wrong. */
  function go(view, message = '', more = {}) {
    S.auth = { ...S.auth, view, message, ...more };
    renderAuth();
  }
  const firstStep = () => (S.auth.setup ? 'welcome' : 'login');

  const googleButton = () => `<button type="button" class="si-btn google" data-action="google-signin">${GOOGLE_G}<span>Continue with Google</span></button>`;
  const or = '<div class="si-or" role="separator"><span>or</span></div>';
  const errorBox = (a) => `<div class="si-error" data-error role="alert">${esc(a.message ?? '')}</div>`;
  const remember = '<label class="si-check"><input type="checkbox" name="remember" id="f-remember" value="1"><span>Keep me signed in on this computer for 30 days</span></label>';
  const passField = (id, label, auto, extra = 'required') => `<div class="si-field"><label for="${id}">${label}</label>
      <div class="si-pass"><input class="si-input" id="${id}" name="${id === 'f-pass2' ? 'confirm' : 'password'}" type="password" autocomplete="${auto}" maxlength="200" ${extra}>
        <button type="button" class="si-eye" data-action="toggle-pass" data-target="${id}" aria-label="Show password" aria-pressed="false" title="Show password">${EYE}</button></div></div>`;
  /** A new password, twice, with how strong it looks. `required` is an attribute, or '' while it's optional. */
  const newPassword = (required) => `<div class="si-two">${passField('f-pass', 'Password', 'new-password', `minlength="12" aria-describedby="pw-rules" ${required}`)}${passField('f-pass2', 'Confirm password', 'new-password', required)}</div>
        <div class="si-meter" aria-hidden="true"><i id="pw-bar"></i></div>
        <ul class="si-rules" id="pw-rules"><li data-rule="len">At least 12 characters</li><li data-rule="mix">A mix of letters, numbers or symbols</li><li data-rule="user">Doesn’t contain your username</li></ul>`;
  const usernameField = (value = '') => `<div class="si-field"><label for="f-user">Username</label><input class="si-input" id="f-user" name="username" autocomplete="username" required autocapitalize="off" spellcheck="false" maxlength="64" value="${esc(value)}"></div>`;
  /** The desktop app knows its setup code; a server prints it, and you type it in. */
  const setupCode = () => {
    const preset = new URLSearchParams(location.search).get('setup');
    if (preset) return `<input type="hidden" id="f-code" name="setupCode" value="${esc(preset)}">`;
    return `<div class="si-field"><label for="f-code">Setup code</label><input class="si-input" id="f-code" name="setupCode" autocomplete="one-time-code" required spellcheck="false" value="${esc(S.auth.code ?? '')}"><span class="si-help">Printed in the server console when it started.</span></div>`;
  };

  /** What each step of signing in shows. */
  const steps = {
    welcome: (a) => `<div class="si-form">
        <h1>Welcome to RunFex</h1>
        <p class="si-lead">Manage your AI tools, automate your workflows, and stay in control of your projects.</p>
        ${setupCode()}
        ${a.google ? `${googleButton()}${or}` : ''}
        <button type="button" class="si-btn${a.google ? '' : ' primary'}" data-action="auth-local">${a.google ? 'Continue with a local account' : 'Create a local account'}</button>
        ${errorBox(a)}
        <p class="si-fine">Your workspace is stored on this computer by default. You choose which services to connect.${a.google ? ' Google only tells RunFex who you are: your name, email and picture. It gets nothing from your workspace.' : ''}</p>
        ${!a.google && a.googleReason ? `<p class="si-fine">${esc(a.googleReason)} Everything else works the same.</p>` : ''}
      </div>`,
    setup: (a) => `<form class="si-form" data-form="setup" autocomplete="on">
        <h1>Create your account</h1>
        <p class="si-lead">The only account for RunFex on this computer. It works without the internet.</p>
        ${usernameField()}
        ${newPassword('required')}
        ${setupCode()}
        ${remember}
        <button class="si-btn primary" type="submit">Create account</button>
        ${errorBox(a)}
        <p class="si-fine">RunFex keeps its database on the computer it runs on, and has no analytics or advertising of its own. What you ask an AI goes to its provider, under your own account and its policies. Before anything is sent, RunFex shows what goes where. Privacy &amp; data lists what’s sent and where.</p>
        <details class="si-more"><summary>Moving from another computer?</summary><p>Create your account here first, then bring your data over from your Cloud Runner. RunFex shows you how once you’re in.</p></details>
        <button type="button" class="si-link" data-action="auth-back">Back</button>
      </form>`,
    'google-register': (a) => `<form class="si-form" data-form="google-register" autocomplete="on">
        <div class="si-step">Google confirmed ${esc(a.who.email)}</div>
        <h1>Finish setting up</h1>
        <p class="si-lead">This makes a new, empty workspace on this computer. Your Google account doesn’t bring work over from another one.</p>
        <div class="si-field"><label for="f-name">Your name</label><input class="si-input" id="f-name" name="display_name" autocomplete="name" maxlength="60" value="${esc(a.who.name ?? '')}"></div>
        ${a.who.picture ? '<label class="si-check"><input type="checkbox" name="use_picture" value="1"><span>Use my Google picture, kept on this computer</span></label>' : ''}
        <label class="si-check"><input type="checkbox" name="with_password" value="1" data-action-change="auth-with-password"><span>Also set a password (recommended)</span></label>
        <div class="si-extra" id="si-extra" hidden>${usernameField(a.who.username)}${newPassword('')}</div>
        <p class="si-note"><span><b>If you lose access to your Google account,</b> a password is the only other way in. RunFex can’t reset either for you. You can also add one later in Sign-in &amp; security.</span></p>
        ${remember}
        <button class="si-btn primary" type="submit">Start using RunFex</button>
        ${errorBox(a)}
        <button type="button" class="si-link" data-action="google-cancel">Use another way to sign in</button>
      </form>`,
    verify: (a) => `<form class="si-form" data-form="verify" autocomplete="off">
        <div class="si-step">Two-step verification</div>
        <h1>Enter your code</h1>
        <p class="si-lead">Open your authenticator app and enter the 6-digit code for RunFex.</p>
        <div class="si-field"><label for="f-code2">Verification code</label><input class="si-input si-code" id="f-code2" name="code" inputmode="text" autocomplete="one-time-code" required maxlength="16" spellcheck="false" placeholder="123 456"></div>
        <button class="si-btn primary" type="submit">Verify and sign in</button>
        ${errorBox(a)}
        <p class="si-fine">Lost your phone? Enter one of your recovery codes, like 7KQ4-M2XP-R9TB, instead. Each works once.</p>
        <button type="button" class="si-link" data-action="auth-back">Use a different account</button>
      </form>`,
    'google-wait': (a) => `<div class="si-form">
        <h1>Complete sign-in in your browser</h1>
        <p class="si-lead">Return to RunFex after selecting your Google account.</p>
        <div class="si-wait" role="status"><span class="spin"></span><span>Waiting for Google…</span></div>
        ${errorBox(a)}
        <div class="si-two"><button type="button" class="si-btn" data-action="google-reopen">Open browser again</button><button type="button" class="si-btn" data-action="google-copy">Copy link</button></div>
        <div class="si-row si-between"><button type="button" class="si-link" data-action="google-cancel">Use another sign-in method</button><button type="button" class="si-link" data-action="google-cancel">Cancel</button></div>
        <p class="si-fine">Google’s page opens in your own browser, never inside RunFex, so RunFex doesn’t see your Google password.</p>
      </div>`,
    'google-failed': (a) => `<div class="si-form">
        <h1>Google sign-in didn’t finish</h1>
        ${errorBox(a)}
        <button type="button" class="si-btn primary" data-action="google-signin">Try again</button>
        <button type="button" class="si-btn" data-action="auth-back">Use another sign-in method</button>
      </div>`,
    login(a) {
      // Signed in here before: just the password, with your name to show whose account it is.
      const known = readStore(LAST_USER);
      const card = known ? `<div class="si-who"><span class="si-avatar" aria-hidden="true">${esc([...known][0] ?? '')}</span><span class="si-who-name"><b>${esc(known)}</b><span>Your RunFex account on this computer</span></span>${a.googleOnly ? '' : '<button type="button" class="si-link" data-action="auth-other-user">Not you?</button>'}</div>` : '';
      const title = `${known ? '<div class="si-step">Welcome back</div>' : ''}<h1>Sign in</h1>`;
      if (a.googleOnly) {
        return `<div class="si-form">
        ${title}
        ${card || '<p class="si-lead">The account on this computer signs in with Google.</p>'}
        ${a.google ? `${remember}${googleButton()}` : `<p class="si-note"><span><b>This account signs in with Google, which isn’t available now.</b> ${esc(a.googleReason ?? '')} Your data stays where it is. Go back to the version you signed in with, or install a release whose notes say it has Google sign-in.</span></p>`}
        ${errorBox(a)}
        <p class="si-fine">This account has no password. Once you’re in, you can add one in Sign-in &amp; security, and then sign in without the internet too.</p>
      </div>`;
      }
      return `<form class="si-form" data-form="login" autocomplete="on">
        ${title}
        ${known ? `${card}<input id="f-user" name="username" autocomplete="username" value="${esc(known)}" hidden>` : `<p class="si-lead">Use your RunFex account on this computer.</p>${usernameField()}`}
        ${passField('f-pass', 'Password', 'current-password')}
        <div class="si-caps" id="caps" hidden>Caps Lock is on</div>
        ${remember}
        <button class="si-btn primary" type="submit">Sign in</button>
        ${errorBox(a)}
        ${a.google ? `${or}${googleButton()}` : ''}
        <p class="si-fine">Forgot your password? ${a.google ? 'Continue with Google, then set a new one in Sign-in &amp; security.' : `There’s no email reset, because your account exists only in this copy of RunFex.${a.googleReason ? '' : ' Once signed in, link a Google account in Sign-in &amp; security, and you can use it to set a new password if you forget this one.'}`}</p>
      </form>`;
    },
  };

  function renderAuth() {
    const a = S.auth;
    $('#root').innerHTML = `<div class="si">
      <div class="si-shell${a.view === 'setup' || a.view === 'google-register' ? ' wide' : ''}">
        <div class="si-brand"><div class="si-mark" aria-hidden="true">${ICON.brand}</div><div class="si-name">RunFex</div></div>
        <main class="si-main">${steps[a.view](a)}</main>
        <p class="si-foot">${a.version ? `Version ${esc(a.version)} · ` : ''}Not affiliated with the AI companies whose tools it shows.</p>
        ${about.signInLinks()}
      </div></div>`;
    // The first field there is to fill in, else the first button.
    const field = [...document.querySelectorAll('.si-main .si-input')].find((el) => !el.hidden && !el.closest('[hidden]'));
    (field ?? $('.si-main button'))?.focus();
  }

  const NOT_OPENED = 'Your browser didn’t open. Copy the link, and open it in a browser on this computer.';
  /** Opens Google's page in your browser. Resolves false when the desktop app couldn't start one. */
  async function openGoogle(g) {
    if (S.desktop) return api('/api/auth/google/open', { method: 'POST', body: { flow: g.flow } }).then((r) => r.opened, () => false);
    window.open(g.url, '_blank', 'noopener');
    return true;
  }

  const cancelOnServer = (flow) => api('/api/auth/google/cancel', { method: 'POST', body: { flow } }).catch(() => {});
  let attempts = 0;

  /**
   * Opens Google's sign-in page in the browser and waits for the result, for making an account, signing in, linking and
   * confirming it's you. One at a time: a new attempt ends the last.
   *
   * The attempt is S.googleFlow, with its own id, from before the first request is sent until it ends. Cancelling, or a
   * newer attempt, takes its place at once; anything that still arrives for the old one is dropped, an error too. Its
   * page isn't opened, onDone isn't called, and a sign-in the server had started for it is ended there.
   */
  async function googleFlow(path, body, onDone) {
    stopGoogleFlow();
    const g = { id: ++attempts, flow: null, url: null };
    S.googleFlow = g;
    const over = () => S.googleFlow?.id !== g.id;
    let r;
    try {
      r = await api(path, { method: 'POST', body, dropped: over });
    } catch (err) {
      if (over()) return;
      S.googleFlow = null;
      throw err;
    }
    if (over()) {
      await cancelOnServer(r.flow);
      return;
    }
    Object.assign(g, { flow: r.flow, url: r.url, started: Date.now() });
    const tick = async () => {
      if (over()) return;
      if (Date.now() - g.started > 10 * 60_000) {
        S.googleFlow = null;
        return onDone({ status: 'expired' });
      }
      let p;
      try {
        p = await api('/api/auth/google/poll', { method: 'POST', body: { flow: g.flow } });
      } catch {
        if (!over()) g.timer = setTimeout(tick, 3000);
        return;
      }
      if (over()) return;
      if (p.status === 'pending') {
        g.timer = setTimeout(tick, 1500);
        return;
      }
      if (p.status !== 'register') S.googleFlow = null; // a new account needs it until its form is sent
      onDone(p);
    };
    g.timer = setTimeout(tick, 1500);
    if (await openGoogle(g) || over()) return;
    const box = S.auth?.view === 'google-wait' && $('.si-error');
    if (box) box.textContent = NOT_OPENED;
    else toast('Your browser didn’t open. Set a default browser in Windows, then try again.', true);
  }
  /** Ends the attempt under way, if any. Resolves once the server has ended it too. */
  async function stopGoogleFlow() {
    const g = S.googleFlow;
    if (!g) return;
    clearTimeout(g.timer);
    S.googleFlow = null;
    // Still being started: the server's key for it isn't here yet, so googleFlow ends it when the answer comes.
    if (g.flow) await cancelOnServer(g.flow);
  }

  /** The strength bar and rule ticks under a new password. */
  function updatePasswordRules(form) {
    const pw = form.querySelector('#f-pass, #cp-next')?.value ?? '';
    const user = form.querySelector('#f-user')?.value ?? S.user?.username ?? '';
    const score = passwordScore(pw, user);
    const bar = form.querySelector('#pw-bar, #cp-bar');
    if (bar) {
      bar.style.width = `${pw ? Math.max(8, score * 25) : 0}%`;
      bar.dataset.score = String(score);
      bar.parentElement.title = pw ? SCORE_LABEL[score] : '';
    }
    const rules = { len: pw.length >= 12, mix: [/[a-z]/i, /\d/, /[^\w\s]/].filter((r) => r.test(pw)).length >= 2, user: !user || !pw.toLowerCase().includes(user.toLowerCase()) };
    for (const li of form.querySelectorAll('[data-rule]')) li.classList.toggle('ok', Boolean(pw) && rules[li.dataset.rule]);
  }

  /** The box that shows the password fields on a first run with Google. True when it was this one. */
  function change(el) {
    if (el.dataset.actionChange !== 'auth-with-password') return false;
    $('#si-extra').hidden = !el.checked;
    for (const i of document.querySelectorAll('#si-extra input')) i.required = el.checked;
    if (el.checked) $('#f-pass').focus();
    return true;
  }

  const forms = {
    async setup(fd) {
      if (fd.password !== fd.confirm) throw new Error('The two passwords don’t match.');
      await api('/api/auth/setup', { method: 'POST', body: { username: fd.username, password: fd.password, setupCode: fd.setupCode, remember: fd.remember === '1' } });
      await boot();
    },
    async 'google-register'(fd) {
      const password = fd.with_password === '1' ? fd.password : undefined;
      if (password && password !== fd.confirm) throw new Error('The two passwords don’t match.');
      const g = S.googleFlow;
      try {
        await api('/api/auth/google/register', { method: 'POST', body: { flow: g?.flow, display_name: fd.display_name, username: password && fd.username, password, use_picture: fd.use_picture === '1', remember: fd.remember === '1' } });
      } catch (err) {
        if (S.googleFlow !== g) return; // cancelled meanwhile
        if (err.status === 401) return go('google-failed', err.message);
        if (err.status === 409) return showAuth('login', err.message);
        throw err;
      }
      // The account is made, even if you pressed cancel as it was. Another attempt begun since has nothing left to do.
      if (S.googleFlow !== g) stopGoogleFlow();
      S.googleFlow = null;
      await boot();
    },
    async login(fd) {
      const r = await api('/api/auth/login', { method: 'POST', body: { username: fd.username, password: fd.password, remember: fd.remember === '1' } });
      if (r.twoFactor) {
        S.auth = { ...S.auth, view: 'verify', challenge: r.challenge, message: '' };
        return renderAuth();
      }
      await boot();
    },
    async verify(fd) {
      try {
        const r = await api('/api/auth/login/verify', { method: 'POST', body: { challenge: S.auth.challenge, code: fd.code } });
        await boot();
        if (r.recovery) toast('You signed in with a recovery code. It can’t be used again; make new ones in Sign-in & security if you’re running low.');
      } catch (err) {
        if (/Sign in again/.test(err.message)) return showAuth('login', err.message);
        throw err;
      }
    },
  };

  const actions = {
    'toggle-pass'(el) {
      const input = document.getElementById(el.dataset.target);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      el.setAttribute('aria-pressed', String(show));
      el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      input.focus();
    },
    'auth-back'() {
      showAuth();
    },
    'auth-local'() {
      go('setup', '', { code: $('#f-code')?.value });
    },
    'auth-other-user'() {
      writeStore(LAST_USER, null);
      go('login');
    },
    async 'google-signin'() {
      const field = $('#f-code');
      if (field && !field.value.trim()) {
        $('[data-error]').textContent = 'Enter the setup code from the server console first.';
        return field.focus();
      }
      const code = field?.value ?? S.auth.code;
      const keep = $('#f-remember')?.checked ?? S.auth.keep ?? false;
      go('google-wait', '', { code, keep });
      try {
        await googleFlow('/api/auth/google/start', { remember: keep, setupCode: code }, (p) => {
          if (p.status === 'done') return boot();
          if (p.status === 'two_factor') return go('verify', '', { challenge: p.challenge });
          if (p.status === 'register') return go('google-register', '', { who: p });
          go('google-failed', p.status === 'expired' ? 'Google sign-in took too long.' : p.error ?? 'Something went wrong.');
        });
      } catch (err) {
        go(firstStep(), err.message);
      }
    },
    async 'google-reopen'() {
      const g = S.googleFlow;
      if (!g?.url) return;
      const ok = await openGoogle(g);
      if (S.googleFlow === g && S.auth.view === 'google-wait') $('.si-error').textContent = ok ? '' : NOT_OPENED;
    },
    async 'google-copy'() {
      if (!S.googleFlow?.url) return;
      await navigator.clipboard.writeText(S.googleFlow.url);
      toast('Link copied. Open it in a browser on this computer.');
    },
    'google-cancel'() {
      stopGoogleFlow();
      go(firstStep());
    },

    async logout() {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      S.user = null;
      S.data = null;
      forgetPersonal(); // which projects were open and what you typed in the command bar
      S.prompts = null;
      S.projectOpen = null;
      S.projects = null;
      await showAuth();
    },
  };

  return { googleFlow, showAuth, stopGoogleFlow, updatePasswordRules, change, forms, actions };
}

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
    document.body.classList.remove('dock-open');
    clearTimeout(S.timer);
    S.mapInst?.destroy();
    S.mapInst = null;
    const st = await fetch('/api/auth/status').then((r) => r.json()).catch(() => ({ setupRequired: false }));
    S.auth = { setup: Boolean(st.setupRequired), google: Boolean(st.google), version: st.version ?? '', view: view ?? (st.setupRequired ? 'setup' : 'login'), challenge: null, flow: null, message };
    renderAuth();
  }

  function renderAuth() {
    const a = S.auth;
    const preset = new URLSearchParams(location.search).get('setup');
    const passField = (id, label, auto, extra = '') => `<div class="si-field"><label for="${id}">${label}</label>
      <div class="si-pass"><input class="si-input" id="${id}" name="${id === 'f-pass' ? 'password' : id === 'f-pass2' ? 'confirm' : 'password'}" type="password" autocomplete="${auto}" required maxlength="200" ${extra}>
        <button type="button" class="si-eye" data-action="toggle-pass" data-target="${id}" aria-label="Show password" aria-pressed="false" title="Show password">${EYE}</button></div></div>`;
    const remember = `<label class="si-check"><input type="checkbox" name="remember" id="f-remember" value="1"><span>Keep me signed in on this computer for 30 days</span></label>`;
    const errorBox = `<div class="si-error" data-error role="alert">${esc(a.message ?? '')}</div>`;
    let main;
    if (a.view === 'setup') {
      main = `<form class="si-form" data-form="setup" autocomplete="on">
        <h1>Create your account</h1>
        <p class="si-lead">The only account for RunFex on this computer.</p>
        <div class="si-field"><label for="f-user">Username</label><input class="si-input" id="f-user" name="username" autocomplete="username" required autocapitalize="off" spellcheck="false" maxlength="64"></div>
        <div class="si-two">${passField('f-pass', 'Password', 'new-password', 'minlength="12" aria-describedby="pw-rules"')}${passField('f-pass2', 'Confirm password', 'new-password')}</div>
        <div class="si-meter" aria-hidden="true"><i id="pw-bar"></i></div>
        <ul class="si-rules" id="pw-rules"><li data-rule="len">At least 12 characters</li><li data-rule="mix">A mix of letters, numbers or symbols</li><li data-rule="user">Doesn’t contain your username</li></ul>
        ${preset ? `<input type="hidden" name="setupCode" value="${esc(preset)}">` : '<div class="si-field"><label for="f-code">Setup code</label><input class="si-input" id="f-code" name="setupCode" autocomplete="one-time-code" required spellcheck="false"><span class="si-help">Printed in the server console when it started.</span></div>'}
        ${remember}
        <button class="si-btn primary" type="submit">Create account</button>
        ${errorBox}
        <p class="si-fine">RunFex keeps its database on the computer it runs on, and has no analytics or advertising of its own. What you ask an AI goes to its provider, under your own account and its policies. Before anything is sent, RunFex shows what goes where. Privacy &amp; data lists what’s sent and where.</p>
        <details class="si-more"><summary>Moving from another computer?</summary><p>Create your account here first, then bring your data over from your Cloud Runner. RunFex shows you how once you’re in.</p></details>
      </form>`;
    } else if (a.view === 'verify') {
      main = `<form class="si-form" data-form="verify" autocomplete="off">
        <div class="si-step">Two-step verification</div>
        <h1>Enter your code</h1>
        <p class="si-lead">Open your authenticator app and enter the 6-digit code for RunFex.</p>
        <div class="si-field"><label for="f-code2">Verification code</label><input class="si-input si-code" id="f-code2" name="code" inputmode="text" autocomplete="one-time-code" required maxlength="16" spellcheck="false" placeholder="123 456"></div>
        <button class="si-btn primary" type="submit">Verify and sign in</button>
        ${errorBox}
        <p class="si-fine">Lost your phone? Enter one of your recovery codes, like 7KQ4-M2XP-R9TB, instead. Each works once.</p>
        <button type="button" class="si-link" data-action="auth-back">Use a different account</button>
      </form>`;
    } else if (a.view === 'google-wait') {
      main = `<div class="si-form">
        <div class="si-step">Sign in with Google</div>
        <h1>Continue in your browser</h1>
        <p class="si-lead">Google’s sign-in page opened in your web browser. Choose your account there; this window signs you in as soon as you’re done.</p>
        <div class="si-wait"><span class="spin"></span><span>Waiting for Google…</span></div>
        ${errorBox}
        <div class="si-row"><button type="button" class="si-btn" data-action="google-reopen">Open the page again</button><button type="button" class="si-link" data-action="google-cancel">Cancel</button></div>
        <p class="si-fine">Google doesn’t allow its sign-in page inside apps, so it opens in your browser. Nothing from your browser is shared with this app except the sign-in result.</p>
      </div>`;
    } else {
      // Signed in here before: just the password, with your name to show whose account it is.
      const known = readStore(LAST_USER);
      const who = known
        ? `<div class="si-who"><span class="si-avatar" aria-hidden="true">${esc([...known][0] ?? '')}</span><span class="si-who-name"><b>${esc(known)}</b><span>Your RunFex account on this computer</span></span><button type="button" class="si-link" data-action="auth-other-user">Not you?</button></div>
          <input id="f-user" name="username" autocomplete="username" value="${esc(known)}" hidden>`
        : `<p class="si-lead">Use your RunFex account on this computer.</p>
          <div class="si-field"><label for="f-user">Username</label><input class="si-input" id="f-user" name="username" autocomplete="username" required autocapitalize="off" spellcheck="false" maxlength="64"></div>`;
      main = `<form class="si-form" data-form="login" autocomplete="on">
        ${known ? '<div class="si-step">Welcome back</div>' : ''}
        <h1>Sign in</h1>
        ${who}
        ${passField('f-pass', 'Password', 'current-password')}
        <div class="si-caps" id="caps" hidden>Caps Lock is on</div>
        ${remember}
        <button class="si-btn primary" type="submit">Sign in</button>
        ${errorBox}
        ${a.google ? `<div class="si-or" role="separator"><span>or</span></div><button type="button" class="si-btn google" data-action="google-signin">${GOOGLE_G}<span>Continue with Google</span></button>` : ''}
        <p class="si-fine">Forgot your password? ${a.google ? 'Continue with Google, then set a new one in Sign-in &amp; security.' : 'There’s no email reset, because your account exists only in this copy of RunFex. Once signed in, link a Google account in Sign-in &amp; security, and you can use it to set a new password if you forget this one.'}</p>
      </form>`;
    }
    $('#root').innerHTML = `<div class="si">
      <div class="si-shell${a.view === 'setup' ? ' wide' : ''}">
        <div class="si-brand"><div class="si-mark" aria-hidden="true">${ICON.brand}</div><div class="si-name">RunFex</div></div>
        <main class="si-main">${main}</main>
        <p class="si-foot">${a.version ? `Version ${esc(a.version)} · ` : ''}Not affiliated with the AI companies whose tools it shows.</p>
        ${about.signInLinks()}
      </div></div>`;
    const first = a.view === 'login' && $('#f-user')?.hidden ? $('#f-pass') : $('#f-user') ?? $('#f-code2') ?? $('.si-main button');
    first?.focus();
  }

  /** Opens Google's sign-in page in the browser and waits for the result. */
  async function googleFlow(path, body, onDone) {
    const r = await api(path, { method: 'POST', body });
    S.googleFlow = { flow: r.flow, url: r.url, started: Date.now() };
    window.open(r.url, '_blank', 'noopener');
    const tick = async () => {
      const g = S.googleFlow;
      if (!g || g.flow !== r.flow) return;
      if (Date.now() - g.started > 10 * 60_000) {
        S.googleFlow = null;
        return onDone({ status: 'expired' });
      }
      try {
        const p = await api('/api/auth/google/poll', { method: 'POST', body: { flow: g.flow } });
        if (p.status === 'pending') {
          g.timer = setTimeout(tick, 1500);
          return;
        }
        S.googleFlow = null;
        onDone(p);
      } catch (err) {
        g.timer = setTimeout(tick, 3000);
      }
    };
    S.googleFlow.timer = setTimeout(tick, 1500);
  }
  function stopGoogleFlow() {
    const g = S.googleFlow;
    if (!g) return;
    clearTimeout(g.timer);
    S.googleFlow = null;
    api('/api/auth/google/cancel', { method: 'POST', body: { flow: g.flow } }).catch(() => {});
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

  const forms = {
    async setup(fd) {
      if (fd.password !== fd.confirm) throw new Error('The two passwords don’t match.');
      await api('/api/auth/setup', { method: 'POST', body: { username: fd.username, password: fd.password, setupCode: fd.setupCode, remember: fd.remember === '1' } });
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
      showAuth('login');
    },
    'auth-other-user'() {
      writeStore(LAST_USER, null);
      S.auth = { ...S.auth, message: '' };
      renderAuth();
    },
    async 'google-signin'() {
      const remember = Boolean($('#f-remember')?.checked);
      S.auth = { ...S.auth, view: 'google-wait', message: '' };
      renderAuth();
      try {
        await googleFlow('/api/auth/google/start', { remember }, (p) => {
          if (p.status === 'done') return boot();
          if (p.status === 'two_factor') {
            S.auth = { ...S.auth, view: 'verify', challenge: p.challenge, message: '' };
            return renderAuth();
          }
          S.auth = { ...S.auth, view: 'login', message: p.status === 'expired' ? 'Google sign-in took too long. Try again.' : p.error ?? 'Google sign-in didn’t finish.' };
          renderAuth();
        });
      } catch (err) {
        S.auth = { ...S.auth, view: 'login', message: err.message };
        renderAuth();
      }
    },
    'google-reopen'() {
      if (S.googleFlow?.url) window.open(S.googleFlow.url, '_blank', 'noopener');
    },
    'google-cancel'() {
      stopGoogleFlow();
      S.auth = { ...S.auth, view: 'login', message: '' };
      renderAuth();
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

  return { googleFlow, showAuth, stopGoogleFlow, updatePasswordRules, forms, actions };
}

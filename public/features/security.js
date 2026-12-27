/** The Sign-in & security page: your password, two-step verification, Google and where you’re signed in. */
import { $, saveFile, toast } from '../core/dom.js';
import { esc, plural, rel } from '../core/format.js';
import { EYE, GOOGLE_G, ICON, svg } from '../core/icons.js';

export function createSecurity({ S, api, renderPage, ACTIONS, googleFlow, stopGoogleFlow }) {
  async function loadSecurity({ render = true } = {}) {
    S.secLoading = true;
    try {
      S.sec = await api('/api/security');
      S.secAt = Date.now();
      if (render && S.page === 'security') renderPage();
    } catch (err) {
      toast(err.message, true);
    } finally {
      S.secLoading = false;
    }
  }

  const views = {
    security() {
      const d = S.data;
      const x = S.sec;
      const head = `<div class="page-head"><div><h2>Sign-in &amp; security</h2><p>How you sign in to RunFex, and who is signed in.</p></div></div>`;
      if (d.demo) return `${head}<div class="callout warn">Exit the demo to change how you sign in.</div>`;
      if (!x) return `${head}<section class="card"><div class="empty">Loading…</div></section>`;
      const pwField = (id, name, label, auto, extra = '') => `<div class="field"><label for="${id}">${label}</label><div class="si-pass"><input class="input" id="${id}" name="${name}" type="password" autocomplete="${auto}" required maxlength="200" ${extra}><button type="button" class="si-eye" data-action="toggle-pass" data-target="${id}" aria-label="Show password" aria-pressed="false">${EYE}</button></div></div>`;
      const status = (on, yes, no) => `<span class="pill ${on ? 's-ok' : 's-queued'}">${on ? yes : no}</span>`;

      // Password
      const password = `<section class="card sec-card"><div class="card-head">${ICON.key}<h3>Password</h3><span class="aside">Changed ${esc(rel(x.password_changed_at) ?? 'at setup')}</span></div>
        <form class="form" data-form="change-password">
          ${x.can_reset_without_password ? '<div class="callout info small">You signed in with Google just now, so you can set a new password without the old one for a few minutes.</div>' : pwField('cp-current', 'current', 'Current password', 'current-password')}
          <div class="form-row">${pwField('cp-next', 'next', 'New password', 'new-password', 'minlength="12"')}${pwField('cp-confirm', 'confirm', 'Confirm new password', 'new-password')}</div>
          <div class="si-meter" aria-hidden="true"><i id="cp-bar"></i></div>
          <ul class="si-rules"><li data-rule="len">At least 12 characters</li><li data-rule="mix">A mix of letters, numbers or symbols</li><li data-rule="user">Doesn’t contain your username</li></ul>
          <div class="form-actions"><button class="btn primary" type="submit">Change password</button><span class="faint small">Everyone else signed in is signed out.</span></div>
          <div class="error-text" data-error></div>
        </form></section>`;

      // Two-step verification
      let twoStep;
      if (S.secCodes) {
        twoStep = `<div class="callout warn"><b>Save these recovery codes now.</b> Each signs you in once if you lose your phone. They won’t be shown again.</div>
          <ol class="sec-codes" id="sec-codes">${S.secCodes.map((c) => `<li><code>${esc(c)}</code></li>`).join('')}</ol>
          <pre id="sec-codes-raw" hidden>${esc(`RunFex recovery codes for ${x.username}\nEach works once.\n\n${S.secCodes.join('\n')}`)}</pre>
          <div class="form-actions"><button class="btn" data-action="copy" data-target="sec-codes-raw">Copy</button><button class="btn" data-action="save-codes">${ICON.download}Save as file</button><button class="btn primary" data-action="codes-done">I’ve saved them</button></div>`;
      } else if (x.two_factor) {
        twoStep = `<p class="muted small">Signing in with your password also needs a code from your authenticator app. ${plural(x.recovery_left ?? 0, 'recovery code')} left.</p>
          ${S.secForm === '2fa-off' || S.secForm === '2fa-recovery' ? `<form class="form sec-inline" data-form="${S.secForm}">
            <div class="form-row">${pwField('tf-pass', 'password', 'Your password', 'current-password')}<div class="field"><label for="tf-code">Code or recovery code</label><input class="input" id="tf-code" name="code" inputmode="text" autocomplete="one-time-code" required maxlength="16"></div></div>
            <div class="form-actions"><button class="btn ${S.secForm === '2fa-off' ? 'danger' : 'primary'}" type="submit">${S.secForm === '2fa-off' ? 'Turn off two-step verification' : 'Make new recovery codes'}</button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div>
            ${S.secForm === '2fa-recovery' ? '<p class="fine">Your old recovery codes stop working.</p>' : ''}
            <div class="error-text" data-error></div></form>`
          : `<div class="form-actions"><button class="btn" data-action="sec-form" data-form-name="2fa-recovery">New recovery codes</button><button class="btn danger" data-action="sec-form" data-form-name="2fa-off">Turn off</button></div>`}`;
      } else if (S.secSetup) {
        twoStep = `<div class="sec-setup">
          <div class="sec-qr" role="img" aria-label="QR code for your authenticator app">${S.secSetup.qr}</div>
          <div class="min0">
            <ol class="sec-steps"><li>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</li><li>Scan this QR code, or enter the key below by hand.</li><li>Type the 6-digit code it shows, and your password.</li></ol>
            <div class="field"><label>Key</label><div class="secret-box"><code id="sec-key">${esc(S.secSetup.secret)}</code><button class="btn small" data-action="copy" data-target="sec-key">Copy</button></div></div>
            <form class="form" data-form="2fa-on">
              <div class="form-row"><div class="field"><label for="tf-code">6-digit code</label><input class="input" id="tf-code" name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="7"></div>${pwField('tf-pass', 'password', 'Your password', 'current-password')}</div>
              <div class="form-actions"><button class="btn primary" type="submit">Turn on</button><button class="btn ghost" type="button" data-action="sec-2fa-cancel">Cancel</button></div>
              <div class="error-text" data-error></div></form>
          </div></div>`;
      } else {
        twoStep = `<p class="muted small">Add a second step to signing in with your password: a 6-digit code from an authenticator app on your phone. Someone who learns your password still can’t get in.</p>
          <div class="form-actions"><button class="btn primary" data-action="sec-2fa-start">Set up two-step verification</button></div>`;
      }
      const twoStepCard = `<section class="card sec-card"><div class="card-head">${svg('<rect x="4" y="1.8" width="8" height="12.4" rx="1.6"/><path d="M7 11.6h2"/>')}<h3>Two-step verification</h3>${status(x.two_factor, 'On', 'Off')}</div>${twoStep}</section>`;

      // Google
      const g = x.google;
      let google;
      if (!g.configured) {
        google = `<p class="muted small">Sign in with your Google account instead of your password. Google needs to know which app is asking, so you register RunFex in your own Google Cloud account first. It’s free and takes a few minutes:</p>
          <ol class="sec-steps">
            <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console → APIs &amp; Services → Credentials</a> and pick or create a project.</li>
            <li>If asked, set up the consent screen (Google Auth Platform): app name “RunFex”, audience <b>External</b>, your email as the contact. Under <b>Audience → Test users</b>, add the Google account you’ll sign in with.</li>
            <li>Choose <b>Create credentials → OAuth client ID</b>, application type <b>Desktop app</b>, name it, and create it.</li>
            <li>Copy the <b>Client ID</b> and <b>Client secret</b> into the boxes below.</li>
          </ol>
          <form class="form" data-form="google-client">
            <div class="form-row"><div class="field"><label for="gc-id">Client ID</label><input class="input" id="gc-id" name="client_id" autocomplete="off" spellcheck="false" required placeholder="1234…apps.googleusercontent.com"></div>
              <div class="field"><label for="gc-secret">Client secret</label><input class="input" id="gc-secret" name="client_secret" type="password" autocomplete="off" spellcheck="false" required placeholder="GOCSPX-…"></div></div>
            <div class="form-row">${pwField('gc-pass', 'password', 'Your RunFex password', 'current-password')}</div>
            <div class="form-actions"><button class="btn primary" type="submit">Save</button><span class="faint small">The secret is encrypted on this computer.</span></div>
            <div class="error-text" data-error></div></form>`;
      } else if (!g.linked) {
        google = `<p class="muted small">Your Google client is set up (${esc(g.client_id.slice(0, 14))}…). Now link the Google account you’ll sign in with. Google’s page opens in your browser.</p>
          ${S.secLinking ? '<div class="si-wait"><span class="spin"></span><span>Waiting for Google in your browser…</span><button class="btn small ghost" data-action="sec-link-cancel">Cancel</button></div>'
            : S.secForm === 'link' ? `<form class="form sec-inline" data-form="google-link"><div class="form-row">${pwField('gl-pass', 'password', 'Your password', 'current-password')}</div>
            <div class="form-actions"><button class="btn google-btn" type="submit">${GOOGLE_G}<span>Continue with Google</span></button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div>
            <p class="faint small">A linked Google account can sign you in and set a new password, so linking one needs your password.</p><div class="error-text" data-error></div></form>`
            : `<div class="form-actions"><button class="btn" data-action="sec-form" data-form-name="link">Link a Google account</button><button class="btn ghost" data-action="sec-form" data-form-name="remove-client">Remove client</button></div>`}
          ${S.secForm === 'remove-client' && !S.secLinking ? `<form class="form sec-inline" data-form="google-remove-client"><div class="form-row">${pwField('grc-pass', 'password', 'Your password', 'current-password')}</div>
            <div class="form-actions"><button class="btn danger" type="submit">Remove client</button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div><div class="error-text" data-error></div></form>` : ''}`;
      } else {
        google = `<p class="muted small">Linked to <b>${esc(g.email ?? 'your Google account')}</b>. “Continue with Google” on the sign-in page signs you in. When two-step verification is on, its code is asked for after Google too.</p>
          ${S.secForm === 'unlink' ? `<form class="form sec-inline" data-form="google-unlink"><div class="form-row">${pwField('gu-pass', 'password', 'Your password', 'current-password')}</div>
            <div class="form-actions"><button class="btn danger" type="submit">Unlink</button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div><div class="error-text" data-error></div></form>`
            : '<div class="form-actions"><button class="btn" data-action="sec-form" data-form-name="unlink">Unlink</button></div>'}`;
      }
      const googleCard = `<section class="card sec-card"><div class="card-head"><h3>Sign in with Google</h3>${status(g.linked, 'Linked', g.configured ? 'Not linked' : 'Not set up')}</div>${google}</section>`;

      // Sessions
      const others = x.sessions.filter((t) => !t.current).length;
      const sessions = `<section class="card sec-card"><div class="card-head">${ICON.grid}<h3>Signed-in sessions</h3><span class="aside">${plural(x.sessions.length, 'session')}</span></div>
        <div class="rows">${x.sessions.map((t) => `<div class="row"><div class="status-ico ${t.current ? 's-ok' : 's-queued'}">${t.device.startsWith('Desktop') ? ICON.grid : ICON.external}</div>
          <div class="row-main"><div class="row-title">${esc(t.device)} ${t.current ? '<span class="tag accent">This session</span>' : ''}</div>
            <div class="row-sub">${esc(t.method === 'google' ? 'Signed in with Google' : t.method === 'google+2fa' ? 'Google and code' : t.method === 'password+2fa' ? 'Password and code' : 'Password')} · started ${esc(rel(t.created_at) ?? 'earlier')} · active ${esc(rel(t.last_seen) ?? 'earlier')} · ${t.persistent ? 'kept signed in' : 'ends when closed'}</div></div>
          ${t.current ? '' : `<button class="btn small" data-action="sec-end" data-id="${esc(t.id)}">Sign out</button>`}</div>`).join('')}</div>
        ${others ? `<div class="form-actions"><button class="btn" data-action="sec-end-others">Sign out everywhere else</button></div>` : ''}
      </section>`;

      return `${head}<div class="sec-grid">${password}${twoStepCard}${googleCard}${sessions}</div>
        <p class="fine">Signing in is limited to 10 tries per 15 minutes, and 20 wrong passwords lock the account for 15 minutes. Each new sign-in raises an alert. Turn those alerts on or off in <a href="#settings">Settings</a>.</p>`;
    },
  };

  const after = {
    security() {
      if (S.data?.demo || S.secLoading || (S.sec && Date.now() - S.secAt < 20_000)) return;
      loadSecurity();
    },
  };

  const forms = {
    async 'change-password'(fd) {
      if (fd.next !== fd.confirm) throw new Error('The new passwords don’t match.');
      const r = await api('/api/security/password', { method: 'POST', body: { current: fd.current ?? '', next: fd.next } });
      toast(r.signed_out ? `Password changed. ${plural(r.signed_out, 'other session')} signed out.` : 'Password changed');
      await loadSecurity();
    },
    async '2fa-on'(fd) {
      const r = await api('/api/security/2fa/confirm', { method: 'POST', body: { code: fd.code, password: fd.password } });
      S.secSetup = null;
      S.secCodes = r.recovery_codes;
      await loadSecurity();
    },
    async '2fa-off'(fd) {
      await api('/api/security/2fa/disable', { method: 'POST', body: { code: fd.code, password: fd.password } });
      S.secForm = null;
      toast('Two-step verification is off');
      await loadSecurity();
    },
    async '2fa-recovery'(fd) {
      const r = await api('/api/security/2fa/recovery', { method: 'POST', body: { code: fd.code, password: fd.password } });
      S.secForm = null;
      S.secCodes = r.recovery_codes;
      await loadSecurity();
    },
    async 'google-client'(fd) {
      await api('/api/security/google-client', { method: 'PUT', body: { client_id: fd.client_id, client_secret: fd.client_secret, password: fd.password } });
      toast('Google client saved. Now link your Google account.');
      await loadSecurity();
    },
    // Wrong password: the form comes back and the reason shows as a toast. Right: Google's page opens.
    async 'google-link'(fd) {
      await ACTIONS['sec-link'](fd.password);
    },
    async 'google-remove-client'(fd) {
      await api('/api/security/google-client', { method: 'DELETE', body: { password: fd.password } });
      S.secForm = null;
      toast('Google client removed');
      await loadSecurity();
    },

    async 'google-unlink'(fd) {
      await api('/api/security/google/unlink', { method: 'POST', body: { password: fd.password } });
      S.secForm = null;
      toast('Google account unlinked');
      await loadSecurity();
    },
  };

  const actions = {
    async 'sec-2fa-start'(el) {
      el.disabled = true;
      S.secSetup = await api('/api/security/2fa/start', { method: 'POST' });
      renderPage();
      $('#tf-code')?.focus();
    },
    'sec-2fa-cancel'() {
      S.secSetup = null;
      renderPage();
    },
    'sec-form'(el) {
      S.secForm = el.dataset.formName || null;
      renderPage();
      $('.sec-inline input')?.focus();
    },
    'codes-done'() {
      S.secCodes = null;
      renderPage();
      toast('Two-step verification is on');
    },
    'save-codes'() {
      saveFile('RunFex-recovery-codes.txt', new Blob([$('#sec-codes-raw').textContent], { type: 'text/plain' }));
    },
    async 'sec-end'(el) {
      el.disabled = true;
      await api(`/api/security/sessions/${el.dataset.id}/end`, { method: 'POST' });
      toast('That session is signed out');
      await loadSecurity();
    },
    async 'sec-end-others'(el) {
      el.disabled = true;
      const r = await api('/api/security/sessions/end-others', { method: 'POST' });
      toast(`${plural(r.ended, 'session')} signed out`);
      await loadSecurity();
    },
    async 'sec-link'(password) {
      S.secLinking = true;
      renderPage();
      try {
        await googleFlow('/api/security/google/link', { password }, async (p) => {
          S.secLinking = false;
          S.secForm = null;
          if (p.status === 'linked') toast(`Linked ${p.email ?? 'your Google account'}`);
          else toast(p.status === 'expired' ? 'Linking took too long. Try again.' : p.error ?? 'Linking didn’t finish.', true);
          await loadSecurity();
        });
      } catch (err) {
        S.secLinking = false;
        renderPage();
        throw err;
      }
    },
    'sec-link-cancel'() {
      stopGoogleFlow();
      S.secLinking = false;
      S.secForm = null;
      renderPage();
    },
  };

  return { views, after, forms, actions };
}

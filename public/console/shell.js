// SPDX-License-Identifier: AGPL-3.0-or-later
// Console shell (public). This is the ONLY reviewer-facing code served from the public
// tree, and it holds no workflow logic and no reviewer endpoints beyond sign-in: just the
// login form, a session check, the install affordance, and a loader. Once a session is
// confirmed it dynamically imports the reviewer workflow from the authenticated route
// GET /api/review/app.js, which the server returns only to a signed-in reviewer (404 otherwise).
// Self-contained on purpose — it does not import the public app bundle.

const app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, headers: { 'X-Common-Front': '1' }, credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer' };
  if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const j = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  if (!res.ok) throw new Error(j?.error || `Request failed (${res.status})`);
  return j;
}

// The console is its own installable app, with its own icon and scope.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/console/sw.js', { scope: '/console/' }).catch(() => {});

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; refreshInstall(); });
window.addEventListener('appinstalled', () => { deferredPrompt = null; refreshInstall(); });
const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function refreshInstall() {
  const btn = document.getElementById('install');
  if (btn) btn.hidden = !deferredPrompt || installed();
}
// Manual add-to-home instructions by platform. On Android the one-tap prompt may not fire when the
// main Common Front app is already installed (its scope covers /console/), so name the menu path.
function installHintText() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua)) return 'On iPhone or iPad, open this page in Safari, tap the Share button, then \u201cAdd to Home Screen\u201d.';
  if (/Android/.test(ua)) return 'On Android, open your browser menu (\u22ee) and tap \u201cInstall app\u201d or \u201cAdd to Home screen\u201d. If the main Common Front app is already installed, the one-tap button above may not appear \u2014 use the menu.';
  return 'In your browser\u2019s menu, choose \u201cInstall\u201d or \u201cAdd to Home screen\u201d.';
}

async function boot() {
  try { await api('/api/review/me'); loadConsole(); }
  catch { renderLogin(); }
}

function renderLogin() {
  document.getElementById('tabs').hidden = true;
  document.getElementById('logout').hidden = true;
  app.innerHTML = `<h1>Reviewer sign in</h1>
    <p class="muted">Accounts are created by an administrator. Every action you take is logged.</p>
    <form id="lf" style="max-width:360px">
      <label for="u">Username</label><input type="text" id="u" autocomplete="username">
      <label for="p">Password</label><input type="password" id="p" autocomplete="current-password">
      <label for="c">Authenticator or recovery code <span class="hint">6 digits from your app, or one of your saved recovery codes</span></label>
      <input type="text" id="c" autocomplete="one-time-code" maxlength="14" autocapitalize="characters" spellcheck="false">
      <p class="error" id="le"></p>
      <button class="btn">Sign in</button>
    </form>
    <div class="card" id="installcard" style="max-width:360px;margin-top:18px">
      <h2 style="margin-top:0;font-size:1rem">Install the console app</h2>
      <p class="muted small">Add Common Front Console to this device for a dedicated, full-screen app with its own icon. It only works for signed-in reviewers.</p>
      <button class="btn secondary" id="install" hidden>Install console app</button>
      <p class="muted small" id="installhint">${installHintText()}</p>
    </div>`;
  document.getElementById('lf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/review/login', { method: 'POST', body: { username: val('u'), password: val('p'), code: val('c') } });
      loadConsole();
    } catch (ex) { document.getElementById('le').textContent = ex.message; }
  };
  const btn = document.getElementById('install');
  btn.onclick = async () => { if (!deferredPrompt) return; const e = deferredPrompt; deferredPrompt = null; refreshInstall(); e.prompt(); try { await e.userChoice; } catch {} };
  // Hide the iOS hint on browsers that expose the native install prompt; show the button there instead.
  if (deferredPrompt) document.getElementById('installhint').hidden = true;
  refreshInstall();
}
const val = (id) => document.getElementById(id)?.value;

// Load the gated workflow. It self-boots on import and owns the signed-in UI from here.
async function loadConsole() {
  try { await import('/api/review/app.js'); }
  catch { renderLogin(); } // session lost, or the bundle couldn't load
}

boot();

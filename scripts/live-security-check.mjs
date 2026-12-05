// SPDX-License-Identifier: AGPL-3.0-or-later
// Automated live-site security checks (see docs/SAFETY.md and the latest SECURITY_AUDIT_*.md).
// Read-only: ordinary GET requests, the same any visitor makes. Changes nothing.
//   node scripts/live-security-check.mjs [base-url]      default https://commonfront.app
// Exits 1 if any check fails, so a scheduled workflow turns red and notifies the maintainer.
// Set SKIP_TILES=1 to skip the /tiles/ checks (a local server has no tile server).

const BASE = (process.argv[2] || 'https://commonfront.app').replace(/\/$/, '');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); };
const get = async (path, opts = {}) => {
  const res = await fetch(BASE + path, { redirect: 'manual', ...opts });
  const body = await res.text().catch(() => '');
  return { res, body, h: (k) => res.headers.get(k) || '' };
};

// 1. The app's own responses carry its security headers.
for (const path of ['/', '/api/meta']) {
  const { h } = await get(path);
  const csp = h('content-security-policy');
  check(`${path} has a strict CSP`, csp.includes("default-src 'self'") && csp.includes("script-src 'self'") && csp.includes("object-src 'none'") && csp.includes("frame-ancestors 'none'"), csp || 'missing');
  check(`${path} has HSTS`, /max-age=\d{7,}/.test(h('strict-transport-security')) || BASE.startsWith('http://'), h('strict-transport-security') || 'missing');
  check(`${path} has nosniff`, h('x-content-type-options') === 'nosniff');
  check(`${path} has no-referrer`, h('referrer-policy') === 'no-referrer');
  check(`${path} has COOP same-origin`, h('cross-origin-opener-policy') === 'same-origin');
  check(`${path} names no server software`, !h('x-powered-by'), h('x-powered-by'));
}

// 2. Nothing private is reachable. Paths without an extension fall back to the app shell (HTML),
// which is fine; what must never come back is the file itself.
const appShell = (await get('/')).body;
for (const path of ['/server/config.js', '/server/index.js', '/package.json', '/deploy/setup.sh', '/deploy/Caddyfile', '/.git/config', '/.git/HEAD', '/data/vapid.json', '/record-key.json', '/.env', '/SECURITY_AUDIT_2026-12-05.md']) {
  const { res, body } = await get(path);
  check(`${path} is not served`, res.status === 404 || (res.status === 200 && body === appShell), `HTTP ${res.status}`);
}
{
  const { res } = await get('/api/review/app.js');
  check('reviewer console code is hidden without sign-in', res.status === 404, `HTTP ${res.status}`);
  const q = await get('/api/review/queue');
  check('reviewer API refuses without sign-in', q.res.status === 401, `HTTP ${q.res.status}`);
}

// 3. /tiles/ passes only tile images, locked down (audit H1).
if (process.env.SKIP_TILES !== '1') {
  for (const path of ['/tiles/', '/tiles/index.json', '/tiles/styles/basic-preview/', '/tiles/styles/basic-preview/style.json']) {
    const { res } = await get(path);
    check(`${path} is closed`, res.status === 404, `HTTP ${res.status}`);
  }
  const { res, h } = await get('/tiles/styles/basic-preview/8/73/97.png');
  check('a map tile still loads', res.status === 200 && h('content-type').startsWith('image/'), `HTTP ${res.status} ${h('content-type')}`);
  check('tile responses forbid scripts', h('content-security-policy').includes("default-src 'none'") && h('content-security-policy').includes('sandbox'), h('content-security-policy') || 'missing');
  check('tile responses have nosniff', h('x-content-type-options') === 'nosniff');
  check('tile responses drop wildcard CORS', !h('access-control-allow-origin'), h('access-control-allow-origin'));
}

// 4. The app loads nothing from other sites: every script and stylesheet in the shell is same-origin.
{
  const refs = [...appShell.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  const foreign = refs.filter((u) => /^(https?:)?\/\//i.test(u) && !u.startsWith(BASE));
  check('the app shell loads nothing from other sites', foreign.length === 0, foreign.join(' '));
}

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : `  (${r.detail})`}`);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed against ${BASE}`);
process.exit(failed.length ? 1 : 0);

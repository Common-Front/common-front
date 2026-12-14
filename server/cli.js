// SPDX-License-Identifier: AGPL-3.0-or-later
// Operator commands:
//   node server/cli.js add-reviewer <username> <reviewer|admin>   (password read from stdin)
//   node server/cli.js disable-reviewer <username>
//   node server/cli.js enable-reviewer <username>                    (keeps their password and two-factor)
//   node server/cli.js set-role <username> <reviewer|admin>
//   node server/cli.js list-reviewers
//   node server/cli.js reset-password <username>                     (new password from stdin; ends sessions)
//   node server/cli.js enroll-totp <username>                        (prints an otpauth:// link + recovery codes)
//   node server/cli.js recovery-codes <username>                     (reissues one-time recovery codes; old ones stop working)
//   node server/cli.js sweep
//   node server/cli.js load-subjects <file.json>   (see docs/GOVERNANCE.md for the format)
//   node server/cli.js cameras:import <file.json|.geojson>   (OSM surveillance export; see docs/CAMERAS.md)

import fs from 'node:fs';
import readline from 'node:readline';
import { openStore } from './store.js';
import { hashPassword, newTotpSecret, encryptSmall } from './crypto.js';
import { sweep, generateRecoveryCodes, recoveryCodesLeft } from './domain.js';
import { sweepAlerts } from './alerts.js';
import { sweepVolunteers } from './volunteers.js';
import * as CAM from './cameras.js';

const [cmd, ...args] = process.argv.slice(2);
const store = openStore();

async function readPassword() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: false });
  process.stderr.write('Password (min 14 chars): ');
  for await (const line of rl) { rl.close(); return line.trim(); }
  return '';
}

switch (cmd) {
  case 'add-reviewer': {
    const [username, role = 'reviewer'] = args;
    if (!/^[a-z0-9_.-]{3,32}$/.test(username || '')) throw new Error('username: 3–32 chars of a-z 0-9 _ . -');
    if (!['reviewer', 'admin'].includes(role)) throw new Error('role must be reviewer or admin');
    if (store.data.reviewers[username]) throw new Error(`${username} already exists. Use enable-reviewer, set-role, reset-password or enroll-totp instead.`);
    const pw = await readPassword();
    if (pw.length < 14) throw new Error('password too short');
    store.data.reviewers[username] = { username, role, passwordHash: hashPassword(pw), active: true, createdAt: new Date().toISOString() };
    store.audit('cli', 'reviewer.add', username);
    store.save();
    console.log(`Added ${role} ${username}`);
    break;
  }
  case 'disable-reviewer': {
    const r = store.data.reviewers[args[0]];
    if (!r) throw new Error('no such reviewer');
    r.active = false;
    for (const [k, s] of Object.entries(store.data.sessions)) if (s.username === r.username) delete store.data.sessions[k];
    store.audit('cli', 'reviewer.disable', r.username);
    store.save();
    console.log('Disabled', r.username);
    break;
  }
  case 'enable-reviewer': {
    const r = store.data.reviewers[args[0]];
    if (!r) throw new Error('no such reviewer');
    r.active = true;
    store.audit('cli', 'reviewer.enable', r.username);
    store.save();
    console.log('Enabled', r.username, r.totpSecret ? '' : '(no two-factor yet: run enroll-totp)');
    break;
  }
  case 'set-role': {
    const [username, role] = args;
    const r = store.data.reviewers[username];
    if (!r) throw new Error('no such reviewer');
    if (!['reviewer', 'admin'].includes(role)) throw new Error('role must be reviewer or admin');
    r.role = role;
    for (const [k, s] of Object.entries(store.data.sessions)) if (s.username === r.username) delete store.data.sessions[k];
    store.audit('cli', 'reviewer.role', `${r.username} ${role}`);
    store.save();
    console.log(`${r.username} is now ${role}; they need to sign in again`);
    break;
  }
  case 'list-reviewers': {
    const rows = Object.values(store.data.reviewers).sort((a, b) => a.username.localeCompare(b.username));
    const last = {};
    for (const e of store.data.audit) if (e.action === 'session.login') last[e.actor] = e.at;
    console.log(['username'.padEnd(20), 'role'.padEnd(9), 'status'.padEnd(9), '2FA'.padEnd(4), 'codes'.padEnd(6), 'last sign-in'].join(' '));
    for (const r of rows) console.log([r.username.padEnd(20), r.role.padEnd(9), (r.active ? 'active' : 'disabled').padEnd(9), (r.totpSecret ? 'yes' : 'NO').padEnd(4), String(recoveryCodesLeft(r)).padEnd(6), last[r.username]?.slice(0, 16).replace('T', ' ') || '—'].join(' '));
    break;
  }
  case 'reset-password': {
    const r = store.data.reviewers[args[0]];
    if (!r) throw new Error('no such reviewer');
    const pw = await readPassword();
    if (pw.length < 14) throw new Error('password too short');
    r.passwordHash = hashPassword(pw);
    for (const [k, s] of Object.entries(store.data.sessions)) if (s.username === r.username) delete store.data.sessions[k];
    store.audit('cli', 'reviewer.password.reset', r.username);
    store.save();
    console.log('Password reset; all sessions ended for', r.username);
    break;
  }
  case 'enroll-totp': {
    const r = store.data.reviewers[args[0]];
    if (!r) throw new Error('no such reviewer');
    const secret = newTotpSecret();
    r.totpSecret = encryptSmall(secret);
    r.totpLastStep = -1;
    const codes = generateRecoveryCodes(r);
    store.audit('cli', 'reviewer.totp.enroll', r.username);
    store.save();
    console.log('Give this to the reviewer privately (in person if possible). Add it to an authenticator app:');
    console.log(`otpauth://totp/Common%20Front:${encodeURIComponent(r.username)}?secret=${secret}&issuer=Common%20Front&algorithm=SHA1&digits=6&period=30`);
    console.log('Secret (manual entry):', secret);
    console.log('\nRecovery codes — give these to the reviewer too, to store somewhere safe.');
    console.log('Each works once if they lose their authenticator. They are shown only now:');
    for (const c of codes) console.log('  ' + c);
    break;
  }
  case 'recovery-codes': {
    const r = store.data.reviewers[args[0]];
    if (!r) throw new Error('no such reviewer');
    const codes = generateRecoveryCodes(r);
    store.audit('cli', 'reviewer.recovery_codes', r.username);
    store.save();
    if (!r.totpSecret) console.log('Note: this reviewer has no two-factor yet (run enroll-totp); recovery codes only matter once they do.\n');
    console.log(`New recovery codes for ${r.username} — any previous codes no longer work.`);
    console.log('Give these to the reviewer privately; each works once. Shown only now:');
    for (const c of codes) console.log('  ' + c);
    break;
  }
  case 'backup': {
    if (!store.backup) throw new Error('Backups need the SQLite store (Node ≥ 22.13)');
    console.log(store.backup());
    break;
  }
  case 'transparency-report': {
    const { config } = await import('./config.js');
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    let commit = process.env.GIT_COMMIT || '';
    if (!commit) { try { commit = (await import('node:child_process')).execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { commit = 'unknown'; } }
    const d = store.data;
    const open = Object.values(d.reports).filter((r) => ['submitted', 'in_review', 'under_appeal'].includes(r.status)).length;
    const lines = [
      `# Common Front transparency report`, '',
      `Generated ${new Date().toISOString().slice(0, 10)} · version ${pkg.version} · commit \`${commit}\``, '',
      '## Activity (all time)', '', '| Measure | Count |', '|---|---|',
      ...Object.entries(d.counters).sort().map(([k, v]) => `| ${k} | ${v} |`), '',
      '## Right now', '', '| Measure | Count |', '|---|---|',
      `| Reports awaiting review or appeal | ${open} |`,
      `| Open disputes and appeals | ${Object.values(d.appeals).filter((a) => a.status === 'open').length} |`,
      `| Raw evidence files stored | ${Object.values(d.evidence).filter((e) => e.role === 'raw').length} |`,
      `| Active legal holds | ${Object.values(d.holds).filter((h) => h.confirmedBy).length} |`,
      `| Active reviewers | ${Object.values(d.reviewers).filter((r) => r.active).length} (with two-factor: ${Object.values(d.reviewers).filter((r) => r.active && r.totpSecret).length}) |`, '',
      '## Configuration in force', '', '| Setting | Value |', '|---|---|',
      ...Object.entries(config).filter(([k]) => !['MASTER_KEY_HEX', 'DATA_DIR', 'LIMITS', 'VAPID_SUBJECT'].includes(k)).map(([k, v]) => `| ${k} | ${v} |`), '',
      '## Legal requests', '', '_Operator: fill in requests received, complied with, challenged, and anything you are legally barred from disclosing._', '',
    ];
    console.log(lines.join('\n'));
    break;
  }
  case 'sweep': {
    const out = sweep(store);
    out.alerts = sweepAlerts(store);
    out.volunteers = sweepVolunteers(store);
    store.save();
    console.log(out);
    break;
  }
  case 'cameras:import': {
    // Accepts three shapes, so a nationwide seed can run straight from the Overpass API:
    //   1. Overpass JSON  { elements: [ { type:'node', id, lat, lon, tags } ] }
    //   2. GeoJSON FeatureCollection (e.g. `osmium export` of surveillance nodes)
    //   3. a plain array of { lat, lon, type, osmId }
    // OSM tags are mapped to our five categories; see docs/CAMERAS.md for the full pipeline.
    const classify = CAM.classifyOsmTags;
    const raw = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    const feats = Array.isArray(raw) ? raw : (raw.elements || raw.features || []);
    const items = [];
    for (const f of feats) {
      if (!f) continue;
      // Overpass element (node, or way/relation with a computed `center`): has tags + a coordinate.
      if (f.tags) {
        const ll = f.lat != null ? f : f.center;
        if (ll && ll.lat != null && ll.lon != null) { items.push({ lat: ll.lat, lon: ll.lon, type: classify(f.tags), osmId: f.id != null ? `n${f.id}` : null }); }
        continue;
      }
      // Plain pre-built item.
      if (f.lat != null && f.lon != null && !f.geometry) { items.push({ lat: f.lat, lon: f.lon, type: f.type || 'other', osmId: f.osmId ?? null, note: f.note }); continue; }
      // GeoJSON Point feature.
      const g = f.geometry;
      if (!g || g.type !== 'Point' || !Array.isArray(g.coordinates)) continue;
      const [lon, lat] = g.coordinates;
      const tags = f.properties || {};
      const id = f.id ?? tags['@id'] ?? tags.id ?? null;
      items.push({ lat, lon, type: classify(tags), osmId: id != null ? String(id) : null });
    }
    const res = CAM.importOsmCameras(store, items, Date.now());
    store.save();
    console.log(`Scanned ${items.length} point(s): added ${res.added}, updated ${res.updated}, skipped ${res.skipped} (out of area, duplicate, or reviewer-rejected).`);
    break;
  }
  case 'load-subjects': {
    const s = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    if (!Array.isArray(s.agencies) || !Array.isArray(s.groups)) throw new Error('expected { agencies: [], groups: [] }');
    for (const g of s.groups) {
      if (!g.id || !g.label || !g.source) throw new Error(`group ${g.id || '?'} needs id, label and a public source citation`);
    }
    store.data.subjects = s;
    store.audit('cli', 'subjects.load', `${s.agencies.length}a/${s.groups.length}g`);
    store.save();
    console.log('Loaded subjects');
    break;
  }
  default:
    console.log('Commands: list-reviewers | add-reviewer <user> <reviewer|admin> | set-role <user> <reviewer|admin> | enable-reviewer <user> | disable-reviewer <user> | reset-password <user> | enroll-totp <user> | recovery-codes <user> | sweep | backup | transparency-report | load-subjects <file> | cameras:import <file>');
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Operator commands:
//   node server/cli.js add-reviewer <username> <reviewer|admin>   (password read from stdin)
//   node server/cli.js disable-reviewer <username>
//   node server/cli.js reset-password <username>                     (new password from stdin; ends sessions)
//   node server/cli.js enroll-totp <username>                        (prints an otpauth:// link for an authenticator app)
//   node server/cli.js sweep
//   node server/cli.js load-subjects <file.json>   (see docs/GOVERNANCE.md for the format)

import fs from 'node:fs';
import readline from 'node:readline';
import { openStore } from './store.js';
import { hashPassword, newTotpSecret, encryptSmall } from './crypto.js';
import { sweep } from './domain.js';
import { sweepAlerts } from './alerts.js';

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
    store.audit('cli', 'reviewer.totp.enroll', r.username);
    store.save();
    console.log('Give this to the reviewer privately (in person if possible). Add it to an authenticator app:');
    console.log(`otpauth://totp/Common%20Front:${encodeURIComponent(r.username)}?secret=${secret}&issuer=Common%20Front&algorithm=SHA1&digits=6&period=30`);
    console.log('Secret (manual entry):', secret);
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
    store.save();
    console.log(out);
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
    console.log('Commands: reset-password <user> | enroll-totp <user> | transparency-report | backup | add-reviewer <user> <reviewer|admin> | disable-reviewer <user> | sweep | load-subjects <file>');
}

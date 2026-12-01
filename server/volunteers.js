// SPDX-License-Identifier: AGPL-3.0-or-later
// Reviewer volunteer applications. Kept separate from reports on purpose: nothing here
// is ever linked to a report, and everything is deleted on a short schedule.
// Personal details (name, contact, areas, free text) are encrypted at rest; only the
// language choices are stored in the clear so admins can see coverage gaps.

import { config } from './config.js';
import { encryptSmall, decryptSmall, randomId } from './crypto.js';
import { RuleError } from './domain.js';

export const VOLUNTEER_LANGS = ['en', 'es', 'zh', 'ko', 'vi', 'fr', 'ar', 'am', 'tl', 'ur', 'ru'];
const STATUSES = ['new', 'contacted', 'accepted', 'declined'];
const DAY = 86400e3;

const text = (v, max, field, required = false) => {
  const s = String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (required && !s) throw new RuleError(`${field} is required`);
  if (s.length > max) throw new RuleError(`${field} is too long (max ${max} characters)`);
  return s;
};
const pick = (arr, allowed) => [...new Set((Array.isArray(arr) ? arr : []).filter((x) => allowed.includes(x)))];

export function createVolunteer(store, body) {
  if (body.adult !== true || body.agree !== true) throw new RuleError('Please confirm both statements');
  const details = {
    name: text(body.name, 80, 'Name', true),
    contact: text(body.contact, 200, 'Contact', true),
    availability: text(body.availability, 300, 'Availability'),
    why: text(body.why, 1500, 'Experience'),
    vouch: text(body.vouch, 120, 'Reference'),
    areas: text(body.areas, 200, 'Areas'),
  };
  const v = {
    id: randomId(9),
    createdAt: new Date().toISOString(),
    status: 'new',
    languages: pick(body.languages, VOLUNTEER_LANGS),
    roles: pick(body.roles, ['review', 'translate', 'host']),
    sealed: encryptSmall(JSON.stringify(details)),
    decidedAt: null,
    decidedBy: null,
  };
  store.data.volunteers[v.id] = v;
  store.bump('volunteers.received');
  return v;
}

/** Admin view. Decrypts; the caller must log the access. */
export function listVolunteers(store) {
  return Object.values(store.data.volunteers)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((v) => ({ ...v, sealed: undefined, ...JSON.parse(decryptSmall(v.sealed)), deleteBy: deleteBy(v) }));
}

export function setVolunteerStatus(store, admin, v, status) {
  if (!STATUSES.includes(status)) throw new RuleError('Unknown status');
  v.status = status;
  if (status === 'accepted' || status === 'declined') { v.decidedAt = new Date().toISOString(); v.decidedBy = admin.username; }
  else { v.decidedAt = null; v.decidedBy = null; }
  store.audit(admin.username, `volunteer.${status}`, v.id);
  if (status === 'accepted') store.bump('volunteers.accepted');
}

export function deleteVolunteer(store, admin, v) {
  delete store.data.volunteers[v.id];
  store.audit(admin.username, 'volunteer.delete', v.id);
}

export function deleteBy(v) {
  const byAge = Date.parse(v.createdAt) + config.RETAIN_VOLUNTEER_DAYS * DAY;
  const byDecision = v.decidedAt ? Date.parse(v.decidedAt) + config.RETAIN_VOLUNTEER_AFTER_DECISION_DAYS * DAY : Infinity;
  return new Date(Math.min(byAge, byDecision)).toISOString();
}

/** Called from the retention sweep. */
export function sweepVolunteers(store, at = Date.now()) {
  let n = 0;
  for (const v of Object.values(store.data.volunteers)) {
    if (Date.parse(deleteBy(v)) <= at) { delete store.data.volunteers[v.id]; n++; }
  }
  return n;
}

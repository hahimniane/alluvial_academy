/**
 * Family access grants.
 *
 * A student's class access is decided per invoice: an unpaid invoice whose
 * access_cutoff_date has passed suspends the children it bills
 * (handlers/invoice_access.js). "Extend access…" moves that cutoff on the
 * family's open invoices, and also records a grant here, so finance staff can
 * give a family access for upcoming months before those months' invoices
 * exist. Every place that creates an invoice reads the grant and never sets
 * an access cutoff earlier than it.
 *
 * Document: family_access_grants/{parentId}
 *   { parent_id, until: Timestamp, granted_at: Timestamp, granted_by: uid,
 *     updated_at }
 * Written by extendStudentAccessCutoff only (rules: no client writes).
 */

const COLLECTION = 'family_access_grants';

const grantRef = (db, parentId) => db.collection(COLLECTION).doc(parentId);

const toDate = (value) => {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** The grant in a snapshot, or null when there is none. */
const grantFromSnap = (snap) => {
  if (!snap || !snap.exists) return null;
  const data = (typeof snap.data === 'function' ? snap.data() : null) || {};
  const until = toDate(data.until);
  if (!until) return null;
  return {
    until,
    grantedAt: data.granted_at || null,
    grantedBy: (data.granted_by || '').toString() || null,
  };
};

/**
 * The cutoff a new invoice gets: its own (due date + gap) or the family's
 * grant, whichever is later. `extended` says the grant won, so the invoice is
 * marked the same way an "Extend access…" marks it.
 */
const cutoffWithGrant = (cutoff, grant) => {
  const own = toDate(cutoff);
  if (!grant || !grant.until || (own && grant.until.getTime() <= own.getTime())) {
    return {cutoff: own, extended: false};
  }
  return {cutoff: grant.until, extended: true};
};

/**
 * Extra invoice fields when the grant decided the cutoff: the same
 * access_extended_* fields "Extend access…" writes.
 */
const grantedFields = (applied, grant, serverTimestamp) => {
  if (!applied || !applied.extended || !grant) return {};
  return {
    access_extended_at: grant.grantedAt || serverTimestamp,
    access_extended_by: grant.grantedBy || null,
  };
};

module.exports = {
  ACCESS_GRANTS_COLLECTION: COLLECTION,
  grantRef,
  grantFromSnap,
  cutoffWithGrant,
  grantedFields,
};

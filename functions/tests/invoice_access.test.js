jest.mock('firebase-functions/v2/firestore', () => ({
  onDocumentWritten: (_path, fn) => fn,
}));

jest.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule, fn) => fn,
}));

jest.mock('firebase-functions/v2/https', () => {
  class HttpsError extends Error {
    constructor(code, message, details) {
      super(message);
      this.code = code;
      this.details = details;
    }
  }
  return { HttpsError };
});

jest.mock('firebase-admin', () => {
  const firestoreFn = jest.fn();
  firestoreFn.FieldValue = {
    serverTimestamp: jest.fn(() => ({__type: 'serverTimestamp'})),
  };
  firestoreFn.Timestamp = {
    now: jest.fn(() => ({toDate: () => new Date()})),
    fromDate: jest.fn((date) => ({toDate: () => date})),
  };

  return {
    apps: [],
    initializeApp: jest.fn(),
    firestore: firestoreFn,
  };
});

const {
  _getEffectiveAccessCutoffDate,
  _recomputeStudentAccess,
  _isBlockingInvoice,
  _invoiceStudentIds,
  _needsExtension,
  extendStudentAccessCutoff,
} = require('../handlers/invoice_access');
const admin = require('firebase-admin');

const ts = (date) => ({toDate: () => date});

const docSnap = (id, data) => ({
  id,
  exists: data !== undefined,
  data: () => data,
});

const buildFirestore = ({invoices = {}, users = {}, grants = {}}) => {
  const writes = [];
  const collections = {invoices, users, family_access_grants: grants};

  const applySet = (name, id, data, options) => {
    const current = collections[name][id] || {};
    collections[name][id] = options && options.merge
      ? {...current, ...data}
      : {...data};
  };

  const refFor = (name, id) => ({
    id,
    collectionName: name,
    get: async () => docSnap(id, collections[name][id]),
    set: async (data, options) => {
      writes.push({ref: refFor(name, id), data, options});
      applySet(name, id, data, options);
    },
  });

  const queryDoc = (name, id, data) =>
    Object.assign(docSnap(id, data), {ref: refFor(name, id)});

  const collection = (name) => ({
    where: (field, op, value) => ({
      get: async () => {
        if (op === '==') {
          return {
            docs: Object.entries(collections[name] || {})
              .filter(([, data]) => data[field] === value)
              .map(([id, data]) => queryDoc(name, id, data)),
          };
        }

        if (op === 'array-contains') {
          return {
            docs: Object.entries(collections[name] || {})
              .filter(([, data]) => (data[field] || []).includes(value))
              .map(([id, data]) => queryDoc(name, id, data)),
          };
        }

        throw new Error(`Unexpected query: ${name}.${field} ${op} ${value}`);
      },
    }),
    doc: (id) => refFor(name, id),
  });

  return {
    writes,
    collection,
    batch: () => ({
      set: (ref, data, options) => {
        writes.push({ref, data, options});
        applySet(ref.collectionName, ref.id, data, options);
      },
      commit: async () => {},
    }),
  };
};

describe('invoice access recompute', () => {
  test('uses due date plus one day when access cutoff is missing', () => {
    const dueDate = new Date('2026-01-10T12:00:00.000Z');

    expect(_getEffectiveAccessCutoffDate({due_date: ts(dueDate)}))
      .toEqual(new Date('2026-01-11T12:00:00.000Z'));
  });

  // ── per-child attribution ────────────────────────────────────────────────

  const overdue = () => ts(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000));

  const familyOfThree = (invoices) =>
    buildFirestore({
      invoices,
      users: {
        parent_1: {children_ids: ['kid_a', 'kid_b', 'kid_c']},
        kid_a: {user_type: 'Student'},
        kid_b: {user_type: 'Student'},
        kid_c: {user_type: 'Student'},
      },
    });

  const suspensionByStudent = (db) =>
    Object.fromEntries(
      db.writes.map((w) => [w.id ?? w.ref?.id, w.data.access_suspended])
    );

  test('an overdue invoice suspends only the children it bills', async () => {
    const db = familyOfThree({
      inv1: {
        parent_id: 'parent_1',
        student_id: 'kid_a',
        student_ids: ['kid_a', 'kid_b'],
        status: 'pending',
        total_amount: 200,
        paid_amount: 0,
        due_date: overdue(),
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');
    const byStudent = suspensionByStudent(db);

    expect(byStudent.kid_a).toBe(true);
    expect(byStudent.kid_b).toBe(true);
    // kid_c is not on the invoice — a sibling's debt must not block them.
    expect(byStudent.kid_c).toBe(false);
  });

  test('per-child attribution can also come from line items', async () => {
    const db = familyOfThree({
      inv1: {
        parent_id: 'parent_1',
        student_id: 'kid_c',
        status: 'pending',
        total_amount: 140,
        paid_amount: 0,
        due_date: overdue(),
        items: [
          {description: 'Tuition - C', total: 140, student_id: 'kid_c'},
        ],
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');
    const byStudent = suspensionByStudent(db);

    expect(byStudent.kid_c).toBe(true);
    expect(byStudent.kid_a).toBe(false);
    expect(byStudent.kid_b).toBe(false);
  });

  test('a legacy invoice with no attribution still blocks the whole family', async () => {
    // Every invoice created before this change looks like this. Deploying must
    // not quietly restore access to anyone.
    const db = familyOfThree({
      inv1: {
        parent_id: 'parent_1',
        student_id: 'kid_a',
        status: 'pending',
        total_amount: 200,
        paid_amount: 0,
        due_date: overdue(),
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');
    const byStudent = suspensionByStudent(db);

    expect(byStudent.kid_a).toBe(true);
    expect(byStudent.kid_b).toBe(true);
    expect(byStudent.kid_c).toBe(true);
  });

  test('a legacy invoice alongside a per-child one still blocks everyone', async () => {
    const db = familyOfThree({
      legacy: {
        parent_id: 'parent_1',
        student_id: 'kid_a',
        status: 'pending',
        total_amount: 50,
        paid_amount: 0,
        due_date: overdue(),
      },
      scoped: {
        parent_1: 'parent_1',
        parent_id: 'parent_1',
        student_ids: ['kid_b'],
        status: 'pending',
        total_amount: 50,
        paid_amount: 0,
        due_date: overdue(),
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');
    const byStudent = suspensionByStudent(db);

    // The legacy invoice is family-wide, so it dominates — the safe direction.
    expect(byStudent.kid_a).toBe(true);
    expect(byStudent.kid_b).toBe(true);
    expect(byStudent.kid_c).toBe(true);
  });

  test('paying a per-child invoice restores that child', async () => {
    const db = familyOfThree({
      inv1: {
        parent_id: 'parent_1',
        student_id: 'kid_a',
        student_ids: ['kid_a'],
        status: 'paid',
        total_amount: 200,
        paid_amount: 200,
        due_date: overdue(),
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');
    const byStudent = suspensionByStudent(db);

    expect(byStudent.kid_a).toBe(false);
    expect(byStudent.kid_b).toBe(false);
    expect(byStudent.kid_c).toBe(false);
  });

  test('a zero-total per-child invoice blocks nobody', async () => {
    const db = familyOfThree({
      inv1: {
        parent_id: 'parent_1',
        student_id: 'kid_a',
        student_ids: ['kid_a'],
        status: 'pending',
        total_amount: 0,
        paid_amount: 0,
        due_date: overdue(),
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');
    const byStudent = suspensionByStudent(db);

    expect(byStudent.kid_a).toBe(false);
    expect(byStudent.kid_b).toBe(false);
    expect(byStudent.kid_c).toBe(false);
  });

  test('_invoiceStudentIds reads both sources and dedupes', () => {
    expect(_invoiceStudentIds({student_ids: ['a', 'b']})).toEqual(['a', 'b']);
    expect(
      _invoiceStudentIds({items: [{student_id: 'a'}, {student_id: 'a'}]})
    ).toEqual(['a']);
    expect(
      _invoiceStudentIds({student_ids: ['a'], items: [{student_id: 'b'}]}).sort()
    ).toEqual(['a', 'b']);
    // Legacy invoice: single student_id is NOT treated as attribution.
    expect(_invoiceStudentIds({student_id: 'a'})).toEqual([]);
  });

  test('a zero-total invoice never blocks access', () => {
    // Scholarships and waivers are recorded as $0 invoices. There is nothing to
    // collect, so one must not suspend a student — and because it can never be
    // paid, the old "total > 0" guard would have blocked access permanently.
    const longPastCutoff = ts(new Date('2020-01-01T00:00:00.000Z'));

    expect(
      _isBlockingInvoice({
        status: 'pending',
        total_amount: 0,
        paid_amount: 0,
        access_cutoff_date: longPastCutoff,
      })
    ).toBe(false);

    // A real unpaid balance with the same past cutoff still blocks.
    expect(
      _isBlockingInvoice({
        status: 'pending',
        total_amount: 140,
        paid_amount: 0,
        access_cutoff_date: longPastCutoff,
      })
    ).toBe(true);
  });

  test('suspends invoice student when fallback due-date cutoff has passed', async () => {
    const db = buildFirestore({
      invoices: {
        inv1: {
          parent_id: 'parent_1',
          student_id: 'student_from_invoice',
          status: 'pending',
          total_amount: 100,
          paid_amount: 0,
          due_date: ts(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)),
        },
      },
      users: {
        parent_1: {children_ids: []},
        student_from_invoice: {user_type: 'Student'},
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');

    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].data.access_suspended).toBe(true);
  });

  test('suspends invoice student even when guardian links are missing', async () => {
    const db = buildFirestore({
      invoices: {
        inv1: {
          parent_id: 'parent_1',
          student_id: 'student_from_invoice',
          status: 'pending',
          total_amount: 100,
          paid_amount: 0,
          access_cutoff_date: ts(new Date(Date.now() - 60 * 1000)),
        },
      },
      users: {
        parent_1: {children_ids: []},
        student_from_invoice: {user_type: 'Student'},
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');

    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].ref).toEqual(
      expect.objectContaining({}),
    );
    expect(db.writes[0].data.access_suspended).toBe(true);
    expect(db.writes[0].options).toEqual({merge: true});
  });

  test('restores linked students when blocking invoice is paid', async () => {
    const db = buildFirestore({
      invoices: {
        inv1: {
          parent_id: 'parent_1',
          student_id: 'student_1',
          status: 'paid',
          total_amount: 100,
          paid_amount: 100,
          access_cutoff_date: ts(new Date(Date.now() - 60 * 1000)),
        },
      },
      users: {
        parent_1: {children_ids: ['student_1']},
        student_1: {guardian_ids: ['parent_1'], access_suspended: true},
      },
    });

    await _recomputeStudentAccess(db, 'parent_1');

    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].data.access_suspended).toBe(false);
    expect(db.writes[0].options).toEqual({merge: true});
  });

  test('extends blocking parent invoices and recomputes access', async () => {
    const extendTo = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const db = buildFirestore({
      invoices: {
        inv1: {
          parent_id: 'parent_1',
          student_id: 'student_1',
          status: 'pending',
          total_amount: 100,
          paid_amount: 0,
          access_cutoff_date: ts(new Date(Date.now() - 60 * 1000)),
        },
        inv2: {
          parentId: 'parent_1',
          studentId: 'student_1',
          status: 'pending',
          totalAmount: 100,
          paidAmount: 0,
          accessCutoffDate: ts(new Date(Date.now() - 60 * 1000)),
        },
        inv3: {
          parent_id: 'parent_1',
          student_id: 'student_1',
          status: 'paid',
          total_amount: 100,
          paid_amount: 100,
          access_cutoff_date: ts(new Date(Date.now() - 60 * 1000)),
        },
      },
      users: {
        admin_uid: {user_type: 'super_admin'},
        parent_1: {children_ids: ['student_1']},
        student_1: {guardian_ids: ['parent_1'], access_suspended: true},
      },
    });
    admin.firestore.mockReturnValue(db);

    const result = await extendStudentAccessCutoff({
      auth: {uid: 'admin_uid'},
      data: {
        parentId: 'parent_1',
        scope: 'parent',
        extendTo: extendTo.toISOString(),
      },
    });

    expect(result.updatedInvoices).toBe(2);
    expect(db.writes.some((write) =>
      write.ref.id === 'student_1' &&
      write.data.access_suspended === false
    )).toBe(true);
  });

  // ── extending before the family is overdue, and ahead of time ───────────

  const DAY = 24 * 60 * 60 * 1000;
  const inDays = (n) => ts(new Date(Date.now() + n * DAY));

  test('an open invoice still inside its time is extended too, a later cutoff is never brought forward', () => {
    const extendTo = new Date(Date.now() + 20 * DAY);
    const open = {status: 'pending', total_amount: 100, paid_amount: 0};
    expect(_needsExtension({...open, access_cutoff_date: inDays(-1)}, extendTo)).toBe(true);
    expect(_needsExtension({...open, access_cutoff_date: inDays(5)}, extendTo)).toBe(true);
    expect(_needsExtension({...open, due_date: inDays(3)}, extendTo)).toBe(true);
    expect(_needsExtension({...open, access_cutoff_date: inDays(30)}, extendTo)).toBe(false);
    expect(_needsExtension({...open, status: 'paid', access_cutoff_date: inDays(5)}, extendTo)).toBe(false);
    expect(_needsExtension({...open, paid_amount: 100, access_cutoff_date: inDays(5)}, extendTo)).toBe(false);
    expect(_needsExtension({...open, status: 'cancelled', access_cutoff_date: inDays(5)}, extendTo)).toBe(false);
    // No due date and no cutoff: it never stops access, nothing to move.
    expect(_needsExtension({...open}, extendTo)).toBe(false);
  });

  const extendFamily = (db, extendTo) => {
    admin.firestore.mockReturnValue(db);
    return extendStudentAccessCutoff({
      auth: {uid: 'admin_uid'},
      data: {parentId: 'parent_1', scope: 'parent', extendTo: extendTo.toISOString()},
    });
  };

  const family = (invoices, grants = {}) =>
    buildFirestore({
      invoices,
      grants,
      users: {
        admin_uid: {user_type: 'admin'},
        parent_1: {children_ids: ['student_1']},
        student_1: {guardian_ids: ['parent_1'], access_suspended: false},
      },
    });

  test('extends a family before it is overdue and keeps the student in class', async () => {
    const extendTo = new Date(Date.now() + 20 * DAY);
    const db = family({
      upcoming: {parent_id: 'parent_1', student_id: 'student_1', status: 'pending', total_amount: 100, paid_amount: 0, due_date: inDays(2), access_cutoff_date: inDays(3)},
      later: {parent_id: 'parent_1', student_id: 'student_1', status: 'pending', total_amount: 100, paid_amount: 0, access_cutoff_date: inDays(40)},
    });

    const result = await extendFamily(db, extendTo);

    expect(result.updatedInvoices).toBe(1);
    const moved = db.writes.find((w) => w.ref.id === 'upcoming');
    expect(moved.data.access_cutoff_date.toDate()).toEqual(extendTo);
    expect(moved.data.access_extended_by).toBe('admin_uid');
    expect(db.writes.some((w) => w.ref.id === 'later')).toBe(false);
    expect(db.writes.find((w) => w.ref.id === 'student_1').data.access_suspended).toBe(false);
  });

  test('records the family grant so invoices issued later keep access, even with nothing open today', async () => {
    const extendTo = new Date(Date.now() + 45 * DAY);
    const db = family({
      paid: {parent_id: 'parent_1', student_id: 'student_1', status: 'paid', total_amount: 100, paid_amount: 100, access_cutoff_date: inDays(-10)},
    });

    const result = await extendFamily(db, extendTo);

    expect(result).toMatchObject({success: true, updatedInvoices: 0, accessGrantedUntil: extendTo.toISOString()});
    const grant = db.writes.find((w) => w.ref.collectionName === 'family_access_grants');
    expect(grant.ref.id).toBe('parent_1');
    expect(grant.data.until.toDate()).toEqual(extendTo);
    expect(grant.data.granted_by).toBe('admin_uid');
  });

  test('a shorter extension never shortens the family grant', async () => {
    const longer = new Date(Date.now() + 60 * DAY);
    const db = family({}, {parent_1: {parent_id: 'parent_1', until: ts(longer), granted_by: 'someone'}});

    const result = await extendFamily(db, new Date(Date.now() + 10 * DAY));

    expect(result.accessGrantedUntil).toBe(longer.toISOString());
    expect(db.writes.some((w) => w.ref.collectionName === 'family_access_grants')).toBe(false);
  });
});

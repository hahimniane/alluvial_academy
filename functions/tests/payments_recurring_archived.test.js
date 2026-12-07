/**
 * The recurring-plan generator never bills a child an admin archived.
 *
 * - Every child on the plan archived: no invoice, the plan moves to the next
 *   period and records why.
 * - Some children archived: the invoice bills only the others.
 * - A child whose account is gone counts as archived (same rule as the monthly
 *   family engine).
 * - Nobody archived: billed exactly as before.
 */
jest.mock('firebase-functions/v2/firestore', () => ({
  onDocumentCreated: (_path, fn) => fn,
}));
jest.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (...args) => args[args.length - 1],
}));
jest.mock('../services/email/senders', () => ({
  sendInvoiceCreatedEmail: jest.fn(async () => true),
  sendPaymentConfirmationEmail: jest.fn(async () => true),
}));

const admin = require('firebase-admin');
const {createFakeFirestore, installOnAdmin} = require('./helpers/fake_firestore');

const line = (studentId, total) => ({
  description: `Tuition - ${studentId}`, quantity: 1, unit_price: total, total, student_id: studentId,
});

const plan = (items, over = {}) => ({
  parent_id: 'parent_a',
  student_id: items[0] && items[0].student_id,
  status: 'active',
  currency: 'USD',
  next_period: '2026-12',
  billing_months: 1,
  due_day: 1,
  base_items: items,
  created_by: 'admin_1',
  ...over,
});

const run = async ({users, plans, grants}) => {
  const db = createFakeFirestore(
    {
      users: {parent_a: {first_name: 'A'}, ...users},
      invoice_counters: {2026: {next: 600}},
      recurring_billing_plans: plans,
      ...(grants ? {family_access_grants: grants} : {}),
    },
    {now: () => new Date('2026-12-01T00:00:00Z')}
  );
  installOnAdmin(admin, db);
  const {_runRecurringInvoiceGeneration} = require('../handlers/payments');
  const result = await _runRecurringInvoiceGeneration({db, now: new Date('2026-12-01T00:00:00Z')});
  return {db, result, invoices: db.store.invoices || {}};
};

describe('recurring plans skip archived students', () => {
  test('every child archived: no invoice, plan moves on and says why', async () => {
    const {db, result, invoices} = await run({
      users: {
        kid_1: {is_active: false},
        kid_2: {archived: true},
        kid_3: {isArchived: true},
      },
      plans: {plan_barry: plan([line('kid_1', 55.92), line('kid_2', 55.92), line('kid_3', 55.92)])},
    });
    expect(invoices['recurring_plan_barry_2026-12']).toBeUndefined();
    expect(result.invoicesCreated).toBe(0);
    expect(result.results).toEqual(
      expect.arrayContaining([expect.objectContaining({planId: 'plan_barry', skipped: true, reason: 'all_students_archived'})])
    );
    const saved = db.store.recurring_billing_plans.plan_barry;
    expect(saved.next_period).toBe('2027-01');
    expect(saved.last_skip_reason).toBe('all_students_archived');
    expect(saved.last_skipped_period).toBe('2026-12');
  });

  test('some children archived: only the others are billed', async () => {
    const {invoices} = await run({
      users: {kid_1: {is_active: false}, kid_2: {is_active: true}},
      plans: {plan_mix: plan([line('kid_1', 60), line('kid_2', 40)])},
    });
    const inv = invoices['recurring_plan_mix_2026-12'];
    expect(inv).toBeDefined();
    expect(inv.total_amount).toBe(40);
    expect(inv.items.map((i) => i.student_id)).toEqual(['kid_2']);
    expect(inv.student_ids).toEqual(['kid_2']);
  });

  test('a child whose account was deleted is not billed', async () => {
    const {invoices, result} = await run({
      users: {},
      plans: {plan_gone: plan([line('kid_gone', 80)])},
    });
    expect(invoices['recurring_plan_gone_2026-12']).toBeUndefined();
    expect(result.invoicesCreated).toBe(0);
  });

  test('nobody archived: billed exactly as before', async () => {
    const {db, invoices, result} = await run({
      users: {kid_1: {is_active: true}, kid_2: {}},
      plans: {plan_ok: plan([line('kid_1', 50), line('kid_2', 30)])},
    });
    const inv = invoices['recurring_plan_ok_2026-12'];
    expect(inv).toMatchObject({parent_id: 'parent_a', total_amount: 80, status: 'pending'});
    expect(result.invoicesCreated).toBe(1);
    expect(db.store.recurring_billing_plans.plan_ok.next_period).toBe('2027-01');
    expect(db.store.recurring_billing_plans.plan_ok.last_skip_reason).toBeUndefined();
  });

  describe('older plans that only name the child on the line', () => {
    const named = (name, total) => ({description: `Tuition - ${name}`, quantity: 1, unit_price: total, total});
    const kid = (first, last, over = {}) => ({user_type: 'student', first_name: first, last_name: last, guardian_ids: ['parent_a'], ...over});

    test('both named children archived: no invoice (INV-2026-623 shape)', async () => {
      const {invoices, result} = await run({
        users: {issa: kid('Issa', 'Diallo', {is_active: false}), aisha: kid('Aisha', 'Diallo', {is_active: false})},
        plans: {plan_named: plan([named('Issa Diallo', 34), named('Aisha Diallo', 34)], {student_id: 'issa'})},
      });
      expect(invoices['recurring_plan_named_2026-12']).toBeUndefined();
      expect(result.invoicesCreated).toBe(0);
    });

    test('one named child archived: only the other is billed, names matched case-insensitively', async () => {
      const {invoices} = await run({
        users: {ib: kid('ibrahim', 'diallo', {is_active: false}), ou: kid('Ousmane', 'Diallo')},
        plans: {plan_named: plan([named('Ibrahim Diallo', 34), named('ousmane  diallo', 68)], {student_id: 'ib'})},
      });
      const inv = invoices['recurring_plan_named_2026-12'];
      expect(inv.total_amount).toBe(68);
      expect(inv.items).toHaveLength(1);
      expect(inv.items[0].description).toMatch(/ousmane/i);
    });

    test('every linked child archived: a leftover unnamed line is not billed either', async () => {
      const {invoices} = await run({
        users: {issa: kid('Issa', 'Diallo', {is_active: false})},
        plans: {plan_named: plan([named('Issa Diallo', 34), {description: 'Quran tutoring', quantity: 1, unit_price: 50, total: 50}], {student_id: 'issa'})},
      });
      // Issa's line comes off; the leftover line names nobody and every child
      // linked to the parent is archived, so there is no one to bill.
      expect(invoices['recurring_plan_named_2026-12']).toBeUndefined();
    });

    test('an unnamed line with an active linked sibling is billed', async () => {
      const {invoices} = await run({
        users: {issa: kid('Issa', 'Diallo', {is_active: false}), awa: kid('Awa', 'Diallo')},
        plans: {plan_named: plan([{description: 'Monthly tuition', quantity: 1, unit_price: 50, total: 50}], {student_id: 'issa'})},
      });
      expect(invoices['recurring_plan_named_2026-12']).toMatchObject({total_amount: 50});
    });

    test('two linked children with the same name: the line is kept (cannot tell which)', async () => {
      const {invoices} = await run({
        users: {a: kid('Fatou', 'Bah', {is_active: false}), b: kid('Fatou', 'Bah')},
        plans: {plan_named: plan([named('Fatou Bah', 40)], {student_id: 'b'})},
      });
      expect(invoices['recurring_plan_named_2026-12']).toMatchObject({total_amount: 40});
    });
    test('unnamed line and the plan child has no account at all: billed (proves nothing)', async () => {
      const {invoices} = await run({
        users: {},
        plans: {plan_ghost: plan([{description: 'Monthly tuition', quantity: 1, unit_price: 50, total: 50}], {student_id: 'nobody'})},
      });
      expect(invoices['recurring_plan_ghost_2026-12']).toMatchObject({total_amount: 50});
    });
  });
});

describe('recurring plans honour access given ahead of time', () => {
  test('the invoice keeps the family\'s access up to the granted day', async () => {
    const {FakeTimestamp} = require('./helpers/fake_firestore');
    const {invoices} = await run({
      users: {kid_1: {is_active: true}},
      plans: {plan_ahead: plan([line('kid_1', 50)], {access_cutoff_days_after_due: 1})},
      grants: {
        parent_a: {
          parent_id: 'parent_a',
          until: FakeTimestamp.fromDate(new Date('2026-12-31T12:00:00Z')),
          granted_at: FakeTimestamp.fromDate(new Date('2026-11-20T15:00:00Z')),
          granted_by: 'admin_1',
        },
      },
    });
    const invoice = invoices['recurring_plan_ahead_2026-12'];
    expect(invoice).toBeDefined();
    expect(invoice.access_cutoff_date.toDate().toISOString()).toBe('2026-12-31T12:00:00.000Z');
    expect(invoice.access_extended_by).toBe('admin_1');
  });

  test('no grant: the cutoff is the due date plus the plan\'s gap, as before', async () => {
    const {invoices} = await run({
      users: {kid_1: {is_active: true}},
      plans: {plan_plain: plan([line('kid_1', 50)], {access_cutoff_days_after_due: 1})},
    });
    const invoice = invoices['recurring_plan_plain_2026-12'];
    const due = invoice.due_date.toDate().getTime();
    expect(invoice.access_cutoff_date.toDate().getTime() - due).toBe(24 * 60 * 60 * 1000);
    expect(invoice.access_extended_at).toBeUndefined();
  });
});

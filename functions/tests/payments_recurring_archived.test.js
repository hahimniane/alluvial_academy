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

const run = async ({users, plans}) => {
  const db = createFakeFirestore(
    {
      users: {parent_a: {first_name: 'A'}, ...users},
      invoice_counters: {2026: {next: 600}},
      recurring_billing_plans: plans,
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
});

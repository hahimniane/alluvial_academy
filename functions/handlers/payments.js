const functions = require('firebase-functions');
const admin = require('firebase-admin');
const { shiftsByIds } = require('../utils/shifts_in_range');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');

const { createPayoneerClient } = require('../services/payoneer/client');
const stripeCheckout = require('../services/stripe/checkout');
const { checkoutReturnUrls } = require('../utils/checkout_return');
const payLinks = require('../services/payment_links');
const { generateInvoiceFromShifts } = require('../utils/invoice_generator');
const {applyStudentDiscounts} = require('../utils/student_discounts');
const {
  loadBillingSettings,
  oldGeneratorShouldSkipFamily
} = require('../utils/finance_billing_gate');
const {isArchivedStudent} = require('../utils/archived_student');
const accessGrants = require('../utils/access_grants');
const { generateInvoicePdfBuffer } = require('../utils/invoice_pdf');
const {
  findMonthlyInvoiceClash,
  monthOfDate
} = require('../utils/finance_invoice_math');
const { invoiceMonthOf } = require('../utils/finance_invoice_month');
const {
  assertMonthOpen: assertFinanceMonthOpen,
  assertMonthOpenInTransaction
} = require('../utils/finance_lock');
const {
  sendInvoiceCreatedEmail,
  sendPaymentConfirmationEmail
} = require('../services/email/senders');
const {
  applyDecisionAuditWrites,
  buildDecisionAuditWrites,
  resolveDecisionActor
} = require('../services/decision_audit');

const _isAdminRole = (data) => {
  if (!data) return false;
  const role = (data.role || '').toString().trim().toLowerCase();
  const userType = (data.user_type || data.userType || '')
    .toString()
    .trim()
    .toLowerCase();
  return (
    role === 'admin' ||
    role === 'super_admin' ||
    userType === 'admin' ||
    userType === 'super_admin' ||
    data.is_admin === true ||
    data.isAdmin === true ||
    data.is_super_admin === true ||
    data.isSuperAdmin === true ||
    data.is_admin_teacher === true
  );
};

const _isAdminUid = async (uid) => {
  if (!uid) return false;
  const doc = await admin.firestore().collection('users').doc(uid).get();
  if (!doc.exists) return false;
  return _isAdminRole(doc.data());
};

const _invoiceAccessIds = (invoice = {}) => ({
  parentId: (invoice.parent_id || invoice.parentId || '').toString().trim(),
  studentId: (invoice.student_id || invoice.studentId || '').toString().trim(),
  payerId: (invoice.payer_id || invoice.payerId || '').toString().trim(),
});

const _canUserPayInvoice = ({uid, isAdmin = false, invoice = {}}) => {
  if (isAdmin) return true;
  const normalizedUid = (uid || '').toString().trim();
  if (!normalizedUid) return false;

  const {parentId, studentId, payerId} = _invoiceAccessIds(invoice);
  return [parentId, studentId, payerId].some((id) => id === normalizedUid);
};

const _assertStripeConfiguration = () => {
  try {
    return stripeCheckout.assertStripeConfiguration();
  } catch (error) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      error.message || String(error)
    );
  }
};

const _toNumber = (value) => {
  if (value == null) return 0;
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  return isNaN(parsed) ? 0 : parsed;
};

const _chunk = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
};

const _normalizeBillingMonths = (value) => {
  const parsed = Math.round(_toNumber(value) || 1);
  return Math.min(24, Math.max(1, parsed));
};

const _normalizeInvoiceItems = (rawItems) => {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((i) => {
    const quantity = _toNumber(i.quantity) || 1;
    const unitPrice = _toNumber(i.unit_price ?? i.unitPrice);
    const explicitTotal = _toNumber(i.total);
    const total = explicitTotal || Number((quantity * unitPrice).toFixed(2));
    // student_id says which child this line bills. Without it an invoice can
    // only be attributed to the family as a whole, which is why a sibling's
    // unpaid balance used to suspend every child.
    const studentId = (i.student_id ?? i.studentId ?? '').toString().trim();
    return {
      description: (i.description || '').toString(),
      quantity,
      unit_price: unitPrice,
      total,
      ...(studentId ? {student_id: studentId} : {}),
      shift_ids: Array.isArray(i.shift_ids || i.shiftIds)
        ? i.shift_ids || i.shiftIds
        : []
    };
  });
};

/** The distinct children billed by these line items, in first-seen order. */
const _billedStudentIds = (items) => {
  const seen = [];
  for (const item of items || []) {
    const id = (item.student_id ?? item.studentId ?? '').toString().trim();
    if (id && !seen.includes(id)) seen.push(id);
  }
  return seen;
};

// The set of students a recurring plan bills: the base_items' student_ids when
// present, otherwise the plan's single student_id. Used to tell whether two
// plans cover the identical enrollment.
const _planStudentSet = (plan = {}) =>
  new Set(
    Array.isArray(plan.base_items) && plan.base_items.length
      ? plan.base_items.map((it) => it && it.student_id).filter(Boolean)
      : [plan.student_id].filter(Boolean)
  );

// Returns the first existing plan that bills the exact same student set as the
// one about to be created, or null when there is none. Exact-set equality is
// deliberate: it blocks re-creating a plan for the identical enrollment, never
// a genuinely different one (e.g. a second child, or one child vs. the whole
// family). Pure, so the duplicate rule is unit-tested without Firestore.
const _findDuplicateActivePlan = ({studentIds = [], existingPlans = []}) => {
  const want = new Set((studentIds || []).filter(Boolean));
  if (want.size === 0) return null;
  for (const plan of existingPlans) {
    const have = _planStudentSet(plan);
    if (have.size !== want.size) continue;
    let same = true;
    for (const s of want) {
      if (!have.has(s)) {
        same = false;
        break;
      }
    }
    if (same) return plan;
  }
  return null;
};

const _normalizePeriod = (value) => {
  const raw = (value || '').toString().trim();
  const match = raw.match(/(\d{4})-(\d{2})/);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `${match[1]}-${String(month).padStart(2, '0')}`;
};

const _periodToDate = (period) => {
  const normalized = _normalizePeriod(period);
  if (!normalized) return null;
  const [year, month] = normalized.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1));
};

const _isCancelledInvoice = (invoice) =>
  ((invoice && invoice.status) || '').toString().trim().toLowerCase() ===
  'cancelled';

const _formatPeriodDate = (date) =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

const _addMonthsToPeriod = (period, months) => {
  const date = _periodToDate(period);
  if (!date) return null;
  return _formatPeriodDate(
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1))
  );
};

const _comparePeriods = (a, b) => {
  const aDate = _periodToDate(a);
  const bDate = _periodToDate(b);
  if (!aDate || !bDate) return 0;
  return aDate.getTime() - bDate.getTime();
};

const _periodMonthLabel = (period) => {
  const date = _periodToDate(period);
  if (!date) return period || '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
};

const _periodRangeLabel = (periodStart, periodEnd) => {
  if (!periodStart || !periodEnd || periodStart === periodEnd) {
    return _periodMonthLabel(periodStart || periodEnd);
  }
  return `${_periodMonthLabel(periodStart)} - ${_periodMonthLabel(periodEnd)}`;
};

const _dateForPeriodDay = (period, day) => {
  const date = _periodToDate(period);
  if (!date) return new Date();
  const safeDay = Math.min(
    Math.max(1, Math.round(_toNumber(day) || 1)),
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  );
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), safeDay)
  );
};

const _itemsForBillingPeriod = ({
  items,
  billingMonths,
  periodLabel,
  alreadyExpanded = false
}) => {
  return _normalizeInvoiceItems(items).map((item) => {
    const baseTotal = _toNumber(item.total);
    const total = alreadyExpanded
      ? baseTotal
      : Number((baseTotal * billingMonths).toFixed(2));
    return {
      ...item,
      description: periodLabel
        ? `${item.description} · ${periodLabel}`
        : item.description,
      unit_price: total,
      total
    };
  });
};

const _toDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === 'function') return value.toDate();
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
};

const _displayNameForUser = (data) =>
  [data?.first_name, data?.last_name].filter(Boolean).join(' ').trim() ||
  [data?.firstName, data?.lastName].filter(Boolean).join(' ').trim() ||
  data?.display_name ||
  data?.displayName ||
  data?.name ||
  'Parent / Guardian';

const _displayNameById = async (db, userId) => {
  const id = (userId || '').toString().trim();
  if (!id) return null;
  const snap = await db.collection('users').doc(id).get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  const name = _displayNameForUser(data);
  return name === 'Parent / Guardian' ? null : name;
};

const _formatMoney = (amount, currency) => {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: (currency || 'USD').toString().toUpperCase()
    }).format(amount);
  } catch (error) {
    return `${currency || 'USD'} ${amount.toFixed(2)}`;
  }
};

const _formatDueDate = (value) => {
  const dueDate = _toDate(value);
  if (!dueDate) return '';
  return dueDate.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
};

const _appUrl = () =>
  (
    process.env.APP_URL ||
    process.env.PUBLIC_APP_URL ||
    'https://alluwaleducationhub.org'
  ).trim();

const _invoicePdfAttachment = ({
  invoiceNumber,
  invoice,
  parentName,
  studentName
}) => {
  const filename = `${invoiceNumber || 'invoice'}.pdf`.replace(
    /[^a-zA-Z0-9._-]/g,
    '_'
  );
  const content = generateInvoicePdfBuffer({
    ...invoice,
    id: invoice?.id,
    invoiceNumber,
    parentName,
    studentName
  });

  return {
    filename,
    content,
    contentType: 'application/pdf'
  };
};

const _paymentMethodLabel = (value) => {
  const method = (value || '').toString().trim().toLowerCase();
  if (method === 'stripe') return 'Card / Stripe';
  if (method === 'payoneer') return 'Payoneer';
  if (method === 'zelle') return 'Zelle';
  if (method === 'cash_app' || method === 'cashapp') return 'Cash App';
  if (method === 'bank_transfer') return 'Bank transfer';
  if (method === 'moneygram') return 'MoneyGram';
  if (method === 'western_union') return 'Western Union';
  if (method === 'cash') return 'Cash';
  if (method === 'check') return 'Check';
  if (!method) return '';
  return method.charAt(0).toUpperCase() + method.slice(1);
};

const _normalizeManualPaymentMethod = (value) => {
  const raw = (value || '').toString().trim().toLowerCase();
  const compact = raw.replace(/[\s-]+/g, '_');
  switch (compact) {
    case 'zelle':
      return 'zelle';
    case 'cashapp':
    case 'cash_app':
      return 'cash_app';
    case 'bank':
    case 'bank_transfer':
    case 'wire':
    case 'wire_transfer':
      return 'bank_transfer';
    case 'moneygram':
      return 'moneygram';
    case 'westernunion':
    case 'western_union':
      return 'western_union';
    case 'cash':
      return 'cash';
    case 'check':
    case 'cheque':
      return 'check';
    case 'other':
      return 'other';
    default:
      return raw ? 'other' : '';
  }
};

const _notifyPaymentCompleted = async (db, paymentId, paymentInfo) => {
  const parentId = (paymentInfo.parentId || '').toString().trim();
  const studentId = (paymentInfo.studentId || '').toString().trim();
  const recipientIds = [...new Set([parentId, studentId].filter(Boolean))];

  if (recipientIds.length === 0) {
    console.warn(
      `[payments] Payment ${paymentId} has no parent or student id; skipping confirmation email.`
    );
    return { success: false, reason: 'missing_recipient_id' };
  }

  let payerId = null;
  let userSnap = null;
  for (const candidateId of recipientIds) {
    const candidateSnap = await db.collection('users').doc(candidateId).get();
    if (candidateSnap.exists) {
      payerId = candidateId;
      userSnap = candidateSnap;
      break;
    }
  }

  if (!payerId || !userSnap) {
    console.warn(
      `[payments] Payment ${paymentId} recipient not found; checked ${recipientIds.join(', ')}.`
    );
    return { success: false, reason: 'recipient_not_found' };
  }

  const userData = userSnap.data() || {};
  const email = (userData['e-mail'] || userData.email || '').toString().trim();
  if (!email) {
    return { success: false, reason: 'recipient_has_no_email', payerId };
  }

  // Attach the invoice as it now stands — the PDF renders "Paid" and
  // "Remaining Balance", so post-payment it is effectively a paid-invoice
  // receipt. Built separately and guarded: the receipt matters more than the
  // attachment, so a PDF problem must never stop the email going out.
  let receiptAttachments = [];
  try {
    const invoiceSnap = await db
      .collection('invoices')
      .doc(paymentInfo.invoiceId)
      .get();
    if (invoiceSnap.exists) {
      const invoice = invoiceSnap.data() || {};
      receiptAttachments = [
        _invoicePdfAttachment({
          invoiceNumber: paymentInfo.invoiceNumber,
          invoice: {...invoice, id: invoiceSnap.id},
          parentName: parentId ? await _displayNameById(db, parentId) : null,
          studentName: studentId ? await _displayNameById(db, studentId) : null
        })
      ];
    }
  } catch (error) {
    console.error(
      `[payments] Could not build receipt PDF for ${paymentId}; sending receipt without it:`,
      error
    );
  }

  // A receipt that fails must not vanish. Previously a throw here escaped to the
  // caller before any record was written, so a captured payment could leave no
  // trace of the missing receipt except a log line — which is exactly how the
  // Hostinger mailbox block went unnoticed.
  let emailError = null;
  try {
    await sendPaymentConfirmationEmail({
      email,
      displayName: _displayNameForUser(userData),
      invoiceNumber: paymentInfo.invoiceNumber,
      amountPaid: _formatMoney(paymentInfo.amount, paymentInfo.currency),
      paymentDate: _formatDueDate(new Date()),
      paymentMethod: _paymentMethodLabel(paymentInfo.paymentMethod),
      appUrl: _appUrl(),
      attachments: receiptAttachments
    });
  } catch (error) {
    emailError = error.message || String(error);
    console.error(
      `[payments] Payment ${paymentId} was captured but its receipt to ${email} failed:`,
      error
    );
    try {
      await db.collection('payments').doc(paymentId).set(
        {
          receipt_email_status: 'failed',
          receipt_email_error: emailError,
          receipt_email_to: email,
          receipt_email_failed_at: admin.firestore.FieldValue.serverTimestamp()
        },
        {merge: true}
      );
    } catch (markError) {
      console.error(
        `[payments] Could not flag receipt failure on payment ${paymentId}:`,
        markError
      );
    }
  }

  try {
    await db.collection('notification_history').add({
      sentBy: 'system',
      sentAt: admin.firestore.FieldValue.serverTimestamp(),
      recipientType: 'individual',
      recipientIds: [payerId],
      title: 'Payment received',
      body: `Payment received for ${paymentInfo.invoiceNumber}. Amount: ${_formatMoney(paymentInfo.amount, paymentInfo.currency)}.`,
      additionalData: {
        type: 'payment_completed',
        paymentId,
        invoiceId: paymentInfo.invoiceId,
        invoiceNumber: paymentInfo.invoiceNumber
      },
      emailRequested: true,
      results: {
        totalRecipients: 1,
        fcmSuccess: 0,
        fcmFailed: 0,
        emailsSent: emailError ? 0 : 1,
        emailsFailed: emailError ? 1 : 0
      },
      ...(emailError ? {error: emailError} : {})
    });
  } catch (error) {
    console.error(
      `[payments] Failed to save payment confirmation history for ${paymentId}:`,
      error
    );
  }

  if (emailError) {
    return {
      success: false,
      reason: 'receipt_email_failed',
      error: emailError,
      payerId,
      emailSent: false
    };
  }

  return { success: true, payerId, emailSent: true };
};

const _tokensForUser = (userData) => {
  const tokenSet = new Set();
  const fcmTokens = Array.isArray(userData?.fcmTokens)
    ? userData.fcmTokens
    : [];
  for (const tokenData of fcmTokens) {
    if (tokenData?.token) tokenSet.add(tokenData.token);
  }
  if (userData?.fcmToken) tokenSet.add(userData.fcmToken);
  return [...tokenSet];
};

const _sendInvoicePushNotification = async ({
  userId,
  userData,
  invoiceId,
  invoiceNumber,
  amountDue
}) => {
  const tokens = _tokensForUser(userData);
  if (tokens.length === 0) {
    return { sent: false, reason: 'no_fcm_tokens' };
  }

  const title = 'New invoice available';
  const body = `${invoiceNumber} is ready. Amount due: ${amountDue}.`;
  const response = await admin.messaging().sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: {
      type: 'invoice_created',
      invoiceId: String(invoiceId),
      invoiceNumber: String(invoiceNumber),
      click_action: 'FLUTTER_NOTIFICATION_CLICK'
    },
    android: {
      priority: 'high',
      notification: {
        channelId: 'high_importance_channel',
        sound: 'default'
      }
    },
    apns: {
      payload: {
        aps: {
          sound: 'default',
          badge: 1
        }
      }
    }
  });

  const tokensToRemove = [];
  response.responses.forEach((result, index) => {
    const code = result.error?.code;
    if (
      !result.success &&
      (code === 'messaging/invalid-registration-token' ||
        code === 'messaging/registration-token-not-registered')
    ) {
      tokensToRemove.push(tokens[index]);
    }
  });

  if (tokensToRemove.length > 0) {
    const currentTokens = Array.isArray(userData.fcmTokens)
      ? userData.fcmTokens
      : [];
    const update = {
      fcmTokens: currentTokens.filter(
        (entry) => entry?.token && !tokensToRemove.includes(entry.token)
      )
    };
    if (userData.fcmToken && tokensToRemove.includes(userData.fcmToken)) {
      update.fcmToken = admin.firestore.FieldValue.delete();
    }
    await admin
      .firestore()
      .collection('users')
      .doc(userId)
      .set(update, { merge: true });
  }

  return {
    sent: response.successCount > 0,
    successCount: response.successCount,
    failureCount: response.failureCount
  };
};

const _notifyInvoiceRecipient = async (db, invoiceId, invoice) => {
  const parentId = (
    invoice?.parent_id ||
    invoice?.parentId ||
    invoice?.payer_id ||
    invoice?.payerId ||
    ''
  )
    .toString()
    .trim();
  const studentId = (invoice?.student_id || invoice?.studentId || '')
    .toString()
    .trim();
  const recipientIds = [...new Set([parentId, studentId].filter(Boolean))];

  if (recipientIds.length === 0) {
    console.warn(
      `[payments] Invoice ${invoiceId} has no parent or student id; skipping notification.`
    );
    return { success: false, reason: 'missing_payer_id' };
  }

  let payerId = null;
  let userSnap = null;
  for (const candidateId of recipientIds) {
    const candidateSnap = await db.collection('users').doc(candidateId).get();
    if (candidateSnap.exists) {
      payerId = candidateId;
      userSnap = candidateSnap;
      break;
    }
  }

  if (!payerId || !userSnap) {
    console.warn(
      `[payments] Invoice ${invoiceId} payer not found; checked ${recipientIds.join(', ')}.`
    );
    return { success: false, reason: 'payer_not_found' };
  }

  const userData = userSnap.data() || {};
  const email = (userData['e-mail'] || userData.email || '').toString().trim();
  const displayName = _displayNameForUser(userData);
  const parentName = parentId ? await _displayNameById(db, parentId) : null;
  const studentName = studentId ? await _displayNameById(db, studentId) : null;
  const invoiceNumber = (
    invoice.invoice_number ||
    invoice.invoiceNumber ||
    invoiceId
  ).toString();
  const totalAmount = _toNumber(invoice.total_amount ?? invoice.totalAmount);
  const paidAmount = _toNumber(invoice.paid_amount ?? invoice.paidAmount);
  const currency = (invoice.currency || 'USD').toString();
  const amountDue = _formatMoney(
    Math.max(0, totalAmount - paidAmount),
    currency
  );
  const dueDate = _formatDueDate(invoice.due_date || invoice.dueDate);
  const accessCutoffDate = _formatDueDate(
    invoice.access_cutoff_date || invoice.accessCutoffDate
  );

  // Every invoice email carries a pay-now link. Invoices created before
  // payment links existed get a token minted here on first send.
  let payLinkUrl = '';
  try {
    const linkStatus = (invoice.pay_link_status || payLinks.PAY_LINK_ACTIVE)
      .toString()
      .trim()
      .toLowerCase();
    if (linkStatus !== payLinks.PAY_LINK_CANCELLED) {
      const token = await payLinks.ensurePayLinkToken(db, invoiceId, invoice);
      payLinkUrl = payLinks.buildPayLinkUrl(token);
    }
  } catch (error) {
    console.error(
      `[payments] Failed to resolve payment link for ${invoiceId}:`,
      error
    );
  }

  const result = {
    success: true,
    payerId,
    emailSent: false,
    pushSent: false,
    errors: []
  };

  if (email) {
    try {
      const attachment = _invoicePdfAttachment({
        invoiceNumber,
        invoice,
        parentName: parentName || (parentId ? displayName : null),
        studentName: studentName || studentId
      });
      await sendInvoiceCreatedEmail({
        email,
        displayName,
        invoiceNumber,
        amountDue,
        dueDate,
        accessCutoffDate,
        appUrl: _appUrl(),
        payLinkUrl,
        attachments: [attachment]
      });
      result.emailSent = true;
    } catch (error) {
      console.error(
        `[payments] Failed to send invoice email for ${invoiceId}:`,
        error
      );
      result.errors.push(`email: ${error.message}`);
    }
  } else {
    result.errors.push('email: payer has no email');
  }

  try {
    const pushResult = await _sendInvoicePushNotification({
      userId: payerId,
      userData,
      invoiceId,
      invoiceNumber,
      amountDue
    });
    result.pushSent = pushResult.sent === true;
    result.push = pushResult;
  } catch (error) {
    console.error(
      `[payments] Failed to send invoice app notification for ${invoiceId}:`,
      error
    );
    result.errors.push(`push: ${error.message}`);
  }

  try {
    await db.collection('notification_history').add({
      sentBy: 'system',
      sentAt: admin.firestore.FieldValue.serverTimestamp(),
      recipientType: 'individual',
      recipientIds: [payerId],
      title: 'New invoice available',
      body: `${invoiceNumber} is ready. Amount due: ${amountDue}.`,
      additionalData: {
        type: 'invoice_created',
        invoiceId,
        invoiceNumber
      },
      emailRequested: true,
      results: {
        totalRecipients: 1,
        fcmSuccess: result.pushSent ? 1 : 0,
        fcmFailed: result.pushSent ? 0 : 1,
        emailsSent: result.emailSent ? 1 : 0,
        emailsFailed: result.emailSent ? 0 : 1
      }
    });
  } catch (error) {
    console.error(
      `[payments] Failed to save invoice notification history for ${invoiceId}:`,
      error
    );
  }

  return result;
};

const _invoiceNotificationSucceeded = (result) =>
  result?.success === true &&
  (result.emailSent === true || result.pushSent === true);

const _invoiceNotificationUpdate = (result) => {
  const succeeded = _invoiceNotificationSucceeded(result);
  return {
    notification_status: succeeded ? 'sent' : 'failed',
    notification_result: {
      success: result?.success === true,
      reason: result?.reason || null,
      payer_id: result?.payerId || null,
      email_sent: result?.emailSent === true,
      push_sent: result?.pushSent === true,
      errors: Array.isArray(result?.errors) ? result.errors : [],
      push: result?.push || null
    },
    notification_sent_at: succeeded
      ? admin.firestore.FieldValue.serverTimestamp()
      : null,
    notification_failed_at: succeeded
      ? null
      : admin.firestore.FieldValue.serverTimestamp(),
    updated_at: admin.firestore.FieldValue.serverTimestamp()
  };
};

const _nextInvoiceNumber = async (tx, year) => {
  const counterRef = admin
    .firestore()
    .collection('invoice_counters')
    .doc(String(year));
  const counterSnap = await tx.get(counterRef);
  const currentNext = counterSnap.exists
    ? _toNumber(counterSnap.data().next)
    : 1;
  const next = currentNext + 1;
  tx.set(
    counterRef,
    {
      next,
      updated_at: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );
  const padded = String(currentNext).padStart(3, '0');
  return `INV-${year}-${padded}`;
};

// 'monthly' (tuition) or 'one_off' (books, exam fee...); anything else means
// the caller did not say, which keeps the pre-finance behaviour.
const _normalizeRequestedKind = (value) => {
  const kind = (value || '').toString().trim().toLowerCase();
  if (kind === 'monthly' || kind === 'monthly_tuition') return 'monthly';
  if (kind === 'one_off' || kind === 'one-off' || kind === 'oneoff') return 'one_off';
  return null;
};

const createInvoice = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const uid = request.auth.uid;
  const isAdmin = await _isAdminUid(uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Admin access required'
    );
  }

  const data = request.data || {};
  const parentId = (data.parentId || data.parent_id || '').toString().trim();
  const studentId = (data.studentId || data.student_id || '').toString().trim();
  const currency = (data.currency || 'USD').toString().trim();
  const shiftIds = Array.isArray(data.shiftIds || data.shift_ids)
    ? data.shiftIds || data.shift_ids
    : [];
  const billingMonths = _normalizeBillingMonths(
    data.billingMonths || data.billing_months
  );
  const baseItems = _normalizeInvoiceItems(data.baseItems || data.base_items);
  const recurringConfig =
    data.recurring && typeof data.recurring === 'object'
      ? data.recurring
      : {};
  const shouldCreateRecurringPlan =
    recurringConfig.enabled === true ||
    data.createRecurringPlan === true ||
    data.create_recurring_plan === true;

  // Parse optional access cutoff date (ISO string from client)
  const rawAccessCutoff = data.accessCutoffDate || data.access_cutoff_date;
  let accessCutoffTimestamp = null;
  if (rawAccessCutoff) {
    const parsed = new Date(rawAccessCutoff);
    if (!isNaN(parsed.getTime())) {
      accessCutoffTimestamp = admin.firestore.Timestamp.fromDate(parsed);
    }
  }

  if (!parentId || !studentId) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing required fields: parentId, studentId'
    );
  }

  if (shouldCreateRecurringPlan && shiftIds.length > 0) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Recurring billing requires explicit invoice items'
    );
  }

  let invoicePayload = null;

  if (shiftIds.length > 0) {
    const shifts = [];
    const db = admin.firestore();
    // Live + archived: an invoice for classes older than 60 days must still
    // find every one of them.
    for (const doc of await shiftsByIds(db, shiftIds)) {
      shifts.push({ id: doc.id, ...doc.data() });
    }

    invoicePayload = generateInvoiceFromShifts({
      shifts,
      parentId,
      studentId,
      period: data.period,
      currency
    });

    // Same discount treatment as the item-based path below.
    invoicePayload.items = await applyStudentDiscounts(
      db,
      invoicePayload.items,
      _periodToDate(invoicePayload.period_start || invoicePayload.period),
      db,
      parentId
    );
    invoicePayload.total_amount = Number(
      invoicePayload.items.reduce((sum, i) => sum + _toNumber(i.total), 0).toFixed(2)
    );
  } else if (Array.isArray(data.items) && data.items.length > 0) {
    const baseLineItems = _normalizeInvoiceItems(data.items);
    const periodFromRequest = (data.period || data.period_label || '')
      .toString()
      .trim();
    const periodStart =
      _normalizePeriod(data.periodStart || data.period_start) ||
      _normalizePeriod(periodFromRequest);

    // Student discounts arrive as their own line, so the total below picks
    // them up without a separate discount field to keep in step.
    const items = await applyStudentDiscounts(
      admin.firestore(),
      baseLineItems,
      _periodToDate(periodStart),
      admin.firestore(),
      parentId
    );
    const totalAmount = Number(
      items.reduce((sum, i) => sum + _toNumber(i.total), 0).toFixed(2)
    );
    const periodEnd =
      _normalizePeriod(data.periodEnd || data.period_end) ||
      (periodStart
        ? _addMonthsToPeriod(periodStart, billingMonths - 1)
        : null);

    // Accept an explicit due date from the client (ISO string); fall back to 7 days from now.
    const rawDueDate = data.dueDate || data.due_date;
    let dueDateTimestamp;
    if (rawDueDate) {
      const parsed = new Date(rawDueDate);
      dueDateTimestamp = isNaN(parsed.getTime())
        ? null
        : admin.firestore.Timestamp.fromDate(parsed);
    }

    // Attribute the invoice to the children actually billed. When no line
    // carries a student_id (older clients), student_ids is omitted and the
    // invoice is treated family-wide, exactly as before.
    const billedStudentIds = _billedStudentIds(items);

    invoicePayload = {
      parent_id: parentId,
      student_id: billedStudentIds[0] || studentId,
      ...(billedStudentIds.length ? {student_ids: billedStudentIds} : {}),
      status: 'pending',
      total_amount: totalAmount,
      paid_amount: 0,
      currency,
      issued_date: admin.firestore.FieldValue.serverTimestamp(),
      due_date: dueDateTimestamp || null,
      access_cutoff_date: accessCutoffTimestamp || null,
      items,
      base_items: baseItems,
      shift_ids: [],
      period: periodFromRequest || null,
      period_start: periodStart,
      period_end: periodEnd,
      billing_months: billingMonths
    };
  } else {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Provide shiftIds or items to create an invoice'
    );
  }

  // Finance: a request may say what it bills. Monthly tuition is one invoice
  // per family per month (checked inside the transaction below); a one-off
  // charge just records the month it belongs to. Requests that say nothing
  // behave exactly as before.
  const requestedKind = _normalizeRequestedKind(data.kind);
  let billingMonth = null;
  if (requestedKind) {
    billingMonth =
      _normalizePeriod(data.billingMonth || data.billing_month) ||
      _normalizePeriod(invoicePayload.period_start) ||
      _normalizePeriod(invoicePayload.period);
    if (requestedKind === 'monthly' && !billingMonth) {
      throw new functions.https.HttpsError(
        'invalid-argument',
        'Monthly tuition needs a billing month (yyyy-MM).'
      );
    }
    if (!billingMonth) billingMonth = monthOfDate(new Date());
  }

  const db = admin.firestore();
  // A request that names the month it bills cannot add to a closed month.
  const lockMonth =
    billingMonth || _normalizePeriod(data.billingMonth || data.billing_month);
  if (lockMonth) {
    await assertFinanceMonthOpen(db, lockMonth);
  }
  const creator = await resolveDecisionActor(db, uid);
  const invoiceRef = db.collection('invoices').doc();
  const recurringPlanRef = shouldCreateRecurringPlan
    ? db.collection('recurring_billing_plans').doc()
    : null;

  const allowDuplicatePlan =
    data.allowDuplicatePlan === true || data.allow_duplicate_plan === true;

  const result = await db.runTransaction(async (tx) => {
    const now = new Date();

    // Guard against duplicate recurring plans for the same family + students.
    // Admins have more than once created a second plan for an enrollment that
    // already had one — seconds apart — and every month both plans billed the
    // parent. This read runs before any write so two simultaneous creates can
    // not both slip through. An exact match on the billed-student set is the
    // conservative test: it blocks re-creating a plan for the identical
    // enrollment, never a genuinely different one. allowDuplicatePlan is the
    // explicit way to override when a second plan really is intended.
    if (recurringPlanRef && !allowDuplicatePlan) {
      const existingActive = await tx.get(
        db
          .collection('recurring_billing_plans')
          .where('parent_id', '==', invoicePayload.parent_id)
          .where('status', '==', 'active')
      );
      const clash = _findDuplicateActivePlan({
        studentIds: Array.isArray(invoicePayload.student_ids) &&
          invoicePayload.student_ids.length
          ? invoicePayload.student_ids
          : [invoicePayload.student_id],
        existingPlans: existingActive.docs.map((d) => d.data() || {})
      });
      if (clash) {
        throw new functions.https.HttpsError(
          'already-exists',
          `An active recurring plan already exists for this family and student ` +
            `(${clash.total_amount} ${clash.currency || 'USD'} each ${clash.interval || 'month'}). ` +
            `Edit that plan instead of creating another, or set allowDuplicatePlan to create a second one on purpose.`
        );
      }
    }

    // One monthly tuition invoice per family per month. The query is read
    // inside the transaction, so two simultaneous creates cannot both pass.
    if (requestedKind === 'monthly') {
      const sameFamily = await tx.get(
        db.collection('invoices').where('parent_id', '==', invoicePayload.parent_id)
      );
      const clash = findMonthlyInvoiceClash({
        invoices: sameFamily.docs.map((d) => ({ id: d.id, ...d.data() })),
        month: billingMonth
      });
      if (clash) {
        throw new functions.https.HttpsError(
          'already-exists',
          `Already billed: ${clash.invoice_number || clash.id} is this family's ` +
            `tuition invoice for ${billingMonth}. Open it instead of creating another.`
        );
      }
    }

    // Read before the invoice number: that bumps a counter, and a
    // transaction allows no reads after its first write.
    const grant = accessGrants.grantFromSnap(
      await tx.get(accessGrants.grantRef(db, invoicePayload.parent_id))
    );
    const invoiceNumber = await _nextInvoiceNumber(tx, now.getUTCFullYear());
    const dueDate =
      invoicePayload.due_date ||
      admin.firestore.Timestamp.fromDate(
        new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
      );
    const dueDateValue = _toDate(dueDate) || now;
    const accessCutoffDate =
      invoicePayload.access_cutoff_date ||
      admin.firestore.Timestamp.fromDate(
        new Date(dueDateValue.getTime() + 24 * 60 * 60 * 1000)
      );
    const accessCutoffValue = _toDate(accessCutoffDate);
    // The family may already have access to a later day ("Extend access…").
    // The recurring plan below keeps the invoice's own gap, not the grant's.
    const grantedCutoff = accessGrants.cutoffWithGrant(accessCutoffValue, grant);
    const planBaseItems =
      invoicePayload.base_items && invoicePayload.base_items.length > 0
        ? invoicePayload.base_items
        : invoicePayload.items || [];
    const nextPeriod = invoicePayload.period_start
      ? _addMonthsToPeriod(
          invoicePayload.period_start,
          invoicePayload.billing_months || 1
        )
      : null;

    const invoiceData = {
      invoice_number: invoiceNumber,
      parent_id: invoicePayload.parent_id,
      student_id: invoicePayload.student_id,
      ...(Array.isArray(invoicePayload.student_ids) &&
      invoicePayload.student_ids.length
        ? {student_ids: invoicePayload.student_ids}
        : {}),
      status: invoicePayload.status,
      total_amount: invoicePayload.total_amount,
      paid_amount: invoicePayload.paid_amount,
      currency: invoicePayload.currency,
      issued_date:
        invoicePayload.issued_date || admin.firestore.Timestamp.fromDate(now),
      due_date: dueDate,
      access_cutoff_date: grantedCutoff.extended
        ? admin.firestore.Timestamp.fromDate(grantedCutoff.cutoff)
        : accessCutoffDate,
      ...accessGrants.grantedFields(
        grantedCutoff,
        grant,
        admin.firestore.FieldValue.serverTimestamp()
      ),
      items: invoicePayload.items || [],
      shift_ids: invoicePayload.shift_ids || [],
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      created_by: uid,
      created_by_name: creator.name,
      created_by_email: creator.email,
      created_by_kind: creator.kind,
      period: invoicePayload.period || null,
      period_start: invoicePayload.period_start || null,
      period_end: invoicePayload.period_end || null,
      billing_months: invoicePayload.billing_months || 1,
      notification_status: 'pending',
      recurring_plan_id: recurringPlanRef ? recurringPlanRef.id : null,
      ...(requestedKind
        ? { kind: requestedKind, billing_month: billingMonth }
        : {}),
      ...payLinks.newPayLinkFields(uid)
    };

    tx.set(invoiceRef, invoiceData);

    if (recurringPlanRef) {
      tx.set(recurringPlanRef, {
        parent_id: invoicePayload.parent_id,
        student_id: invoicePayload.student_id,
        status: 'active',
        currency: invoicePayload.currency,
        interval: recurringConfig.interval || 'monthly',
        billing_months: invoicePayload.billing_months || 1,
        base_items: planBaseItems,
        total_amount: invoicePayload.total_amount,
        period_start: invoicePayload.period_start || null,
        period_end: invoicePayload.period_end || null,
        next_period: nextPeriod,
        due_day: dueDateValue.getUTCDate(),
        access_cutoff_days_after_due: accessCutoffValue
          ? Math.max(
              0,
              Math.round(
                (accessCutoffValue.getTime() - dueDateValue.getTime()) /
                  (24 * 60 * 60 * 1000)
              )
            )
          : 1,
        last_invoice_id: invoiceRef.id,
        last_invoice_number: invoiceNumber,
        last_generated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: uid,
        created_by_name: creator.name,
        created_by_email: creator.email,
        created_by_kind: creator.kind,
        last_error: null
      });
    }

    return {
      invoiceId: invoiceRef.id,
      invoiceNumber,
      recurringPlanId: recurringPlanRef ? recurringPlanRef.id : null
    };
  });

  return { success: true, ...result };
};

const onInvoiceCreated = onDocumentCreated(
  'invoices/{invoiceId}',
  async (event) => {
    const invoice = event.data?.data();
    if (!invoice) return;

    // Invoices from the finance billing engine (first month / monthly) only
    // reach parents once the owner has switched parent messages on.
    if (invoice.kind === 'first_month' || invoice.kind === 'monthly') {
      const settings = await loadBillingSettings(admin.firestore());
      if (settings.parent_messages_enabled !== true) {
        await event.data.ref.set(
          {
            notification_status: 'suppressed',
            updated_at: admin.firestore.FieldValue.serverTimestamp()
          },
          { merge: true }
        );
        return;
      }
    }

    const result = await _notifyInvoiceRecipient(
      admin.firestore(),
      event.params.invoiceId,
      invoice
    );
    await event.data.ref.set(_invoiceNotificationUpdate(result), {
      merge: true
    });
  }
);

const getParentInvoices = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const data = request.data || {};
  const parentId = (data.parentId || data.parent_id || request.auth.uid || '')
    .toString()
    .trim();
  const status = (data.status || '').toString().trim();
  const limit = Math.min(100, Math.max(1, _toNumber(data.limit) || 50));

  if (!parentId) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing parentId'
    );
  }

  const isAdmin = await _isAdminUid(request.auth.uid);
  if (!isAdmin && request.auth.uid !== parentId) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Cannot read invoices for another user'
    );
  }

  const invoicesCollection = admin.firestore().collection('invoices');
  let query = invoicesCollection.where('parent_id', '==', parentId);
  if (status) {
    query = query.where('status', '==', status);
  }

  const snap = await query.orderBy('due_date', 'desc').limit(limit).get();
  const invoiceById = new Map(
    snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }])
  );

  if (!isAdmin && request.auth.uid === parentId) {
    const studentSnap = await invoicesCollection
      .where('student_id', '==', parentId)
      .limit(limit)
      .get();
    studentSnap.docs.forEach((d) => {
      const invoice = { id: d.id, ...d.data() };
      if (status && invoice.status !== status) return;
      invoiceById.set(d.id, invoice);
    });
  }

  const invoices = Array.from(invoiceById.values())
    .sort((a, b) => {
      const aDue = _toDate(a.due_date || a.dueDate)?.getTime() || 0;
      const bDue = _toDate(b.due_date || b.dueDate)?.getTime() || 0;
      return bDue - aDue;
    })
    .slice(0, limit);
  return { success: true, invoices };
};

/**
 * Shared Firestore transaction: update payment + invoice when a provider reports a final status.
 * @param {FirebaseFirestore.Transaction} tx
 * @param {FirebaseFirestore.Firestore} db
 * @param {FirebaseFirestore.DocumentReference} paymentRef
 * @param {{ status: string, extraPaymentFields?: Record<string, unknown> }} params
 */
const applyPaymentStatusInTransaction = async (
  tx,
  db,
  paymentRef,
  { status, extraPaymentFields = {} }
) => {
  const paymentSnap = await tx.get(paymentRef);
  if (!paymentSnap.exists) {
    throw new Error('Payment not found');
  }
  const payment = paymentSnap.data();
  const invoiceId = (payment.invoice_id || '').toString();
  const invoiceRef = db.collection('invoices').doc(invoiceId);
  const invoiceSnap = await tx.get(invoiceRef);
  if (!invoiceSnap.exists) {
    throw new Error('Invoice not found');
  }

  const currentPaymentStatus = (payment.status || '').toString();
  const amount = _toNumber(payment.amount);
  const invoice = invoiceSnap.data();
  const currentPaid = _toNumber(invoice.paid_amount);
  const total = _toNumber(invoice.total_amount);
  const dueDate = invoice.due_date?.toDate ? invoice.due_date.toDate() : null;

  const normalized = (status || '').toString().trim().toLowerCase();

  if (currentPaymentStatus === 'completed' && normalized === 'completed') {
    return { alreadyProcessed: true };
  }

  if (normalized === 'completed' && _isCancelledInvoice(invoice)) {
    // The card was charged after the invoice was cancelled (a session that was
    // already open). The invoice must stay cancelled and unpaid: record the
    // payment as received, apply none of it, and flag both documents so the
    // money gets refunded.
    console.warn(
      `[payments] Payment ${paymentRef.id} completed on CANCELLED invoice ` +
        `${invoiceId}. Nothing applied; flagged needs_refund.`
    );
    tx.set(
      paymentRef,
      {
        status: 'completed',
        ...extraPaymentFields,
        applied_amount: 0,
        needs_refund: true,
        completed_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    tx.set(
      invoiceRef,
      {
        needs_refund: true,
        refund_due_amount: admin.firestore.FieldValue.increment(amount),
        pay_link_pending: admin.firestore.FieldValue.delete(),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    return {
      updated: true,
      cancelledInvoice: true,
      needsRefund: true,
      invoiceStatus: 'cancelled',
      paymentId: paymentRef.id
    };
  }

  if (normalized === 'completed') {
    // Clamp to what is actually outstanding. Two checkout sessions can be open
    // at once (two tabs, or a manual payment recorded while a session is live),
    // and each is minted for the full balance — without this, both completing
    // would credit the invoice twice.
    const remaining = Number((total - currentPaid).toFixed(2));
    const appliedAmount = Math.max(0, Math.min(amount, Math.max(0, remaining)));
    const overpaidAmount = Number((amount - appliedAmount).toFixed(2));
    const newPaid = Number((currentPaid + appliedAmount).toFixed(2));
    const invoiceStatus =
      newPaid >= total
        ? 'paid'
        : dueDate && dueDate.getTime() < Date.now()
          ? 'overdue'
          : 'pending';

    if (overpaidAmount > 0) {
      console.warn(
        `[payments] Payment ${paymentRef.id} exceeds the balance on invoice ` +
          `${invoiceId} by ${overpaidAmount}. Applied ${appliedAmount}; the ` +
          'excess needs a refund in Stripe.'
      );
    }
    const paymentActorUid = (
      payment.recorded_by_uid ||
      payment.created_by ||
      payment.payer_id ||
      ''
    ).toString();

    tx.set(
      paymentRef,
      {
        status: 'completed',
        ...extraPaymentFields,
        applied_amount: appliedAmount,
        ...(overpaidAmount > 0 ? { overpaid_amount: overpaidAmount } : {}),
        completed_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    tx.set(
      invoiceRef,
      {
        paid_amount: newPaid,
        status: invoiceStatus,
        last_payment_at: admin.firestore.FieldValue.serverTimestamp(),
        last_payment_by_uid: paymentActorUid || null,
        ...(overpaidAmount > 0
          ? {
              overpaid_amount:
                admin.firestore.FieldValue.increment(overpaidAmount)
            }
          : {}),
        // The balance changed, so any session minted for the old balance is
        // stale. Clearing this forces the next link visit to mint a fresh one.
        pay_link_pending: admin.firestore.FieldValue.delete(),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    return {
      updated: true,
      invoiceStatus,
      newPaid,
      appliedAmount,
      overpaidAmount,
      paymentCompleted: true,
      paymentId: paymentRef.id,
      paymentInfo: {
        invoiceId,
        invoiceNumber: (
          invoice.invoice_number ||
          invoice.invoiceNumber ||
          invoiceId
        ).toString(),
        parentId: (
          payment.parent_id ||
          invoice.parent_id ||
          invoice.parentId ||
          ''
        ).toString(),
        studentId: (invoice.student_id || invoice.studentId || '').toString(),
        // What the card was charged — this is what the receipt must show, even
        // if only part of it could be applied to the balance.
        amount,
        appliedAmount,
        currency: (invoice.currency || 'USD').toString(),
        paymentMethod: (
          payment.payment_method ||
          payment.paymentMethod ||
          ''
        ).toString()
      }
    };
  }

  if (normalized === 'failed') {
    tx.set(
      paymentRef,
      {
        status: 'failed',
        ...extraPaymentFields,
        completed_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    return { updated: true };
  }

  tx.set(
    paymentRef,
    {
      status: normalized,
      ...extraPaymentFields,
      updated_at: admin.firestore.FieldValue.serverTimestamp()
    },
    { merge: true }
  );

  return { updated: true };
};

const _sendPaymentCompletedEmailIfNeeded = async (db, result) => {
  if (!result?.paymentCompleted || !result.paymentId || !result.paymentInfo) {
    return result;
  }

  try {
    const confirmation = await _notifyPaymentCompleted(
      db,
      result.paymentId,
      result.paymentInfo
    );
    return { ...result, paymentConfirmation: confirmation };
  } catch (error) {
    console.error(
      `[payments] Failed to send payment confirmation for ${result.paymentId}:`,
      error
    );
    return {
      ...result,
      paymentConfirmation: {
        success: false,
        reason: error.message || String(error)
      }
    };
  }
};

const recordManualPayment = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const isAdmin = await _isAdminUid(request.auth.uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Admin access required'
    );
  }

  const data = request.data || {};
  const invoiceId = (data.invoiceId || data.invoice_id || '').toString().trim();
  const amount = _toNumber(data.amount);
  const paymentMethod = _normalizeManualPaymentMethod(
    data.paymentMethod || data.payment_method
  );
  const reference = (data.reference || data.reference_number || '')
    .toString()
    .trim();
  const note = (data.note || data.notes || '').toString().trim();
  const receivedDate =
    _toDate(data.receivedAt || data.received_at) || new Date();

  if (!invoiceId) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing invoiceId'
    );
  }
  if (!paymentMethod) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing payment method'
    );
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Payment amount must be greater than zero'
    );
  }

  return recordManualPaymentCore(admin.firestore(), {
    invoiceId,
    amount,
    paymentMethod,
    reference,
    note,
    receivedDate,
    actorUid: request.auth.uid
  });
};

/**
 * Records one payment on one invoice and updates the invoice, in a transaction.
 * `recordManualPayment` is the admin callable around it; the finance bank
 * matcher calls it directly once an admin confirms a deposit.
 *
 * `paymentDocId` makes the call idempotent: when that payment document
 * already exists nothing is written and `alreadyRecorded` is returned, so a
 * retried confirmation never charges an invoice twice.
 */
const recordManualPaymentCore = async (
  db,
  {
    invoiceId,
    amount,
    paymentMethod,
    reference = '',
    note = '',
    receivedDate = new Date(),
    actorUid,
    paymentDocId = null,
    paymentSource = 'manual',
    extraPaymentFields = {},
    // false: record the payment but send the parent no receipt (the bank
    // confirmations pass the finance "parent messages" switch here).
    notifyParent = true
  }
) => {
  const invoiceRef = db.collection('invoices').doc(invoiceId);
  const paymentRef = paymentDocId
    ? db.collection('payments').doc(paymentDocId)
    : db.collection('payments').doc();
  const recorder = await resolveDecisionActor(db, actorUid);

  const result = await db.runTransaction(async (tx) => {
    const invoiceSnap = await tx.get(invoiceRef);
    if (paymentDocId) {
      const existingPayment = await tx.get(paymentRef);
      if (existingPayment.exists) {
        return {updated: false, alreadyRecorded: true, paymentId: paymentRef.id};
      }
    }
    if (!invoiceSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Invoice not found');
    }

    const invoice = invoiceSnap.data();
    const status = (invoice.status || '').toString().trim().toLowerCase();
    if (status === 'cancelled') {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Cannot record payment on a cancelled invoice'
      );
    }

    const total = _toNumber(invoice.total_amount, invoice.totalAmount);
    const currentPaid = _toNumber(invoice.paid_amount, invoice.paidAmount);
    const remaining = Number((total - currentPaid).toFixed(2));
    if (remaining <= 0) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Invoice is already paid'
      );
    }
    if (amount > remaining + 0.005) {
      throw new functions.https.HttpsError(
        'invalid-argument',
        `Payment exceeds remaining balance of ${remaining.toFixed(2)}`
      );
    }

    const newPaid = Number((currentPaid + amount).toFixed(2));
    const dueDate = invoice.due_date?.toDate
      ? invoice.due_date.toDate()
      : _toDate(invoice.due_date);
    const invoiceStatus =
      newPaid >= total
        ? 'paid'
        : dueDate && dueDate.getTime() < Date.now()
          ? 'overdue'
          : 'pending';
    const receivedTimestamp = admin.firestore.Timestamp.fromDate(receivedDate);

    tx.set(paymentRef, {
      invoice_id: invoiceId,
      parent_id: (invoice.parent_id || invoice.parentId || '').toString(),
      amount,
      applied_amount: amount,
      status: 'completed',
      payment_method: paymentMethod,
      payment_source: paymentSource,
      ...extraPaymentFields,
      reference_number: reference || null,
      notes: note || null,
      received_at: receivedTimestamp,
      completed_at: receivedTimestamp,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      created_by: actorUid,
      created_by_name: recorder.name,
      created_by_email: recorder.email,
      recorded_by_uid: actorUid,
      recorded_by_name: recorder.name,
      recorded_by_email: recorder.email
    });

    tx.set(
      invoiceRef,
      {
        paid_amount: newPaid,
        status: invoiceStatus,
        last_payment_at: receivedTimestamp,
        last_payment_by_uid: actorUid,
        last_payment_by_name: recorder.name,
        last_payment_by_email: recorder.email,
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    return {
      updated: true,
      invoiceStatus,
      newPaid,
      paymentCompleted: true,
      paymentId: paymentRef.id,
      paymentInfo: {
        invoiceId,
        invoiceNumber: (
          invoice.invoice_number ||
          invoice.invoiceNumber ||
          invoiceId
        ).toString(),
        parentId: (invoice.parent_id || invoice.parentId || '').toString(),
        studentId: (invoice.student_id || invoice.studentId || '').toString(),
        amount,
        currency: (invoice.currency || 'USD').toString(),
        paymentMethod
      }
    };
  });

  if (notifyParent === false) return { success: true, ...result };
  const resultWithEmail = await _sendPaymentCompletedEmailIfNeeded(db, result);
  return { success: true, ...resultWithEmail };
};

const _invoiceDeletionBlockReason = ({invoice = {}, payments = []}) => {
  const status = (invoice.status || '').toString().trim().toLowerCase();
  const paidAmount = _toNumber(invoice.paid_amount ?? invoice.paidAmount);
  const hasCompletedPayment = payments.some((payment) => {
    const paymentStatus = (payment.status || '')
      .toString()
      .trim()
      .toLowerCase();
    return paymentStatus === 'completed' ||
      _toNumber(payment.applied_amount ?? payment.appliedAmount) > 0;
  });

  if (status === 'paid' || paidAmount > 0 || hasCompletedPayment) {
    return 'paid_invoice';
  }

  const hasPaymentInProgress = payments.some((payment) => {
    const paymentStatus = (payment.status || '')
      .toString()
      .trim()
      .toLowerCase();
    return paymentStatus === 'pending' || paymentStatus === 'processing';
  });
  if (hasPaymentInProgress) return 'payment_in_progress';
  if (payments.length > 0) return 'payment_history';
  return null;
};

const _invoiceDeletionMessage = (reason) => {
  if (reason === 'paid_invoice') {
    return 'Paid or partially paid invoices cannot be deleted';
  }
  if (reason === 'payment_in_progress') {
    return 'Invoice cannot be deleted while a payment is pending or processing';
  }
  return 'Invoice with payment history cannot be deleted';
};

const deleteInvoice = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const isAdmin = await _isAdminUid(request.auth.uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Admin access required'
    );
  }

  const data = request.data || {};
  const invoiceId = (data.invoiceId || data.invoice_id || '').toString().trim();
  if (!invoiceId) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing invoiceId'
    );
  }

  const db = admin.firestore();
  const invoiceRef = db.collection('invoices').doc(invoiceId);
  const paymentsQuery = db
    .collection('payments')
    .where('invoice_id', '==', invoiceId);
  const auditRef = db.collection('invoice_deletion_audits').doc();
  const deletionActor = await resolveDecisionActor(db, request.auth.uid);

  const result = await db.runTransaction(async (tx) => {
    const invoiceSnap = await tx.get(invoiceRef);
    if (!invoiceSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Invoice not found');
    }

    // The invoice's month must be open. Read inside the transaction so a
    // close that lands now conflicts with this delete instead of losing to it.
    // An invoice with no month at all has nothing to lock.
    const deletedMonth = invoiceMonthOf(invoiceSnap.data());
    if (deletedMonth) {
      await assertMonthOpenInTransaction(tx, db, deletedMonth);
    }

    const paymentsSnap = await tx.get(paymentsQuery);
    const payments = paymentsSnap.docs.map((doc) => ({
      id: doc.id,
      ...doc.data()
    }));
    const blockReason = _invoiceDeletionBlockReason({
      invoice: invoiceSnap.data(),
      payments
    });
    if (blockReason) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        _invoiceDeletionMessage(blockReason),
        { reason: blockReason }
      );
    }

    const invoice = invoiceSnap.data();
    tx.set(auditRef, {
      invoice_id: invoiceId,
      invoice_number: (
        invoice.invoice_number ||
        invoice.invoiceNumber ||
        invoiceId
      ).toString(),
      parent_id: (invoice.parent_id || invoice.parentId || '').toString(),
      student_id: (invoice.student_id || invoice.studentId || '').toString(),
      deleted_by: request.auth.uid,
      deleted_at: admin.firestore.FieldValue.serverTimestamp(),
      invoice_snapshot: invoice
    });
    const decisionWrites = buildDecisionAuditWrites({
      db,
      entityType: 'invoice',
      entityId: invoiceId,
      entityLabel: (
        invoice.invoice_number ||
        invoice.invoiceNumber ||
        invoiceId
      ).toString(),
      action: 'invoice.deleted',
      actor: deletionActor,
      source: 'deleteInvoice',
      metadata: {
        deletion_audit_id: auditRef.id,
        parent_id: (invoice.parent_id || invoice.parentId || '').toString(),
        student_id: (invoice.student_id || invoice.studentId || '').toString()
      },
      eventId: `invoice_deleted_${auditRef.id}`
    });
    applyDecisionAuditWrites(tx, decisionWrites);
    tx.delete(invoiceRef);

    return {
      invoiceId,
      auditId: auditRef.id
    };
  });

  return {success: true, ...result};
};

const getPaymentHistory = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const data = request.data || {};
  const parentId = (data.parentId || data.parent_id || request.auth.uid || '')
    .toString()
    .trim();
  const limit = Math.min(100, Math.max(1, _toNumber(data.limit) || 50));

  const isAdmin = await _isAdminUid(request.auth.uid);
  if (!isAdmin && request.auth.uid !== parentId) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Cannot read payments for another user'
    );
  }

  const snap = await admin
    .firestore()
    .collection('payments')
    .where('parent_id', '==', parentId)
    .orderBy('created_at', 'desc')
    .limit(limit)
    .get();

  const payments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return { success: true, payments };
};

const createPaymentSession = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const data = request.data || {};
  const invoiceId = (data.invoiceId || data.invoice_id || '').toString().trim();
  if (!invoiceId) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing invoiceId'
    );
  }

  const db = admin.firestore();
  const invoiceRef = db.collection('invoices').doc(invoiceId);
  const invoiceSnap = await invoiceRef.get();
  if (!invoiceSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Invoice not found');
  }

  const invoice = invoiceSnap.data();
  const {parentId, studentId} = _invoiceAccessIds(invoice);
  const billingAccountId = parentId || studentId || request.auth.uid;
  const currency = (invoice.currency || 'USD').toString();
  const invoiceNumber = (invoice.invoice_number || '').toString();
  const totalAmount = _toNumber(invoice.total_amount);
  const paidAmount = _toNumber(invoice.paid_amount);
  const remaining = Number((totalAmount - paidAmount).toFixed(2));

  if (_isCancelledInvoice(invoice)) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'This invoice was cancelled.'
    );
  }

  if (remaining <= 0) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'Invoice is already paid'
    );
  }

  const isAdmin = await _isAdminUid(request.auth.uid);
  if (!_canUserPayInvoice({uid: request.auth.uid, isAdmin, invoice})) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Cannot pay another user’s invoice'
    );
  }

  const paymentRef = db.collection('payments').doc();

  if (stripeCheckout.isStripeConfigured()) {
    _assertStripeConfiguration();

    const { success: successUrl, cancel: cancelUrl } =
      stripeCheckout.getCheckoutUrls();
    if (!successUrl || !cancelUrl) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Stripe is configured but STRIPE_CHECKOUT_SUCCESS_URL and STRIPE_CHECKOUT_CANCEL_URL must be set (absolute URLs, e.g. your Flutter web parent invoices page).'
      );
    }

    await paymentRef.set({
      invoice_id: invoiceId,
      parent_id: billingAccountId,
      student_id: studentId || null,
      payer_id: request.auth.uid,
      amount: remaining,
      status: 'pending',
      payment_method: 'stripe',
      created_at: admin.firestore.FieldValue.serverTimestamp()
    });

    const Stripe = require('stripe');
    const stripe = new Stripe(stripeCheckout.getStripeSecretKey());

    try {
      // checkoutReturnUrls answers {success, cancel}; createCheckoutSession
      // takes successUrl/cancelUrl, so map the keys explicitly (spreading the
      // result straight in left Stripe without a success_url).
      const returnUrls = checkoutReturnUrls({
        returnTo: (data.returnTo || '').toString(),
        successUrl,
        cancelUrl,
        invoiceId,
        paymentId: paymentRef.id,
      });
      const session = await stripeCheckout.createCheckoutSession({
        stripe,
        amountMajor: remaining,
        currency,
        paymentId: paymentRef.id,
        invoiceId,
        invoiceNumber,
        successUrl: returnUrls.success,
        cancelUrl: returnUrls.cancel,
        customerEmail: request.auth.token?.email || undefined
      });

      await paymentRef.set(
        {
          stripe_checkout_session_id: session.id,
          status: 'processing',
          checkout_url: session.url
        },
        { merge: true }
      );

      return {
        success: true,
        paymentId: paymentRef.id,
        checkoutUrl: session.url,
        provider: 'stripe'
      };
    } catch (err) {
      console.error('createPaymentSession (Stripe) error:', err);
      await paymentRef.set(
        {
          status: 'failed',
          error_message: err.message || String(err),
          updated_at: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      throw new functions.https.HttpsError(
        'internal',
        err.message || String(err)
      );
    }
  }

  await paymentRef.set({
    invoice_id: invoiceId,
    parent_id: billingAccountId,
    student_id: studentId || null,
    payer_id: request.auth.uid,
    amount: remaining,
    status: 'pending',
    payment_method: 'payoneer',
    created_at: admin.firestore.FieldValue.serverTimestamp()
  });

  const payoneer = createPayoneerClient();

  try {
    const session = await payoneer.createCheckoutSession({
      amount: remaining,
      currency,
      paymentId: paymentRef.id
    });

    await paymentRef.set(
      {
        payoneer_session_id: session.sessionId,
        status: 'processing',
        checkout_url: session.checkoutUrl
      },
      { merge: true }
    );

    return {
      success: true,
      paymentId: paymentRef.id,
      checkoutUrl: session.checkoutUrl,
      provider: 'payoneer',
      mock: payoneer.config.isMock
    };
  } catch (err) {
    await paymentRef.set(
      {
        status: 'failed',
        error_message: err.message || String(err),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    throw new functions.https.HttpsError(
      'internal',
      err.message || String(err)
    );
  }
};

/**
 * Creates a PaymentIntent for in-app (mobile) Payment Sheet.
 * Returns client_secret, ephemeralKey, customer, and publishableKey.
 */
const createPaymentIntent = async (request) => {
  if (!request.auth) {
    throw new functions.https.HttpsError(
      'unauthenticated',
      'Authentication required'
    );
  }

  const data = request.data || {};
  const invoiceId = (data.invoiceId || data.invoice_id || '').toString().trim();
  if (!invoiceId) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing invoiceId'
    );
  }

  if (!stripeCheckout.isStripeConfigured()) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'Stripe is not configured'
    );
  }
  _assertStripeConfiguration();

  const db = admin.firestore();
  const invoiceRef = db.collection('invoices').doc(invoiceId);
  const invoiceSnap = await invoiceRef.get();
  if (!invoiceSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Invoice not found');
  }

  const invoice = invoiceSnap.data();
  const {parentId, studentId} = _invoiceAccessIds(invoice);
  const billingAccountId = parentId || studentId || request.auth.uid;
  const currency = (invoice.currency || 'USD').toString();
  const totalAmount = _toNumber(invoice.total_amount);
  const paidAmount = _toNumber(invoice.paid_amount);
  const remaining = Number((totalAmount - paidAmount).toFixed(2));

  if (_isCancelledInvoice(invoice)) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'This invoice was cancelled.'
    );
  }

  if (remaining <= 0) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'Invoice is already paid'
    );
  }

  const isAdmin = await _isAdminUid(request.auth.uid);
  if (!_canUserPayInvoice({uid: request.auth.uid, isAdmin, invoice})) {
    throw new functions.https.HttpsError(
      'permission-denied',
      "Cannot pay another user's invoice"
    );
  }

  const Stripe = require('stripe');
  const stripe = new Stripe(stripeCheckout.getStripeSecretKey());

  // Get or create Stripe Customer
  const customerOwnerId = request.auth.uid;
  const userDoc = await db.collection('users').doc(customerOwnerId).get();
  const userData = userDoc.exists ? userDoc.data() : {};
  const email = request.auth.token?.email || userData['e-mail'] || undefined;
  const name =
    [userData.first_name, userData.last_name].filter(Boolean).join(' ') ||
    undefined;

  const customerId = await stripeCheckout.getOrCreateCustomer({
    stripe,
    parentId: customerOwnerId,
    email,
    name
  });

  // Create payment record in Firestore
  const paymentRef = db.collection('payments').doc();
  await paymentRef.set({
    invoice_id: invoiceId,
    parent_id: billingAccountId,
    student_id: studentId || null,
    payer_id: request.auth.uid,
    amount: remaining,
    status: 'pending',
    payment_method: 'stripe',
    created_at: admin.firestore.FieldValue.serverTimestamp()
  });

  try {
    const { paymentIntent, ephemeralKey } =
      await stripeCheckout.createPaymentIntentForSheet({
        stripe,
        amountMajor: remaining,
        currency,
        customerId,
        paymentId: paymentRef.id,
        invoiceId
      });

    await paymentRef.set(
      {
        stripe_payment_intent_id: paymentIntent.id,
        status: 'processing',
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    return {
      success: true,
      paymentId: paymentRef.id,
      paymentIntent: paymentIntent.client_secret,
      ephemeralKey: ephemeralKey.secret,
      customer: customerId,
      publishableKey: stripeCheckout.getStripePublishableKey()
    };
  } catch (err) {
    console.error('createPaymentIntent error:', err);
    await paymentRef.set(
      {
        status: 'failed',
        error_message: err.message || String(err),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    throw new functions.https.HttpsError(
      'internal',
      err.message || String(err)
    );
  }
};

const handlePayoneerWebhook = async (req, res) => {
  // CORS preflight support
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, x-webhook-secret');

  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const payoneer = createPayoneerClient();
  const verification = payoneer.verifyWebhook(req);
  if (!verification.ok) {
    res
      .status(401)
      .json({ error: 'Unauthorized', reason: verification.reason });
    return;
  }

  const body = req.body || {};
  const paymentId = (body.paymentId || body.payment_id || '').toString().trim();
  const status = (body.status || '').toString().trim().toLowerCase();
  const transactionId = (body.transactionId || body.transaction_id || '')
    .toString()
    .trim();

  if (!paymentId || !status) {
    res.status(400).json({ error: 'Missing paymentId or status' });
    return;
  }

  const db = admin.firestore();
  const paymentRef = db.collection('payments').doc(paymentId);

  try {
    const result = await db.runTransaction(async (tx) => {
      const paymentSnap = await tx.get(paymentRef);
      if (!paymentSnap.exists) {
        throw new Error('Payment not found');
      }
      const payment = paymentSnap.data();
      const extra = {
        payoneer_transaction_id:
          transactionId || payment.payoneer_transaction_id || null
      };
      return applyPaymentStatusInTransaction(tx, db, paymentRef, {
        status,
        extraPaymentFields: extra
      });
    });

    const resultWithEmail = await _sendPaymentCompletedEmailIfNeeded(
      db,
      result
    );
    res.status(200).json({ success: true, ...resultWithEmail });
  } catch (err) {
    console.error('handlePayoneerWebhook error:', err);
    res.status(500).json({ error: err.message || String(err) });
  }
};

/**
 * Stripe sends signed webhook events. Configure the endpoint URL in the Stripe Dashboard
 * and set STRIPE_WEBHOOK_SECRET (from the Dashboard signing secret).
 * Requires raw body (Firebase v1 HTTP functions provide req.rawBody).
 */
const handleStripeWebhook = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method Not Allowed');
    return;
  }

  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  const stripeSecretKey = stripeCheckout.getStripeSecretKey();
  if (!webhookSecret || !stripeSecretKey) {
    console.error(
      'Stripe webhook: STRIPE_WEBHOOK_SECRET or STRIPE_SECRET_KEY not set'
    );
    res.status(500).send('Stripe webhook not configured');
    return;
  }

  const Stripe = require('stripe');
  const stripe = new Stripe(stripeSecretKey);
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.rawBody, sig, webhookSecret);
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err.message);
    res.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  const db = admin.firestore();

  const paymentIntentIdFromSession = (session) => {
    const pi = session.payment_intent;
    if (typeof pi === 'string') return pi;
    if (pi && typeof pi === 'object' && pi.id) return pi.id;
    return null;
  };

  try {
    if (event.type === 'checkout.session.expired') {
      const session = event.data.object;
      const paymentId = (
        (session.metadata && session.metadata.payment_id) ||
        ''
      )
        .toString()
        .trim();
      if (paymentId) {
        const paymentRef = db.collection('payments').doc(paymentId);
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(paymentRef);
          if (!snap.exists) return;
          const st = (snap.data().status || '').toString();
          if (st === 'completed') return;
          await applyPaymentStatusInTransaction(tx, db, paymentRef, {
            status: 'failed',
            extraPaymentFields: { stripe_checkout_session_id: session.id }
          });
        });
      }
      res.json({ received: true });
      return;
    }

    if (
      event.type === 'checkout.session.async_payment_succeeded' ||
      (event.type === 'checkout.session.completed' &&
        event.data.object.payment_status === 'paid')
    ) {
      const session = event.data.object;
      const paymentId = (
        (session.metadata && session.metadata.payment_id) ||
        ''
      )
        .toString()
        .trim();
      if (!paymentId) {
        console.warn(
          'Stripe webhook: missing payment_id metadata on session',
          session.id
        );
        res.json({ received: true, ignored: 'no payment_id' });
        return;
      }
      const paymentRef = db.collection('payments').doc(paymentId);
      const intentId = paymentIntentIdFromSession(session);
      // Payment-link payers are not signed in, so Stripe's record of who paid
      // is the only identity we get.
      const payerEmail = (session.customer_details?.email || '')
        .toString()
        .trim();
      const result = await db.runTransaction(async (tx) => {
        return applyPaymentStatusInTransaction(tx, db, paymentRef, {
          status: 'completed',
          extraPaymentFields: {
            stripe_checkout_session_id: session.id,
            ...(intentId ? { stripe_payment_intent_id: intentId } : {}),
            ...(payerEmail ? { paid_by_email: payerEmail } : {})
          }
        });
      });
      const resultWithEmail = await _sendPaymentCompletedEmailIfNeeded(
        db,
        result
      );
      res.json({ received: true, ...resultWithEmail });
      return;
    }

    // Handle PaymentIntent succeeded (from mobile Payment Sheet)
    if (event.type === 'payment_intent.succeeded') {
      const intent = event.data.object;
      const paymentId = ((intent.metadata && intent.metadata.payment_id) || '')
        .toString()
        .trim();
      if (!paymentId) {
        console.warn(
          'Stripe webhook: missing payment_id metadata on payment_intent',
          intent.id
        );
        res.json({ received: true, ignored: 'no payment_id' });
        return;
      }
      const paymentRef = db.collection('payments').doc(paymentId);
      const result = await db.runTransaction(async (tx) => {
        return applyPaymentStatusInTransaction(tx, db, paymentRef, {
          status: 'completed',
          extraPaymentFields: {
            stripe_payment_intent_id: intent.id
          }
        });
      });
      const resultWithEmail = await _sendPaymentCompletedEmailIfNeeded(
        db,
        result
      );
      res.json({ received: true, ...resultWithEmail });
      return;
    }

    // Handle PaymentIntent failed
    if (event.type === 'payment_intent.payment_failed') {
      const intent = event.data.object;
      const paymentId = ((intent.metadata && intent.metadata.payment_id) || '')
        .toString()
        .trim();
      if (paymentId) {
        const paymentRef = db.collection('payments').doc(paymentId);
        await db.runTransaction(async (tx) => {
          return applyPaymentStatusInTransaction(tx, db, paymentRef, {
            status: 'failed',
            extraPaymentFields: { stripe_payment_intent_id: intent.id }
          });
        });
      }
      res.json({ received: true });
      return;
    }

    res.json({ received: true, ignored: event.type });
  } catch (err) {
    console.error('handleStripeWebhook error:', err);
    res.status(500).send(err.message || String(err));
  }
};

const _normName = (value) =>
  (value || '').toString().trim().toLowerCase().replace(/\s+/g, ' ');

/** "Tuition - Issa Diallo · Dec 2026" → "issa diallo"; '' when not that shape. */
const _lineChildName = (item) => {
  const match = (item && item.description ? String(item.description) : '').match(
    /^\s*tuition\s*[-\u2013\u2014:]\s*(.+?)\s*(?:\u00b7.*)?$/i
  );
  return match ? _normName(match[1]) : '';
};

/**
 * Which lines of a plan bill an archived child. A line's child is its
 * student_id or, failing that, the parent's linked child whose name the line
 * carries. nobodyLeft(lines) is true when the remaining lines name no child,
 * every child the plan is known to bill has an account marked archived, and so
 * does every child linked to the parent (an unnamed line could be for an
 * active sibling).
 */
const _archivedLinesForPlan = async (tx, db, plan, items) => {
  const users = new Map();
  const linkedIds = new Set();
  const parentId = (plan.parent_id || plan.parentId || '').toString().trim();
  if (parentId) {
    for (const field of ['guardian_ids', 'guardianIds']) {
      const snap = await tx.get(
        db.collection('users').where(field, 'array-contains', parentId)
      );
      for (const doc of snap.docs) {
        users.set(doc.id, doc.data() || {});
        linkedIds.add(doc.id);
      }
    }
  }
  const byName = new Map();
  for (const [id, user] of users) {
    const name = _normName(`${user.first_name || ''} ${user.last_name || ''}`);
    if (!name) continue;
    byName.set(name, byName.has(name) ? null : id); // two children, one name: unknown
  }
  const childOf = (item) => {
    const explicit = (item.student_id ?? item.studentId ?? '').toString().trim();
    if (explicit) return explicit;
    return byName.get(_lineChildName(item)) || '';
  };
  const known = new Set(items.map(childOf).filter(Boolean));
  for (const id of [plan.student_id, ...(Array.isArray(plan.student_ids) ? plan.student_ids : [])]) {
    const clean = (id || '').toString().trim();
    if (clean) known.add(clean);
  }
  for (const id of known) {
    if (users.has(id)) continue;
    const snap = await tx.get(db.collection('users').doc(id));
    users.set(id, snap.exists ? snap.data() || {} : null);
  }
  const archived = (id) => Boolean(id) && isArchivedStudent(users.get(id));
  // For lines that name nobody, a missing account proves nothing: only a
  // child whose account exists and is marked archived counts.
  const markedArchived = (id) => Boolean(users.get(id)) && archived(id);
  return {
    archivedLine: (item) => archived(childOf(item)),
    nobodyLeft: (lines) =>
      known.size > 0 &&
      lines.every((item) => !childOf(item)) &&
      [...known].every(markedArchived) &&
      [...linkedIds].every(markedArchived)
  };
};

const _recurringInvoiceDocId = (planId, periodStart) =>
  `recurring_${planId}_${periodStart}`.replace(/[^a-zA-Z0-9_-]/g, '_');

const _createRecurringInvoiceForPeriod = async ({
  db,
  planId,
  periodStart,
  now = new Date()
}) => {
  const planRef = db.collection('recurring_billing_plans').doc(planId);

  try {
    return await db.runTransaction(async (tx) => {
      const planSnap = await tx.get(planRef);
      if (!planSnap.exists) {
        return { success: false, planId, periodStart, reason: 'plan_not_found' };
      }

      const plan = planSnap.data() || {};
      if ((plan.status || '').toString() !== 'active') {
        return { success: true, created: false, planId, periodStart, reason: 'inactive' };
      }

      const expectedPeriod = _normalizePeriod(plan.next_period);
      if (!expectedPeriod || expectedPeriod !== periodStart) {
        return {
          success: true,
          created: false,
          planId,
          periodStart,
          nextPeriod: expectedPeriod,
          reason: 'not_current_period'
        };
      }

      const billingMonths = _normalizeBillingMonths(plan.billing_months);
      const periodEnd = _addMonthsToPeriod(periodStart, billingMonths - 1);
      const nextPeriod = _addMonthsToPeriod(periodStart, billingMonths);
      const invoiceRef = db
        .collection('invoices')
        .doc(_recurringInvoiceDocId(planId, periodStart));
      const existingInvoice = await tx.get(invoiceRef);

      if (existingInvoice.exists) {
        tx.set(
          planRef,
          {
            next_period: nextPeriod,
            updated_at: admin.firestore.FieldValue.serverTimestamp()
          },
          { merge: true }
        );
        return {
          success: true,
          created: false,
          skipped: true,
          planId,
          invoiceId: invoiceRef.id,
          periodStart,
          nextPeriod,
          reason: 'invoice_exists'
        };
      }

      const dueDateValue = _dateForPeriodDay(periodStart, plan.due_day || 1);
      const cutoffDays = Math.max(
        0,
        Math.round(_toNumber(plan.access_cutoff_days_after_due) || 1)
      );
      const accessCutoffValue = new Date(
        dueDateValue.getTime() + cutoffDays * 24 * 60 * 60 * 1000
      );
      const sourceItems =
        Array.isArray(plan.base_items) && plan.base_items.length > 0
          ? plan.base_items
          : plan.items || [];
      const periodItems = _itemsForBillingPeriod({
        items: sourceItems,
        billingMonths,
        periodLabel: _periodRangeLabel(periodStart, periodEnd),
        alreadyExpanded: !(Array.isArray(plan.base_items) && plan.base_items.length > 0)
      });
      // A child an admin archived (dropped out) is never billed, the same rule
      // the monthly family engine uses. Their lines come off the invoice; a
      // plan left with nobody to bill makes no invoice and moves to the next
      // period. Older plans name the child on the line ("Tuition - Issa
      // Diallo") without a student_id, so a line is matched to the parent's
      // linked child of that name. Read here, before any write.
      const archive = await _archivedLinesForPlan(tx, db, plan, periodItems);
      const planParentId = (plan.parent_id || plan.parentId || '').toString().trim();
      const grant = planParentId
        ? accessGrants.grantFromSnap(
          await tx.get(accessGrants.grantRef(db, planParentId))
        )
        : null;
      // The family may already have access to a later day ("Extend access…").
      const grantedCutoff = accessGrants.cutoffWithGrant(accessCutoffValue, grant);
      const billableItems = periodItems.filter(
        (item) => !archive.archivedLine(item)
      );
      if (billableItems.length === 0 || archive.nobodyLeft(billableItems)) {
        tx.set(
          planRef,
          {
            next_period: nextPeriod,
            last_skipped_period: periodStart,
            last_skip_reason: 'all_students_archived',
            updated_at: admin.firestore.FieldValue.serverTimestamp()
          },
          { merge: true }
        );
        return {
          success: true,
          created: false,
          skipped: true,
          planId,
          periodStart,
          nextPeriod,
          reason: 'all_students_archived'
        };
      }
      // Read against this period, so a fixed-length discount stops applying
      // on its own once the plan bills past the window.
      const items = await applyStudentDiscounts(
        db,
        billableItems,
        _periodToDate(periodStart),
        tx,
        plan.parent_id || plan.parentId || ''
      );
      // Last, because it bumps the invoice counter and a Firestore transaction
      // allows no reads after its first write — applyStudentDiscounts above
      // reads the family's records, so numbering has to come after it. Taking
      // the number first is what made every generated invoice fail with
      // "transactions require all reads to be executed before all writes".
      const invoiceNumber = await _nextInvoiceNumber(tx, now.getUTCFullYear());
      const totalAmount = Number(
        items.reduce((sum, item) => sum + _toNumber(item.total), 0).toFixed(2)
      );
      const period =
        billingMonths === 1 ? periodStart : `${periodStart}..${periodEnd}`;

      tx.set(invoiceRef, {
        invoice_number: invoiceNumber,
        parent_id: plan.parent_id || null,
        student_id: _billedStudentIds(items)[0] || plan.student_id || null,
        ...(_billedStudentIds(items).length
          ? {student_ids: _billedStudentIds(items)}
          : {}),
        status: 'pending',
        total_amount: totalAmount,
        paid_amount: 0,
        currency: plan.currency || 'USD',
        issued_date: admin.firestore.FieldValue.serverTimestamp(),
        due_date: admin.firestore.Timestamp.fromDate(dueDateValue),
        access_cutoff_date: admin.firestore.Timestamp.fromDate(grantedCutoff.cutoff),
        ...accessGrants.grantedFields(
          grantedCutoff,
          grant,
          admin.firestore.FieldValue.serverTimestamp()
        ),
        items,
        shift_ids: [],
        period,
        period_start: periodStart,
        period_end: periodEnd,
        billing_months: billingMonths,
        recurring_plan_id: planId,
        recurring_source: 'scheduled',
        notification_status: 'pending',
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
        created_by: 'system',
        created_by_name: 'System automation',
        created_by_email: '',
        created_by_kind: 'system',
        ...payLinks.newPayLinkFields('system'),
        initiated_by_uid: plan.created_by || null,
        initiated_by_name: plan.created_by_name || null,
        initiated_by_email: plan.created_by_email || null
      });

      tx.set(
        planRef,
        {
          next_period: nextPeriod,
          last_invoice_id: invoiceRef.id,
          last_invoice_number: invoiceNumber,
          last_generated_at: admin.firestore.FieldValue.serverTimestamp(),
          last_error: null,
          updated_at: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      );

      return {
        success: true,
        created: true,
        planId,
        invoiceId: invoiceRef.id,
        invoiceNumber,
        periodStart,
        periodEnd,
        nextPeriod
      };
    });
  } catch (error) {
    const message = error.message || String(error);
    console.error(
      `[payments] Failed to generate recurring invoice for ${planId}/${periodStart}:`,
      error
    );
    await planRef.set(
      {
        last_error: message,
        last_failed_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    return { success: false, created: false, planId, periodStart, error: message };
  }
};

const _runRecurringInvoiceGeneration = async ({
  db = admin.firestore(),
  now = new Date(),
  limit = 200
} = {}) => {
  const targetPeriod = _formatPeriodDate(now);
  const snap = await db
    .collection('recurring_billing_plans')
    .where('status', '==', 'active')
    .limit(limit)
    .get();
  const results = [];
  // finance_settings/main.auto_billing_enabled: while it is off (the default)
  // nothing below changes. Once on, families that have family_billing are
  // billed by the new monthly engine, so this generator steps aside for them.
  const billingSettings = await loadBillingSettings(db);

  for (const planDoc of snap.docs) {
    const planData = planDoc.data() || {};
    if (
      await oldGeneratorShouldSkipFamily(
        db,
        planData.parent_id || planData.parentId,
        billingSettings,
        targetPeriod
      )
    ) {
      // Move the plan past this period too, so switching the new engine off
      // later cannot make this generator bill every month it stood aside for.
      const stepMonths = _normalizeBillingMonths(planData.billing_months);
      let skipTo = _normalizePeriod(planData.next_period);
      let steps = 0;
      while (skipTo && _comparePeriods(skipTo, targetPeriod) <= 0 && steps < 24) {
        skipTo = _addMonthsToPeriod(skipTo, stepMonths);
        steps += 1;
      }
      if (skipTo && steps > 0) {
        await db.collection('recurring_billing_plans').doc(planDoc.id).set(
          {
            next_period: skipTo,
            skipped_for_family_billing_at:
              admin.firestore.FieldValue.serverTimestamp(),
            updated_at: admin.firestore.FieldValue.serverTimestamp()
          },
          { merge: true }
        );
      }
      results.push({
        success: true,
        created: false,
        skipped: true,
        planId: planDoc.id,
        reason: 'family_billing'
      });
      continue;
    }

    let nextPeriod = _normalizePeriod(planDoc.data()?.next_period);
    if (!nextPeriod) {
      results.push({
        success: false,
        created: false,
        planId: planDoc.id,
        reason: 'missing_next_period'
      });
      continue;
    }

    let guard = 0;
    while (_comparePeriods(nextPeriod, targetPeriod) <= 0 && guard < 24) {
      const result = await _createRecurringInvoiceForPeriod({
        db,
        planId: planDoc.id,
        periodStart: nextPeriod,
        now
      });
      results.push(result);
      if (!result.success || !result.nextPeriod) break;
      nextPeriod = result.nextPeriod;
      guard += 1;
    }
  }

  return {
    success: true,
    targetPeriod,
    processedPlans: snap.docs.length,
    invoicesCreated: results.filter((result) => result.created === true).length,
    results
  };
};

const generateInvoicesForPeriod = onSchedule(
  // Cloud Scheduler accepts cron syntax; this runs at 00:00 UTC on day 1 of every month.
  { schedule: '0 0 1 * *', timeZone: 'Etc/UTC' },
  async () => {
    // Runs unless someone deliberately turns it off. It used to be the other
    // way round — opt in via ENABLE_INVOICE_GENERATION — and because that
    // variable was never set on the deployed function, this job returned
    // immediately every month from the day recurring plans shipped and billed
    // nobody. A billing job that silently does nothing is worse than one that
    // fails loudly, so the default is now "run".
    if (process.env.ENABLE_INVOICE_GENERATION === 'false') {
      console.warn(
        'Recurring invoice generation is switched OFF by ENABLE_INVOICE_GENERATION=false. No invoices will be created.'
      );
      return;
    }

    const result = await _runRecurringInvoiceGeneration();
    const failures = (result.results || []).filter((entry) => entry.success === false);
    console.log('Recurring invoice generation complete:', {
      targetPeriod: result.targetPeriod,
      processedPlans: result.processedPlans,
      invoicesCreated: result.invoicesCreated,
      failures: failures.length
    });
    // An active plan that bills nobody is the failure mode that hid for months,
    // so say so at a level that shows up in an error view rather than in a
    // wall of info logs.
    if (result.processedPlans > 0 && result.invoicesCreated === 0) {
      console.error(
        `Recurring invoice generation created NOTHING for ${result.targetPeriod} across ${result.processedPlans} active plans.`
      );
    }
    for (const failure of failures) {
      console.error('Recurring invoice failed:', failure);
    }
  }
);

module.exports = {
  createInvoice,
  onInvoiceCreated,
  getParentInvoices,
  createPaymentSession,
  createPaymentIntent,
  recordManualPayment,
  recordManualPaymentCore,
  deleteInvoice,
  handlePayoneerWebhook,
  handleStripeWebhook,
  getPaymentHistory,
  generateInvoicesForPeriod,
  _notifyInvoiceRecipient,
  _notifyPaymentCompleted,
  _invoiceNotificationUpdate,
  _runRecurringInvoiceGeneration,
  _canUserPayInvoice,
  _invoiceDeletionBlockReason,
  _findDuplicateActivePlan,
  applyPaymentStatusInTransaction
};

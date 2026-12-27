const functions = require('firebase-functions');
const admin = require('firebase-admin');
const {isDeepStrictEqual} = require('util');
const {onCall, onRequest} = require('firebase-functions/v2/https');
const {
  onDocumentCreated,
  onDocumentUpdated,
  onDocumentDeleted,
  onDocumentWritten,
} = require('firebase-functions/v2/firestore');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const {DateTime} = require('luxon');
const {
  ensureTasksConfig,
  queuePath,
  taskName,
  ensureFutureDate,
  deleteTaskIfExists,
  getTasksServiceAccount,
  tasksClient,
  buildFunctionUrl,
  encodeTaskBody,
  toScheduleTime,
  FUNCTION_REGION,
  PROJECT_ID,
} = require('../services/tasks/config');
const {
  sendFCMNotificationToTeacher,
  sendFCMNotificationToStudent,
  sendClassRemindersToStudents,
  formatDateInTimezone,
  getUserTimezone,
} = require('../services/notifications/fcm');
const {sendShiftNotificationEmails, sendShiftUpdateNotificationEmails} = require('../services/email/shift_notifications');
const {
  recomputeShiftCompletionForShiftId,
  mergeTimesheetsForShift,
} = require('../services/shifts/recompute_shift_completion');
const { computeSession, getScheduledHours } = require('../utils/shiftSessionAggregator');
const shiftTrading = require('../services/shifts/shift_trading');

const toDate = (timestamp) => (timestamp.toDate ? timestamp.toDate() : new Date(timestamp));

const formatShiftDateTime = (timestamp, timezone = 'UTC') => {
  try {
    const date = toDate(timestamp);
    return formatDateInTimezone(date, timezone);
  } catch (error) {
    return 'Unknown date';
  }
};

const buildLocalShiftTimeData = (date, timezone = 'UTC') => {
  const normalizedTimezone =
    typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'UTC';
  try {
    const localDt = DateTime.fromJSDate(date, {zone: 'utc'}).setZone(
      normalizedTimezone,
    );
    if (!localDt.isValid) {
      throw new Error('invalid local datetime');
    }
    return {
      timezone: normalizedTimezone,
      localIso: localDt.toISO() || '',
      localDate: localDt.toFormat('yyyy-LL-dd'),
      localTime: localDt.toFormat('h:mm a'),
      localWeekday: localDt.toFormat('cccc'),
      localDisplay: localDt.toFormat('ccc, LLL d, h:mm a'),
    };
  } catch (_) {
    const fallbackDt = DateTime.fromJSDate(date, {zone: 'utc'});
    return {
      timezone: 'UTC',
      localIso: fallbackDt.toISO() || '',
      localDate: fallbackDt.toFormat('yyyy-LL-dd'),
      localTime: fallbackDt.toFormat('h:mm a'),
      localWeekday: fallbackDt.toFormat('cccc'),
      localDisplay: fallbackDt.toFormat('ccc, LLL d, h:mm a'),
    };
  }
};

const formatDuration = (ms) => {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600).toString().padStart(2, '0');
  const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
};

const parseClockIn = (data, defaultDate) => {
  if (data.clock_in_timestamp) {
    return data.clock_in_timestamp.toDate();
  }
  const timeString = data.start_time;
  if (typeof timeString === 'string') {
    const match = timeString.trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (match) {
      let hour = parseInt(match[1], 10);
      const minute = parseInt(match[2], 10);
      const meridiem = match[3].toUpperCase();
      if (meridiem === 'PM' && hour < 12) hour += 12;
      if (meridiem === 'AM' && hour === 12) hour = 0;
      const parsed = new Date(defaultDate);
      parsed.setHours(hour, minute, 0, 0);
      return parsed;
    }
  }
  return new Date(defaultDate);
};

// invoker: 'public' so Cloud Run accepts CORS OPTIONS without Authorization;
// callable auth is still enforced via Firebase ID token on POST.
const scheduleShiftLifecycle = onCall({cors: true, invoker: 'public'}, async (request) => {
  const data = request.data || {};
  console.log('[DEBUG] scheduleShiftLifecycle invoked with data:', JSON.stringify(data));

  if (!request.auth) {
    console.error('[ERROR] scheduleShiftLifecycle: Authentication is required.');
    throw new functions.https.HttpsError('unauthenticated', 'The function must be called while authenticated.');
  }

  const {shiftId, cancel} = data;
  if (!shiftId) {
    console.error('[ERROR] scheduleShiftLifecycle: shiftId is required.');
    throw new functions.https.HttpsError('invalid-argument', 'The function must be called with a "shiftId" argument.');
  }

  console.log(`[INFO] Processing shiftId: ${shiftId}, cancel: ${cancel || false}`);

  try {
    console.log('[DEBUG] Verifying Cloud Tasks configuration...');
    await ensureTasksConfig();
    console.log('[DEBUG] Cloud Tasks configuration verified successfully.');

    const queue = queuePath();
    const legacyStartTaskName = taskName(shiftId, 'start');
    const legacyEndTaskName = taskName(shiftId, 'end');

    // Best-effort cleanup for legacy tasks that used fixed names. New tasks are scheduled with
    // unique names (based on schedule time) to avoid Cloud Tasks name de-duplication errors.
    console.log(`[DEBUG] Cleaning up legacy tasks (if any) for shiftId: ${shiftId}`);
    await Promise.all([deleteTaskIfExists(legacyStartTaskName), deleteTaskIfExists(legacyEndTaskName)]);

    if (cancel) {
      console.log(`[INFO] Cancellation requested. No new tasks will be created for shiftId: ${shiftId}.`);
      return {success: true, message: 'Tasks cancelled successfully.'};
    }

    const db = admin.firestore();
    const shiftDoc = await db.collection('teaching_shifts').doc(shiftId).get();
    if (!shiftDoc.exists) {
      console.error(`[ERROR] Shift document with id ${shiftId} not found.`);
      throw new functions.https.HttpsError('not-found', 'Shift not found.');
    }
    const shiftData = shiftDoc.data();
    console.log('[DEBUG] Fetched shift data:', JSON.stringify(shiftData));

    const shiftStart = toDate(shiftData.shift_start);
    const shiftEnd = toDate(shiftData.shift_end);

    const scheduledStart = ensureFutureDate(new Date(shiftStart));
    const scheduledEnd = ensureFutureDate(new Date(shiftEnd));

    // Cloud Tasks cannot schedule tasks more than ~30 days (720h) in the future.
    // Recurring series can create shifts far ahead, so we must skip scheduling
    // until the shift falls within the allowed window. A separate scheduled job
    // takes care of scheduling tasks for near-term shifts.
    const maxFutureMs = 720 * 60 * 60 * 1000; // 30 days
    const maxScheduleTimeMs = Date.now() + maxFutureMs;
    if (scheduledStart.getTime() > maxScheduleTimeMs || scheduledEnd.getTime() > maxScheduleTimeMs) {
      console.log(
        `[INFO] Shift ${shiftId}: start/end is beyond Cloud Tasks scheduling window; skipping lifecycle tasks for now.`,
      );
      return {
        success: true,
        results: {
          skippedTooFar: true,
          scheduledStart: scheduledStart.toISOString(),
          scheduledEnd: scheduledEnd.toISOString(),
        },
      };
    }

    const startTaskName = taskName(shiftId, 'start', Math.floor(scheduledStart.getTime() / 1000));
    const endTaskName = taskName(shiftId, 'end', Math.floor(scheduledEnd.getTime() / 1000));

    const startTask = {
      httpRequest: {
        httpMethod: 'POST',
        url: `https://${FUNCTION_REGION}-${PROJECT_ID}.cloudfunctions.net/handleShiftStartTask`,
        oidcToken: {
          serviceAccountEmail: await getTasksServiceAccount(),
        },
        headers: {'Content-Type': 'application/json'},
        body: Buffer.from(
          JSON.stringify({shiftId, shiftStart: shiftStart.toISOString(), shiftEnd: shiftEnd.toISOString()})
        ).toString('base64'),
      },
      scheduleTime: {
        seconds: Math.floor(scheduledStart.getTime() / 1000),
      },
      name: startTaskName,
    };
    console.log('[DEBUG] Start task payload:', JSON.stringify(startTask));

    const endTask = {
      httpRequest: {
        httpMethod: 'POST',
        url: `https://${FUNCTION_REGION}-${PROJECT_ID}.cloudfunctions.net/handleShiftEndTask`,
        oidcToken: {
          serviceAccountEmail: await getTasksServiceAccount(),
        },
        headers: {'Content-Type': 'application/json'},
        body: Buffer.from(
          JSON.stringify({shiftId, shiftStart: shiftStart.toISOString(), shiftEnd: shiftEnd.toISOString()})
        ).toString('base64'),
      },
      scheduleTime: {
        seconds: Math.floor(scheduledEnd.getTime() / 1000),
      },
      name: endTaskName,
    };
    console.log('[DEBUG] End task payload:', JSON.stringify(endTask));

    const results = {};
    try {
      console.log(`[DEBUG] Creating start task in queue: ${queue}`);
      await tasksClient.createTask({parent: queue, task: startTask});
      results.startTaskCreated = true;
      console.log(`[INFO] Shift ${shiftId}: start task scheduled for ${scheduledStart.toISOString()}`);
    } catch (error) {
      if (error.code === 6) {
        results.startTaskCreated = false;
        results.startTaskAlreadyExists = true;
        console.log(`[INFO] Shift ${shiftId}: start task already exists (${startTaskName})`);
      } else {
        console.error('[FATAL] Failed to create start task:', error.message, {
          code: error.code,
          details: error.details,
        });
        throw new functions.https.HttpsError('internal', `Failed to schedule start task: ${error.message}`);
      }
    }

    try {
      console.log(`[DEBUG] Creating end task in queue: ${queue}`);
      await tasksClient.createTask({parent: queue, task: endTask});
      results.endTaskCreated = true;
      console.log(`[INFO] Shift ${shiftId}: end task scheduled for ${scheduledEnd.toISOString()}`);
    } catch (error) {
      if (error.code === 6) {
        results.endTaskCreated = false;
        results.endTaskAlreadyExists = true;
        console.log(`[INFO] Shift ${shiftId}: end task already exists (${endTaskName})`);
      } else {
        console.error('[FATAL] Failed to create end task:', error.message, {
          code: error.code,
          details: error.details,
        });
        throw new functions.https.HttpsError('internal', `Failed to schedule end task: ${error.message}`);
      }
    }

    console.log(`[SUCCESS] scheduleShiftLifecycle completed for shiftId: ${shiftId}`);
    // Best-effort: send shift notification emails to teacher and student parents.
    // This is intentionally non-blocking and should not fail lifecycle scheduling.
    // NOTE: sendShiftNotificationEmails internally checks for generated_from_template flag
    // and will skip sending emails for template-generated shifts.
    try {
      await sendShiftNotificationEmails({shiftId, shiftData});
    } catch (emailError) {
      console.error(`[ShiftNotification] Failed to send emails for shift ${shiftId}:`, emailError);
      // Don't update shift document with error - email failures shouldn't affect shift creation
    }
    return {success: true, results};
  } catch (error) {
    console.error(`[FATAL] Unhandled error in scheduleShiftLifecycle for shiftId: ${shiftId}:`, error);
    if (error instanceof functions.https.HttpsError) {
      throw error;
    }
    throw new functions.https.HttpsError('internal', `An unexpected error occurred: ${error.message}`);
  }
});

/**
 * Send notification to teacher about missed shift
 */
async function sendMissedShiftNotification(teacherId, shiftId, shiftData) {
  try {
    const displayName = shiftData.custom_name || shiftData.auto_generated_name || 'Your shift';
    const shiftStart = shiftData.shift_start.toDate ? shiftData.shift_start.toDate() : new Date(shiftData.shift_start);
    const shiftDateTime = formatShiftDateTime(shiftStart);
    
    const notification = {
      title: '❌ Missed Shift',
      body: `You missed ${displayName} scheduled for ${shiftDateTime}`,
    };
    
    const data = {
      type: 'shift',
      action: 'missed',
      shiftId: shiftId,
      teacherId: teacherId,
    };
    
    await sendFCMNotificationToTeacher(teacherId, notification, data);
    console.log(`Missed shift notification sent for shift ${shiftId}`);
  } catch (error) {
    console.error('Error in sendMissedShiftNotification:', error);
    throw error;
  }
}

const handleShiftStartTask = onRequest(async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method Not Allowed');
    return;
  }

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const {shiftId, shiftStart} = payload;

    if (!shiftId) {
      res.status(400).json({success: false, error: 'shiftId is required'});
      return;
    }

    const taskShiftStart = shiftStart ? new Date(shiftStart) : null;
    if (taskShiftStart && Number.isNaN(taskShiftStart.getTime())) {
      res.status(400).json({success: false, error: 'shiftStart must be an ISO date string'});
      return;
    }

    const shiftRef = admin.firestore().collection('teaching_shifts').doc(shiftId);
    const snapshot = await shiftRef.get();

    if (!snapshot.exists) {
      console.log(`handleShiftStartTask: shift ${shiftId} not found`);
      res.status(200).json({success: true, message: 'Shift not found (no-op)'});
      return;
    }

    const shiftData = snapshot.data();

    // Safety Check: Verify the task matches the current shift schedule.
    // - New tasks include `shiftStart` in the payload and are compared directly to the document.
    // - Legacy tasks (no shiftStart) fall back to a time-window check around the current shift start.
    if (shiftData.shift_start) {
      const currentShiftStart = toDate(shiftData.shift_start);

      if (taskShiftStart) {
        const diffMs = Math.abs(currentShiftStart.getTime() - taskShiftStart.getTime());
        if (diffMs > 60000) {
          console.log(
            `handleShiftStartTask: Mismatch in shift start time (Doc: ${currentShiftStart.toISOString()} vs Task: ${taskShiftStart.toISOString()}) - likely rescheduled. Skipping.`
          );
          res.status(200).json({success: true, message: 'Stale task - shift rescheduled'});
          return;
        }
      } else {
        const now = new Date();
        const toleranceMs = 30 * 60 * 1000; // 30 minutes
        const diffMs = Math.abs(now.getTime() - currentShiftStart.getTime());
        if (diffMs > toleranceMs) {
          console.log(
            `handleShiftStartTask: Legacy task outside tolerance window (Now: ${now.toISOString()} vs Shift: ${currentShiftStart.toISOString()}) - skipping.`
          );
          res.status(200).json({success: true, message: 'Legacy task outside tolerance window'});
          return;
        }
      }
    }

    if (shiftData.status !== 'scheduled') {
      console.log(`handleShiftStartTask: shift ${shiftId} already ${shiftData.status} - skipping`);
      res.status(200).json({
        success: true,
        message: `Shift already ${shiftData.status}`,
      });
      return;
    }

    await shiftRef.update({
      status: 'active',
      activated_at: admin.firestore.FieldValue.serverTimestamp(),
      last_modified: admin.firestore.FieldValue.serverTimestamp(),
    });

    console.log(`handleShiftStartTask: shift ${shiftId} marked active`);
    res.status(200).json({success: true, message: 'Shift marked active'});
  } catch (error) {
    console.error('handleShiftStartTask error:', error);
    res.status(500).json({success: false, error: error.message || String(error)});
  }
});

const handleShiftEndTask = onRequest(async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method Not Allowed');
    return;
  }

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const {shiftId, shiftStart, shiftEnd} = payload;

    if (!shiftId || !shiftStart || !shiftEnd) {
      res.status(400).json({success: false, error: 'shiftId, shiftStart, and shiftEnd are required'});
      return;
    }

    const startDate = new Date(shiftStart);
    const endDate = new Date(shiftEnd);

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      res
        .status(400)
        .json({success: false, error: 'shiftStart and shiftEnd must be ISO date strings'});
      return;
    }

    const shiftRef = admin.firestore().collection('teaching_shifts').doc(shiftId);
    const snapshot = await shiftRef.get();

    if (!snapshot.exists) {
      console.log(`handleShiftEndTask: shift ${shiftId} not found`);
      res.status(200).json({success: true, message: 'Shift not found (no-op)'});
      return;
    }

    const shiftData = snapshot.data();

    // Safety Check: Verify that the task matches the current shift schedule
    // If the shift was rescheduled, the document times will differ from the task payload times.
    // We should ignore this stale task to prevent marking the shift as missed prematurely.
    if (shiftData.shift_end) {
      const currentShiftEnd = toDate(shiftData.shift_end);
      const taskShiftEnd = endDate; // From payload
      const diffMs = Math.abs(currentShiftEnd.getTime() - taskShiftEnd.getTime());
      
      // If difference is more than 1 minute, assume rescheduled/stale task
      if (diffMs > 60000) {
        console.log(`handleShiftEndTask: Mismatch in shift end time (Doc: ${currentShiftEnd.toISOString()} vs Task: ${taskShiftEnd.toISOString()}) - likely rescheduled. Skipping.`);
        res.status(200).json({success: true, message: 'Stale task - shift rescheduled'});
        return;
      }
    }

    if (shiftData.status === 'cancelled') {
      console.log(`handleShiftEndTask: shift ${shiftId} cancelled - skipping`);
      res.status(200).json({success: true, message: 'Shift cancelled'});
      return;
    }

    // First check if teacher clocked in via the shift's clock_in_time field
    const hasClockInOnShift = shiftData.clock_in_time != null;
    
    const timesheetsSnapshot = await admin
      .firestore()
      .collection('timesheet_entries')
      .where('shift_id', '==', shiftId)
      .get();

    const isRejectedEntry = (d) => String(d.status || '').toLowerCase() === 'rejected';
    const activeTimesheetDocs = timesheetsSnapshot.docs.filter((doc) => !isRejectedEntry(doc.data()));

    let workedMs = 0;
    let autoClockOutPerformed = false;
    
    // If no timesheet entries but shift has clock_in_time, calculate from that
    if (activeTimesheetDocs.length === 0 && hasClockInOnShift) {
      const clockInTime = shiftData.clock_in_time.toDate();
      const clockOutTime = shiftData.clock_out_time ? shiftData.clock_out_time.toDate() : endDate;
      workedMs = Math.max(0, clockOutTime.getTime() - clockInTime.getTime());
      
      if (!shiftData.clock_out_time) {
        autoClockOutPerformed = true;
      }
    }

    // Check for overlap to prevent double counting
    // Sort by clock-in time
    activeTimesheetDocs.sort((a, b) => {
      const timeA = a.data().clock_in_timestamp ? a.data().clock_in_timestamp.toDate().getTime() : 0;
      const timeB = b.data().clock_in_timestamp ? b.data().clock_in_timestamp.toDate().getTime() : 0;
      return timeA - timeB;
    });

    let lastEndTime = 0;

    for (const doc of activeTimesheetDocs) {
      const data = doc.data();
      const clockIn = parseClockIn(data, startDate);
      let clockOut = data.clock_out_timestamp ? data.clock_out_timestamp.toDate() : null;
      const updates = {};

      if (!clockOut) {
        autoClockOutPerformed = true;
        clockOut = endDate;
        updates.clock_out_timestamp = admin.firestore.Timestamp.fromDate(endDate);
        updates.end_time = endDate.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        });
        updates.completion_method = 'auto';
        updates.clock_out_platform = 'system';
      }

      // CRITICAL: Cap clock-in and clock-out times to scheduled shift boundaries
      // No payment for time outside scheduled window
      const startTimeMs = clockIn.getTime();
      const endTimeMs = clockOut.getTime();
      const effectiveStartTimeMs = Math.max(startTimeMs, startDate.getTime());
      const effectiveEndTimeMs = Math.min(endTimeMs, endDate.getTime());
      
      // Calculate effective duration (handling overlaps and capping to scheduled time)
      const effectiveStartTime = Math.max(effectiveStartTimeMs, lastEndTime);
      
      if (effectiveEndTimeMs > effectiveStartTime) {
        const durationMs = Math.max(0, effectiveEndTimeMs - effectiveStartTime);
        workedMs += durationMs;
        lastEndTime = effectiveEndTimeMs;
      }

      // Calculate billable duration (capped to scheduled duration)
      const scheduledDurationMs = endDate.getTime() - startDate.getTime();
      const rawDurationMs = Math.max(0, effectiveEndTimeMs - effectiveStartTimeMs);
      const billableDurationMs = Math.min(rawDurationMs, scheduledDurationMs);

      const totalHoursString = formatDuration(billableDurationMs);
      if (!data.total_hours || data.total_hours === '00:00' || updates.completion_method === 'auto') {
        updates.total_hours = totalHoursString;
      }

      // Calculate and save payment (capped to scheduled duration)
      if (updates.completion_method === 'auto' || !data.payment_amount) {
        const hourlyRate = data.hourly_rate || shiftData.hourly_rate || 0;
        const hoursWorked = billableDurationMs / 3600000; // Convert ms to hours
        const calculatedPay = Math.round(hoursWorked * hourlyRate * 100) / 100; // Round to 2 decimals
        
        updates.total_pay = calculatedPay;
        updates.payment_amount = calculatedPay;
        updates.effective_end_timestamp = admin.firestore.Timestamp.fromDate(new Date(effectiveEndTimeMs));
      }

      if (Object.keys(updates).length > 0) {
        updates.updated_at = admin.firestore.FieldValue.serverTimestamp();
        await doc.ref.update(updates);
      }
    }

    // Now use the unified aggregator to compute final shift completion state
    const result = await recomputeShiftCompletionForShiftId(admin.firestore(), shiftId);
    
    let newStatus = result.skipped ? 'partiallyCompleted' : result.status;
    let workedMinutes = result.skipped ? 0 : result.workedMinutes;
    let scheduledMinutes = result.skipped ? 0 : result.scheduledMinutes;

    const updatePayload = {};

    if (autoClockOutPerformed) {
      updatePayload.auto_clock_out = true;
      updatePayload.auto_clock_out_reason = 'System auto clock-out at shift end';
      // Also update the shift's clock_out_time if it was auto-clocked out
      if (!shiftData.clock_out_time) {
        updatePayload.clock_out_time = admin.firestore.Timestamp.fromDate(endDate);
      }
    } else {
      updatePayload.auto_clock_out_reason = admin.firestore.FieldValue.delete();
    }

    if (Object.keys(updatePayload).length > 0) {
      await shiftRef.update(updatePayload);
    }

    // Send notification if shift was missed
    if (newStatus === 'missed' && !shiftData.missed_notification_sent) {
      try {
        await sendMissedShiftNotification(shiftData.teacher_id, shiftId, shiftData);
        await shiftRef.update({missed_notification_sent: true});
      } catch (notifError) {
        console.error('Failed to send missed shift notification:', notifError);
      }
    }

    res.status(200).json({
      success: true,
      workedMinutes,
      scheduledMinutes,
      status: newStatus,
    });
  } catch (error) {
    console.error('handleShiftEndTask error:', error);
    res.status(500).json({success: false, error: error.message || String(error)});
  }
});

/**
 * When any timesheet row changes (teacher edit, admin reject/approve), recompute
 * teaching_shifts.worked_minutes / status / completion_state for ended shifts.
 */
const onTimesheetWritten = onDocumentWritten('timesheet_entries/{entryId}', async (event) => {
  const beforeSnap = event.data.before;
  const afterSnap = event.data.after;
  const before = beforeSnap.exists ? beforeSnap.data() : null;
  const after = afterSnap.exists ? afterSnap.data() : null;
  const shiftId =
    (after && (after.shift_id || after.shiftId)) || (before && (before.shift_id || before.shiftId));
  if (!shiftId) {
    return;
  }
  try {
    const db = admin.firestore();
    // Kill duplicate clock-ins the moment they appear instead of waiting for
    // the end-of-shift sweep. Skip deletion events and our own rejections so
    // the trigger cannot loop.
    if (after && after.status !== 'rejected') {
      await dedupeTimesheetsForShift(db, shiftId);
    }
    const result = await recomputeShiftCompletionForShiftId(db, shiftId);
    if (!result.skipped) {
      console.log(
        `onTimesheetWritten: recomputed shift ${shiftId} -> status=${result.status}, worked=${result.workedMinutes}m`,
      );
    }
  } catch (err) {
    console.error(`onTimesheetWritten: failed for shift ${shiftId}`, err);
  }
});

/**
 * When a form response is created or updated (makeup approval, attestation, rejection),
 * recompute the linked shift so teaching_shifts matches form-only economics.
 */
const onFormResponseWritten = onDocumentWritten('form_responses/{formId}', async (event) => {
  const afterSnap = event.data.after;
  const beforeSnap = event.data.before;
  const after = afterSnap.exists ? afterSnap.data() : null;
  const before = beforeSnap.exists ? beforeSnap.data() : null;
  const shiftId =
    (after && (after.shiftId || after.shift_id)) ||
    (before && (before.shiftId || before.shift_id));
  if (!shiftId || String(shiftId).trim() === '') {
    return;
  }
  try {
    const db = admin.firestore();
    const result = await recomputeShiftCompletionForShiftId(db, String(shiftId).trim());
    if (!result.skipped) {
      console.log(
        `onFormResponseWritten: recomputed shift ${shiftId} -> status=${result.status}, worked=${result.workedMinutes}m`,
      );
    }
  } catch (err) {
    console.error(`onFormResponseWritten: failed for shift ${shiftId}`, err);
  }
});

const onShiftCreated = onDocumentCreated('teaching_shifts/{shiftId}', async (event) => {
  try {
    const shiftData = event.data.data();
    const shiftId = event.params.shiftId;

    console.log(`🎓 New shift created: ${shiftId}`);

    const teacherId = shiftData.teacher_id;
    const teacherName = shiftData.teacher_name || 'Teacher';
    const studentNames = (shiftData.student_names || []).join(', ') || 'students';
    const subject = shiftData.subject_display_name || shiftData.subject || 'Class';
    const shiftStart = shiftData.shift_start;
    const shiftStartDate = shiftStart.toDate ? shiftStart.toDate() : new Date(shiftStart);
    if (Number.isNaN(shiftStartDate.getTime())) {
      console.log(`Shift ${shiftId} has invalid start time - skipping create notification`);
      return;
    }
    const teacherTimezone = await getUserTimezone(teacherId);
    const shiftDateTime = formatShiftDateTime(shiftStart, teacherTimezone);
    const localTimeData = buildLocalShiftTimeData(shiftStartDate, teacherTimezone);

    // Send immediate notification to teacher about new shift
    const notification = {
      title: '🎓 New Shift Assigned',
      body: `${subject} with ${studentNames} on ${shiftDateTime}`,
    };

    const data = {
      type: 'shift',
      action: 'created',
      shiftId,
      teacherId,
      shiftStartUtc: shiftStartDate.toISOString(),
      shiftStartLocal: localTimeData.localIso,
      shiftLocalDate: localTimeData.localDate,
      shiftLocalTime: localTimeData.localTime,
      shiftLocalWeekday: localTimeData.localWeekday,
      userTimezone: localTimeData.timezone,
    };

    await sendFCMNotificationToTeacher(teacherId, notification, data);
    console.log(`✅ Shift created notification sent to ${teacherName}`);

    // Schedule reminder notification 15 minutes before class
    const result = await scheduleShiftNotificationTask(shiftId, shiftStartDate, 15);
    if (result.success) {
      console.log(`✅ Reminder notification scheduled for shift ${shiftId}`);
    }
  } catch (error) {
    console.error('Error in onShiftCreated:', error);
  }
});

/**
 * FCM when a class or duty is offered (is_published becomes true): a class
 * goes to the teachers, a leadership duty only to the leaders. The person who
 * offered it and its current holder are left out; when an admin offered it on
 * the holder's behalf, the holder is told so.
 */
async function notifyTeachersOfPublishedShiftOffer({shiftId, shiftData, publishedByUid}) {
  const db = admin.firestore();
  const offeredBy = String(publishedByUid || '').trim();
  const ownerUid = String(shiftData.teacher_id || '').trim();
  const displayName = shiftTrading.shiftName(shiftData);
  const duty = shiftTrading.isLeadershipDuty(shiftData);

  const snapshot = duty ?
    await db.collection('users').get() :
    await db.collection('users').where('user_type', '==', 'teacher').get();
  const audience = shiftTrading.offerAudience({
    shiftData,
    users: snapshot.docs.map((doc) => ({id: doc.id, data: doc.data() || {}})),
    excludeUids: [offeredBy, ownerUid],
  });

  const notifyPromises = audience.map((uid) =>
    sendFCMNotificationToTeacher(
      uid,
      {
        title: duty ? '🔄 Duty available to take' : '🔄 Shift available to claim',
        body: duty ?
          `${displayName} is open for another leader. Open Available Shifts to view.` :
          `${displayName} is open for another teacher. Open Available Shifts to view.`,
      },
      {type: 'shift', action: 'offered_for_trade', shiftId},
    ).catch((err) => {
      console.error(`notifyTeachersOfPublishedShiftOffer: FCM failed for ${uid}`, err);
    }));

  if (ownerUid && offeredBy && ownerUid !== offeredBy) {
    notifyPromises.push(
      sendFCMNotificationToTeacher(
        ownerUid,
        {
          title: '🔄 Your class was offered',
          body: `An admin offered ${displayName} to others. It stays yours until someone takes it.`,
        },
        {type: 'shift', action: 'offered_for_trade_by_admin', shiftId},
      ).catch((err) => {
        console.error(`notifyTeachersOfPublishedShiftOffer: owner FCM failed for ${ownerUid}`, err);
      }));
  }

  await Promise.all(notifyPromises);
  console.log(
    `✅ notifyTeachersOfPublishedShiftOffer: ${audience.length} notified (shift ${shiftId}, ${duty ? 'duty' : 'class'})`,
  );
}

/**
 * Writes one shift_trades row for a change to a shift's offer, and tells the
 * two people a hand-over concerns. Best effort: a failure here never blocks
 * the trade itself.
 */
async function recordShiftTradeEvent({shiftId, event}) {
  const db = admin.firestore();
  try {
    await db.collection('shift_trades').add({
      shift_id: shiftId,
      ...event,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error(`recordShiftTradeEvent: could not record ${event.action} for ${shiftId}`, err);
  }

  if (event.action !== 'claimed' && event.action !== 'assigned') return;
  const startDate = event.shift_start && event.shift_start.toDate ? event.shift_start.toDate() : null;
  const whenFor = async (uid) => {
    if (!startDate) return '';
    const timezone = await getUserTimezone(uid);
    return ` on ${formatDateInTimezone(startDate, timezone)}`;
  };
  const sends = [];
  if (event.from_teacher_id) {
    sends.push((async () => sendFCMNotificationToTeacher(
      event.from_teacher_id,
      {
        title: '✅ Your class was picked up',
        body: `${event.to_teacher_name || 'Another teacher'} will take ${event.shift_name}${await whenFor(event.from_teacher_id)}.`,
      },
      {type: 'shift', action: 'trade_completed', shiftId},
    ))());
  }
  if (event.action === 'assigned' && event.to_teacher_id) {
    sends.push((async () => sendFCMNotificationToTeacher(
      event.to_teacher_id,
      {
        title: '📌 A class was assigned to you',
        body: `You now have ${event.shift_name}${await whenFor(event.to_teacher_id)}.`,
      },
      {type: 'shift', action: 'trade_assigned', shiftId},
    ))());
  }
  await Promise.all(sends.map((p) => p.catch((err) => {
    console.error(`recordShiftTradeEvent: FCM failed for ${shiftId}`, err);
  })));
}

const onShiftUpdated = onDocumentUpdated('teaching_shifts/{shiftId}', async (event) => {
  try {
    const beforeData = event.data.before.data();
    const afterData = event.data.after.data();
    const shiftId = event.params.shiftId;

    const publishBefore = !!beforeData.is_published;
    const publishAfter = !!afterData.is_published;
    const tradeEvent = shiftTrading.tradeEventFromChange(beforeData, afterData);
    if (tradeEvent) {
      await recordShiftTradeEvent({shiftId, event: tradeEvent});
    }
    if (!publishBefore && publishAfter) {
      const publishedBy = afterData.published_by || afterData.teacher_id;
      await notifyTeachersOfPublishedShiftOffer({
        shiftId,
        shiftData: afterData,
        publishedByUid: publishedBy,
      });
      return;
    }
    // An offer that ended (taken back, claimed or assigned) has said all it
    // needs to above; it is not a "shift updated" for anybody.
    if (tradeEvent) return;

    if (afterData.status === 'cancelled' && beforeData.status !== 'cancelled') {
      console.log('Shift cancelled - skipping onShiftUpdated');
      return;
    }

    if (afterData.status !== beforeData.status) {
      console.log('Only status changed - skipping onShiftUpdated');
      return;
    }

    // Skip notifications for template-generated shifts being updated by template regeneration
    // Only send notifications for manually modified shifts
    if (afterData.generated_from_template === true && !afterData.teacher_modified) {
      console.log(`Template-generated shift ${shiftId} updated by template - skipping notifications`);
      return;
    }

    // Ignore whiteboard persistence updates. The whiteboard state is written
    // into the shift document for rejoin/late-join, but it should not trigger
    // "shift updated" notifications.
    const keys = new Set([
      ...Object.keys(beforeData || {}),
      ...Object.keys(afterData || {}),
    ]);
    const changedTopLevelKeys = [];
    for (const key of keys) {
      if (key === 'whiteboard') continue;
      if (!isDeepStrictEqual(beforeData?.[key], afterData?.[key])) {
        changedTopLevelKeys.push(key);
      }
    }

    if (changedTopLevelKeys.length === 0) {
      console.log('Only whiteboard changed - skipping onShiftUpdated');
      return;
    }

    console.log(`📝 Shift updated: ${shiftId}`);

    const teacherId = afterData.teacher_id;
    if (!teacherId) {
      console.log(`Shift ${shiftId} has no teacher_id - skipping update notifications`);
      return;
    }
    const displayName = afterData.custom_name || afterData.auto_generated_name || 'Your shift';
    const teacherName = afterData.teacher_name || 'your teacher';
    const shiftStartDate = toDate(afterData.shift_start);
    if (Number.isNaN(shiftStartDate.getTime())) {
      console.log(`Shift ${shiftId} has invalid start time - skipping update notifications`);
      return;
    }

    const changes = [];
    let hasSignificantChange = false;

    // Check for time changes
    if (beforeData.shift_start?.toDate().getTime() !== afterData.shift_start?.toDate().getTime()) {
      changes.push('time changed');
      hasSignificantChange = true;
    }
    if (beforeData.shift_end?.toDate().getTime() !== afterData.shift_end?.toDate().getTime() && changes.indexOf('time changed') === -1) {
      changes.push('time changed');
      hasSignificantChange = true;
    }

    // Check for student changes
    if (JSON.stringify(beforeData.student_ids) !== JSON.stringify(afterData.student_ids)) {
      changes.push('students changed');
      hasSignificantChange = true;
    }

    // Check for subject changes
    if (beforeData.subject !== afterData.subject) {
      changes.push('subject changed');
      hasSignificantChange = true;
    }

    const changesText = changes.length > 0 ? changes.join(', ') : 'details updated';

    // Send teacher FCM notification in teacher's local timezone.
    const teacherTimezone = await getUserTimezone(teacherId);
    const teacherShiftDateTime = formatDateInTimezone(shiftStartDate, teacherTimezone);
    const teacherLocalTimeData = buildLocalShiftTimeData(shiftStartDate, teacherTimezone);
    const teacherNotification = {
      title: '📝 Shift Updated',
      body: `${displayName} on ${teacherShiftDateTime} - ${changesText}`,
    };

    const teacherDataPayload = {
      type: 'shift',
      action: 'updated',
      shiftId,
      teacherId,
      changes: changesText,
      shiftStartUtc: shiftStartDate.toISOString(),
      shiftStartLocal: teacherLocalTimeData.localIso,
      shiftLocalDate: teacherLocalTimeData.localDate,
      shiftLocalTime: teacherLocalTimeData.localTime,
      shiftLocalWeekday: teacherLocalTimeData.localWeekday,
      userTimezone: teacherLocalTimeData.timezone,
    };

    await sendFCMNotificationToTeacher(
      teacherId,
      teacherNotification,
      teacherDataPayload,
    );

    // Send student class-update notifications in each student's local timezone.
    const studentIds = Array.isArray(afterData.student_ids) ? afterData.student_ids : [];
    let studentNotificationCount = 0;
    for (const studentIdRaw of studentIds) {
      const studentId = String(studentIdRaw || '').trim();
      if (!studentId) continue;

      try {
        const studentDoc = await admin.firestore().collection('users').doc(studentId).get();
        if (!studentDoc.exists) continue;

        const studentData = studentDoc.data() || {};
        const notifPrefs = studentData.notificationPreferences || {};
        const isEnabled = notifPrefs.classEnabled !== false;
        if (!isEnabled) {
          continue;
        }

        const studentTimezone = await getUserTimezone(studentId);
        const studentShiftDateTime = formatDateInTimezone(shiftStartDate, studentTimezone);
        const studentLocalTimeData = buildLocalShiftTimeData(
          shiftStartDate,
          studentTimezone,
        );
        const studentNotification = {
          title: '📝 Class Updated',
          body: `${displayName} with ${teacherName} is now at ${studentShiftDateTime}`,
        };
        const studentDataPayload = {
          type: 'class',
          action: 'updated',
          shiftId,
          changes: changesText,
          shiftStartUtc: shiftStartDate.toISOString(),
          shiftStartLocal: studentLocalTimeData.localIso,
          shiftLocalDate: studentLocalTimeData.localDate,
          shiftLocalTime: studentLocalTimeData.localTime,
          shiftLocalWeekday: studentLocalTimeData.localWeekday,
          userTimezone: studentLocalTimeData.timezone,
        };

        const result = await sendFCMNotificationToStudent(
          studentId,
          studentNotification,
          studentDataPayload,
        );
        if (result.success) {
          studentNotificationCount += 1;
        }
      } catch (studentNotifError) {
        console.error(
          `Error sending shift update notification to student ${studentId}:`,
          studentNotifError,
        );
      }
    }
    console.log(
      `✅ Shift updated teacher notification sent and ${studentNotificationCount} student notification(s) sent`,
    );

    // Send email notifications ONLY for significant changes (time, day, students, subject)
    if (hasSignificantChange) {
      try {
        console.log(`[ShiftUpdate] Sending email notifications for shift ${shiftId} due to: ${changesText}`);
        await sendShiftUpdateNotificationEmails({shiftId, shiftData: afterData, changes: changesText});
      } catch (emailError) {
        console.error(`[ShiftUpdate] Failed to send update emails for shift ${shiftId}:`, emailError);
      }
    }

  } catch (error) {
    console.error('Error in onShiftUpdated:', error);
  }
});

const onShiftCancelled = onDocumentUpdated('teaching_shifts/{shiftId}', async (event) => {
  try {
    const beforeData = event.data.before.data();
    const afterData = event.data.after.data();
    const shiftId = event.params.shiftId;

    if (afterData.status === 'cancelled' && beforeData.status !== 'cancelled') {
      console.log(`⚠️ Shift cancelled: ${shiftId}`);

      const teacherId = afterData.teacher_id;
      if (!teacherId) {
        console.log(`Shift ${shiftId} cancelled but has no teacher_id - skipping notification`);
        return;
      }
      // A past class cancelled after the fact (a duplicate cleaned up from
      // the record) is not news to the teacher.
      const endDate = afterData.shift_end ? toDate(afterData.shift_end) : null;
      if (endDate && !Number.isNaN(endDate.getTime()) && endDate.getTime() < Date.now()) {
        console.log(`Shift ${shiftId} cancelled after it ended - no notification`);
        return;
      }
      const displayName = afterData.custom_name || afterData.auto_generated_name || 'Your shift';
      const teacherTimezone = await getUserTimezone(teacherId);
      const shiftDateTime = formatShiftDateTime(
        afterData.shift_start,
        teacherTimezone,
      );
      const shiftStartDate = toDate(afterData.shift_start);
      if (Number.isNaN(shiftStartDate.getTime())) {
        console.log(`Shift ${shiftId} has invalid start time - skipping cancelled notification`);
        return;
      }
      const localTimeData = buildLocalShiftTimeData(shiftStartDate, teacherTimezone);

      const notification = {
        title: '⚠️ Shift Cancelled',
        body: `${displayName} on ${shiftDateTime} has been cancelled`,
      };

      const data = {
        type: 'shift',
        action: 'cancelled',
        shiftId,
        teacherId,
        shiftStartUtc: shiftStartDate.toISOString(),
        shiftStartLocal: localTimeData.localIso,
        shiftLocalDate: localTimeData.localDate,
        shiftLocalTime: localTimeData.localTime,
        shiftLocalWeekday: localTimeData.localWeekday,
        userTimezone: localTimeData.timezone,
      };

      await sendFCMNotificationToTeacher(teacherId, notification, data);

      console.log('✅ Shift cancelled notification sent');
    }
  } catch (error) {
    console.error('Error in onShiftCancelled:', error);
  }
});

const onShiftDeleted = onDocumentDeleted('teaching_shifts/{shiftId}', async (event) => {
  try {
    const shiftData = event.data.data();
    const shiftId = event.params.shiftId;

    console.log(`🗑️ Shift deleted: ${shiftId}`);

    const teacherId = shiftData.teacher_id;
    if (!teacherId) {
      console.log(`Shift ${shiftId} deleted but has no teacher_id - skipping notification`);
      return;
    }
    const displayName = shiftData.custom_name || shiftData.auto_generated_name || 'A shift';
    const teacherTimezone = await getUserTimezone(teacherId);
    const shiftDateTime = formatShiftDateTime(
      shiftData.shift_start,
      teacherTimezone,
    );
    const shiftStartDate = toDate(shiftData.shift_start);
    if (Number.isNaN(shiftStartDate.getTime())) {
      console.log(`Shift ${shiftId} has invalid start time - skipping deleted notification`);
      return;
    }
    const localTimeData = buildLocalShiftTimeData(shiftStartDate, teacherTimezone);

    const notification = {
      title: '🗑️ Shift Deleted',
      body: `${displayName} on ${shiftDateTime} has been removed`,
    };

    const data = {
      type: 'shift',
      action: 'deleted',
      shiftId,
      teacherId,
      shiftStartUtc: shiftStartDate.toISOString(),
      shiftStartLocal: localTimeData.localIso,
      shiftLocalDate: localTimeData.localDate,
      shiftLocalTime: localTimeData.localTime,
      shiftLocalWeekday: localTimeData.localWeekday,
      userTimezone: localTimeData.timezone,
    };

    await sendFCMNotificationToTeacher(teacherId, notification, data);

    console.log('✅ Shift deleted notification sent');
  } catch (error) {
    console.error('Error in onShiftDeleted:', error);
  }
});

const sendScheduledShiftReminders = onSchedule('every 5 minutes', async () => {
  try {
    console.log('🔔 Running scheduled shift reminders check...');

    const now = admin.firestore.Timestamp.now();
    const oneHourFromNow = admin.firestore.Timestamp.fromDate(new Date(Date.now() + 60 * 60 * 1000));

    const upcomingShiftsSnapshot = await admin
      .firestore()
      .collection('teaching_shifts')
      .where('shift_start', '>', now)
      .where('shift_start', '<=', oneHourFromNow)
      .where('status', '==', 'scheduled')
      .get();

    console.log(`Found ${upcomingShiftsSnapshot.size} upcoming shifts in next hour`);

    if (upcomingShiftsSnapshot.empty) {
      console.log('No upcoming shifts - skipping reminders');
      return;
    }

    let teacherRemindersSent = 0;
    let studentRemindersSent = 0;

    for (const shiftDoc of upcomingShiftsSnapshot.docs) {
      try {
        const shift = shiftDoc.data();
        const shiftId = shiftDoc.id;
        const teacherId = shift.teacher_id;
        const shiftStart = shift.shift_start.toDate();
        const minutesUntilShift = Math.floor((shiftStart.getTime() - Date.now()) / 1000 / 60);

        const teacherDoc = await admin.firestore().collection('users').doc(teacherId).get();

        if (!teacherDoc.exists) continue;

        const teacherData = teacherDoc.data();
        const notifPrefs = teacherData.notificationPreferences || {};
        const isEnabled = notifPrefs.shiftEnabled !== false;
        const reminderMinutes = notifPrefs.shiftMinutes || 15;

        const shouldSendReminder = Math.abs(minutesUntilShift - reminderMinutes) <= 2;

        if (!shouldSendReminder) {
          console.log(
            `Not time yet for shift ${shiftId} (${minutesUntilShift} mins vs ${reminderMinutes} mins preference)`
          );
          continue;
        }

        const reminderSentKey = `reminder_sent_${reminderMinutes}min`;
        if (shift[reminderSentKey] === true) {
          console.log(`Reminder already sent for shift ${shiftId}`);
          continue;
        }

        const displayName = shift.custom_name || shift.auto_generated_name || 'Your shift';
        
        // Send teacher reminder (with teacher's timezone)
        if (isEnabled) {
          const teacherTimezone = await getUserTimezone(teacherId);
          const shiftDateTime = formatDateInTimezone(shiftStart, teacherTimezone);

          const notification = {
            title: '🔔 Shift Reminder',
            body: `${displayName} starts in ${minutesUntilShift} minutes at ${shiftDateTime}`,
          };

          const data = {
            type: 'shift',
            action: 'reminder',
            shiftId,
            teacherId,
            minutesUntilShift: minutesUntilShift.toString(),
          };

          const result = await sendFCMNotificationToTeacher(teacherId, notification, data);

          if (result.success) {
            teacherRemindersSent += 1;
            console.log(`✅ Teacher reminder sent for shift ${shiftId}`);
          }
        } else {
          console.log(`Shift reminders disabled for teacher ${teacherId}`);
        }

        // Send student reminders (with each student's timezone)
        const studentIds = shift.student_ids || [];
        if (studentIds.length > 0) {
          console.log(`📚 Sending reminders to ${studentIds.length} students for shift ${shiftId}`);
          const studentResult = await sendClassRemindersToStudents(shift, shiftId, minutesUntilShift);
          if (studentResult.success) {
            studentRemindersSent += studentResult.sent;
          }
        }

        // Mark reminder as sent
        await shiftDoc.ref.update({
          [reminderSentKey]: true,
        });
      } catch (error) {
        console.error('Error processing shift reminder:', error);
      }
    }

    console.log(`✅ Scheduled reminders completed:`);
    console.log(`   Teacher reminders: ${teacherRemindersSent}`);
    console.log(`   Student reminders: ${studentRemindersSent}`);
  } catch (error) {
    console.error('Error in sendScheduledShiftReminders:', error);
  }
});

/**
 * Scheduled function that (re)schedules lifecycle tasks for upcoming shifts.
 *
 * Why: Cloud Tasks only supports scheduling ~30 days into the future. We create
 * recurring shifts far ahead, so we need a periodic job that schedules tasks
 * once shifts enter the allowed window.
 *
 * This is idempotent thanks to unique task names (based on schedule epoch seconds):
 * `createTask` will return ALREADY_EXISTS and we treat it as a no-op.
 */
const scheduleUpcomingShiftLifecycleTasks = onSchedule('every 6 hours', async () => {
  const horizonDays = 29; // Keep within Cloud Tasks 30-day limit.
  const now = admin.firestore.Timestamp.now();
  const horizon = admin.firestore.Timestamp.fromDate(
    new Date(Date.now() + horizonDays * 24 * 60 * 60 * 1000),
  );

  try {
    await ensureTasksConfig();

    const db = admin.firestore();
    const queue = queuePath();

    const shiftsSnapshot = await db
      .collection('teaching_shifts')
      .where('status', '==', 'scheduled')
      .where('shift_start', '>', now)
      .where('shift_start', '<=', horizon)
      .get();

    if (shiftsSnapshot.empty) {
      console.log('[LifecycleScheduler] No upcoming scheduled shifts to process.');
      return;
    }

    console.log(`[LifecycleScheduler] Processing ${shiftsSnapshot.size} shift(s)…`);

    const serviceAccountEmail = await getTasksServiceAccount();

    let created = 0;
    let alreadyExists = 0;
    let skippedInvalid = 0;

    for (const shiftDoc of shiftsSnapshot.docs) {
      const shiftId = shiftDoc.id;
      const shiftData = shiftDoc.data() || {};
      const shiftStart = toDate(shiftData.shift_start);
      const shiftEnd = toDate(shiftData.shift_end);

      if (!shiftStart || !shiftEnd || Number.isNaN(shiftStart.getTime()) || Number.isNaN(shiftEnd.getTime())) {
        skippedInvalid += 1;
        continue;
      }

      const scheduledStart = ensureFutureDate(new Date(shiftStart));
      const scheduledEnd = ensureFutureDate(new Date(shiftEnd));

      const startTaskName = taskName(shiftId, 'start', Math.floor(scheduledStart.getTime() / 1000));
      const endTaskName = taskName(shiftId, 'end', Math.floor(scheduledEnd.getTime() / 1000));

      const payload = {
        shiftId,
        shiftStart: shiftStart.toISOString(),
        shiftEnd: shiftEnd.toISOString(),
      };

      const startTask = {
        httpRequest: {
          httpMethod: 'POST',
          url: `https://${FUNCTION_REGION}-${PROJECT_ID}.cloudfunctions.net/handleShiftStartTask`,
          oidcToken: {serviceAccountEmail},
          headers: {'Content-Type': 'application/json'},
          body: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
        scheduleTime: {seconds: Math.floor(scheduledStart.getTime() / 1000)},
        name: startTaskName,
      };

      const endTask = {
        httpRequest: {
          httpMethod: 'POST',
          url: `https://${FUNCTION_REGION}-${PROJECT_ID}.cloudfunctions.net/handleShiftEndTask`,
          oidcToken: {serviceAccountEmail},
          headers: {'Content-Type': 'application/json'},
          body: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
        scheduleTime: {seconds: Math.floor(scheduledEnd.getTime() / 1000)},
        name: endTaskName,
      };

      try {
        await tasksClient.createTask({parent: queue, task: startTask});
        created += 1;
      } catch (error) {
        if (error.code === 6) alreadyExists += 1;
        else throw error;
      }

      try {
        await tasksClient.createTask({parent: queue, task: endTask});
        created += 1;
      } catch (error) {
        if (error.code === 6) alreadyExists += 1;
        else throw error;
      }
    }

    console.log(
      `[LifecycleScheduler] Done. created=${created}, alreadyExists=${alreadyExists}, skippedInvalid=${skippedInvalid}`,
    );
  } catch (error) {
    console.error('[LifecycleScheduler] Error while scheduling upcoming tasks:', error);
  }
});

/**
 * Decide which of a teacher's timesheet entries for ONE shift are payable and
 * which are duplicates that must never be paid.
 *
 * A teacher can only legitimately have a second entry on the same shift after
 * the first one was CLOSED (clock-out always closes the open entry before a
 * new clock-in is allowed). So any entry whose clock-in falls inside the time
 * window of an earlier kept entry (clock-in .. clock-out, or shift end while
 * still open) can only exist because the same clock-in was recorded more than
 * once — the failure mode where a stalled connection flushes many queued
 * clock-in attempts at once and every attempt passes the "already clocked in?"
 * check before any write lands.
 *
 * @param {Array<{id: string, teacherId: string, clockInMs: number,
 *   clockOutMs: (number|null)}>} entries - Non-rejected entries for one shift.
 * @param {number} shiftEndMs - Shift end in epoch ms (effective end for
 *   entries that are still open).
 * @return {{keptIds: Set<string>, duplicateIds: Set<string>}}
 */
function partitionEntriesForPayment(entries, shiftEndMs) {
  const keptIds = new Set();
  const duplicateIds = new Set();
  const byTeacher = new Map();
  for (const e of entries) {
    if (!Number.isFinite(e.clockInMs)) continue;
    const key = e.teacherId || '';
    if (!byTeacher.has(key)) byTeacher.set(key, []);
    byTeacher.get(key).push(e);
  }
  for (const group of byTeacher.values()) {
    group.sort((a, b) => (a.clockInMs - b.clockInMs) ||
      String(a.id).localeCompare(String(b.id)));
    const kept = [];
    for (const e of group) {
      const overlapsKept = kept.some((k) => {
        const keptEnd = Number.isFinite(k.clockOutMs) && k.clockOutMs !== null ?
          k.clockOutMs : shiftEndMs;
        return e.clockInMs < keptEnd;
      });
      if (overlapsKept) {
        duplicateIds.add(e.id);
      } else {
        kept.push(e);
        keptIds.add(e.id);
      }
    }
  }
  return {keptIds, duplicateIds};
}

/** Read a timesheet entry's clock-in as epoch ms (or NaN). */
function timesheetClockInMs(data) {
  const t = data.clock_in_time || data.clock_in_timestamp;
  const d = t && t.toDate ? t.toDate() : null;
  return d ? d.getTime() : NaN;
}

/** Read a timesheet entry's clock-out as epoch ms (or null while open). */
function timesheetClockOutMs(data) {
  const t = data.clock_out_time || data.clock_out_timestamp;
  const d = t && t.toDate ? t.toDate() : null;
  return d ? d.getTime() : null;
}

async function requireAdminCaller(uid) {
  const callerDoc = await admin.firestore().collection('users').doc(uid).get();
  if (!shiftTrading.isAdminUser(callerDoc.exists ? callerDoc.data() : null)) {
    throw new functions.https.HttpsError('permission-denied', 'Only an admin can do this');
  }
}

/**
 * Hands an offered class or duty to `toUid`: the one hand-over behind both a
 * teacher claiming it and an admin assigning it. The class must still be
 * offered and not started, the new teacher must be allowed to take it (a
 * leadership duty only goes to a leader) and must be free at that time.
 * From then on the class is theirs, so its clock-in and pay are theirs too.
 */
async function transferOfferedShift({shiftId, toUid, assignedBy}) {
  const db = admin.firestore();
  const shiftRef = db.collection('teaching_shifts').doc(shiftId);

  // Whether the taker already hosts leadership duties; only matters for a
  // duty, and is read outside the transaction (it cannot change the outcome
  // for a class).
  const preSnap = await shiftRef.get();
  if (!preSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Shift not found');
  }
  let holdsLeadershipDuty = false;
  if (shiftTrading.isLeadershipDuty(preSnap.data())) {
    const dutySnap = await db.collection('teaching_shifts')
      .where('teacher_id', '==', toUid)
      .where('shift_category', 'in', ['leadership', 'meeting'])
      .limit(1)
      .get();
    holdsLeadershipDuty = !dutySnap.empty;
  }

  const result = await db.runTransaction(async (transaction) => {
    const shiftSnap = await transaction.get(shiftRef);
    if (!shiftSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Shift not found');
    }

    const shiftData = shiftSnap.data();
    const published = shiftData.is_published === true;
    const statusNorm = String(shiftData.status || '').toLowerCase();
    const isScheduled = statusNorm === 'scheduled';
    if (!published || !isScheduled) {
      throw new functions.https.HttpsError('failed-precondition', 'Shift is no longer available for claiming');
    }

    if (shiftData.teacher_id === toUid) {
      throw new functions.https.HttpsError('already-exists',
        assignedBy ? 'This teacher already has this shift' : 'You are already the teacher for this shift');
    }

    const userDoc = await transaction.get(db.collection('users').doc(toUid));
    if (!userDoc.exists) {
      throw new functions.https.HttpsError('not-found', 'User profile not found');
    }
    const userData = userDoc.data();
    const refusal = shiftTrading.takeRefusal({shiftData, userData, holdsLeadershipDuty});
    if (refusal) {
      throw new functions.https.HttpsError('permission-denied', refusal);
    }

    // Taking a class puts it on the new teacher's calendar, so it must pass
    // the same overlap rule as scheduling: refuse when they already have a
    // class during this time.
    const claimStart = shiftData.shift_start?.toDate?.();
    const claimEnd = shiftData.shift_end?.toDate?.();
    if (claimStart && claimEnd) {
      const windowStart = new Date(claimStart.getTime() - 24 * 3600e3);
      const windowEnd = new Date(claimStart.getTime() + 48 * 3600e3);
      let mineDocs;
      try {
        const mineSnap = await transaction.get(
          db.collection('teaching_shifts')
            .where('teacher_id', '==', toUid)
            .where('shift_start', '>=', admin.firestore.Timestamp.fromDate(windowStart))
            .where('shift_start', '<', admin.firestore.Timestamp.fromDate(windowEnd)));
        mineDocs = mineSnap.docs;
      } catch (err) {
        const missingIndex = err?.code === 9 &&
          String(err?.message || '').toLowerCase().includes('index');
        if (!missingIndex) throw err;
        const mineSnap = await transaction.get(
          db.collection('teaching_shifts').where('teacher_id', '==', toUid));
        mineDocs = mineSnap.docs;
      }
      const mine = mineDocs.map((d) => {
        const x = d.data() || {};
        return {
          id: d.id,
          startMs: x.shift_start?.toDate?.()?.getTime?.() ?? NaN,
          endMs: x.shift_end?.toDate?.()?.getTime?.() ?? NaN,
          status: x.status || '',
          name: x.custom_name || x.auto_generated_name || '',
        };
      });
      const conflict = findClaimConflict(
        claimStart.getTime(), claimEnd.getTime(), mine, shiftId);
      if (conflict) {
        throw new functions.https.HttpsError('failed-precondition', assignedBy ?
          `This teacher already has "${conflict.name}" during this time` :
          `You already have "${conflict.name}" during this time, so you can't claim this shift`);
      }
    }

    const userName = `${userData.first_name || ''} ${userData.last_name || ''}`.trim() || 'Teacher';

    // Assign shift fully to the new teacher; clear trade metadata so only
    // teacher_id is authoritative for permissions, audits, and metrics.
    transaction.update(shiftRef, {
      teacher_id: toUid,
      teacher_name: userName,
      is_published: false,
      published_at: null,
      published_by: null,
      original_teacher_id: admin.firestore.FieldValue.delete(),
      original_teacher_name: admin.firestore.FieldValue.delete(),
      claimed_via_shift_trade: true,
      shift_trade_claimed_at: admin.firestore.FieldValue.serverTimestamp(),
      shift_trade_from_teacher_id: shiftData.teacher_id || null,
      shift_trade_from_teacher_name: shiftData.teacher_name || '',
      shift_trade_assigned_by: assignedBy || admin.firestore.FieldValue.delete(),
      last_modified: admin.firestore.FieldValue.serverTimestamp(),
    });

    return {shiftData};
  });

  // Post-transaction notifications (best-effort; must not fail the hand-over)
  try {
    const shiftData = result && result.shiftData;
    const rawIds = shiftData ? shiftData.student_ids : null;
    const studentIds = Array.isArray(rawIds) ? rawIds : [];
    const notification = {
      title: '👨‍🏫 New Teacher Assigned',
      body: `A new teacher has been assigned to your class: ${(shiftData && (shiftData.subject_display_name || shiftData.subject)) || 'Class'}`,
    };
    for (const studentId of studentIds) {
      if (typeof studentId !== 'string' || !studentId) continue;
      await sendFCMNotificationToStudent(studentId, notification, {
        type: 'shift',
        action: 'teacher_changed',
        shiftId,
      });
    }
  } catch (err) {
    console.error('Error sending claim notification:', err);
  }
}

/**
 * Find the first of [teacherShifts] that overlaps [claimStartMs, claimEndMs).
 * Used when a teacher claims a traded shift: the claim moves the class onto
 * their calendar, so it must pass the same overlap rule as scheduling.
 * Cancelled/deleted shifts don't block, and [excludeShiftId] (the shift being
 * claimed) never conflicts with itself.
 *
 * @param {number} claimStartMs
 * @param {number} claimEndMs
 * @param {Array<{id: string, startMs: number, endMs: number, status: string,
 *   name: string}>} teacherShifts
 * @param {string} excludeShiftId
 * @return {?{id: string, name: string}}
 */
function findClaimConflict(claimStartMs, claimEndMs, teacherShifts, excludeShiftId) {
  for (const s of teacherShifts) {
    if (s.id === excludeShiftId) continue;
    const status = String(s.status || '').toLowerCase();
    if (status === 'cancelled' || status === 'deleted') continue;
    if (!Number.isFinite(s.startMs) || !Number.isFinite(s.endMs)) continue;
    if (claimStartMs < s.endMs && claimEndMs > s.startMs) {
      return {id: s.id, name: s.name || 'a class'};
    }
  }
  return null;
}

/**
 * Moving a whole series: the first class of the series that would land on
 * another class of the same teacher, or null when every new time is free.
 *
 * The classes being moved are left out of the comparison (each of them is
 * leaving its old time), and so are classes that already ended: a clash is
 * only a clash with something the teacher still has to teach.
 *
 * @param {Array<{id: string, startMs: number, endMs: number}>} moved the
 *   series' classes at their NEW times, in date order
 * @param {Array<{id: string, startMs: number, endMs: number, status: string,
 *   name: string}>} teacherShifts every class of the teacher
 * @param {number} nowMs
 * @return {?{movedId: string, startMs: number, endMs: number,
 *   conflict: {id: string, name: string}}}
 */
function findSeriesMoveConflict(moved, teacherShifts, nowMs) {
  const movedIds = new Set(moved.map((m) => m.id));
  const others = teacherShifts.filter((s) =>
    !movedIds.has(s.id) && Number.isFinite(s.endMs) && s.endMs > nowMs);
  for (const m of moved) {
    const conflict = findClaimConflict(m.startMs, m.endMs, others, m.id);
    if (conflict) return {movedId: m.id, startMs: m.startMs, endMs: m.endMs, conflict};
  }
  return null;
}

/**
 * A stampede copy is the machine signature of the duplicate-clock-in bug: the
 * entry is still open and its clock-in is within a minute of the entry we
 * kept for the same teacher. Nothing a human does produces that shape (a real
 * second session requires a clock-out first), so these are safe to DELETE
 * outright rather than keep around as rejected rows.
 */
function isStampedeDuplicate(dup, kept) {
  return dup.clockOutMs === null &&
    kept !== undefined &&
    Number.isFinite(dup.clockInMs) &&
    Number.isFinite(kept.clockInMs) &&
    Math.abs(dup.clockInMs - kept.clockInMs) <= 60 * 1000;
}

/**
 * Remove duplicate clock-ins for one shift as soon as they appear.
 * Stampede copies are deleted; slower/ambiguous overlaps are marked rejected
 * so an admin can still see them. Runs from the timesheet write trigger, so a
 * duplicate lives for seconds, not until the end-of-shift sweep.
 */
async function dedupeTimesheetsForShift(db, shiftId) {
  const snap = await db
    .collection('timesheet_entries')
    .where('shift_id', '==', shiftId)
    .get();
  if (snap.size < 2) return;

  const docsById = new Map(snap.docs.map((d) => [d.id, d]));
  const entries = snap.docs
    .filter((d) => d.data().status !== 'rejected')
    .map((d) => ({
      id: d.id,
      teacherId: d.data().teacher_id || d.data().teacherId || '',
      clockInMs: timesheetClockInMs(d.data()),
      clockOutMs: timesheetClockOutMs(d.data()),
    }));
  if (entries.length < 2) return;

  const schedEndTs = snap.docs
    .map((d) => d.data().scheduled_end)
    .find((v) => v && v.toDate);
  let shiftEndMs = schedEndTs ? schedEndTs.toDate().getTime() : NaN;
  if (!Number.isFinite(shiftEndMs)) {
    const shiftDoc = await db.collection('teaching_shifts').doc(shiftId).get();
    const se = shiftDoc.exists ?
      (shiftDoc.data().shift_end || shiftDoc.data().shiftEnd) : null;
    shiftEndMs = se && se.toDate ? se.toDate().getTime() : NaN;
  }
  if (!Number.isFinite(shiftEndMs)) {
    shiftEndMs = Math.max(
      ...entries.map((e) => e.clockOutMs || e.clockInMs + 4 * 3600e3));
  }

  const {keptIds, duplicateIds} = partitionEntriesForPayment(entries, shiftEndMs);
  if (duplicateIds.size === 0) return;

  const keptByTeacher = new Map();
  for (const e of entries) {
    if (keptIds.has(e.id)) {
      const cur = keptByTeacher.get(e.teacherId);
      if (!cur || e.clockInMs < cur.clockInMs) keptByTeacher.set(e.teacherId, e);
    }
  }

  for (const e of entries) {
    if (!duplicateIds.has(e.id)) continue;
    const doc = docsById.get(e.id);
    try {
      if (isStampedeDuplicate(e, keptByTeacher.get(e.teacherId))) {
        await doc.ref.delete();
        console.log(`dedupe: deleted stampede duplicate ${e.id} on shift ${shiftId}`);
      } else {
        await rejectDuplicateTimesheet(doc, new Date(shiftEndMs));
        console.log(`dedupe: rejected overlapping duplicate ${e.id} on shift ${shiftId}`);
      }
    } catch (err) {
      // Concurrent trigger runs race to remove the same duplicates; losing
      // the race is fine.
      console.warn(`dedupe: could not remove ${e.id} on shift ${shiftId}: ${err.message}`);
    }
  }
}

/**
 * Mark a duplicate timesheet entry rejected so no sweep, payroll export, or
 * admin approval can ever pay it. Original money fields are preserved on the
 * document for audit.
 */
async function rejectDuplicateTimesheet(doc, shiftEnd) {
  const data = doc.data();
  await doc.ref.update({
    status: 'rejected',
    total_pay: 0,
    payment_amount: 0,
    clock_out_time: admin.firestore.Timestamp.fromDate(shiftEnd),
    clock_out_timestamp: admin.firestore.Timestamp.fromDate(shiftEnd),
    completion_method: 'duplicate_rejected',
    rejection_reason:
      'Duplicate clock-in: another timesheet entry covers this same time on this shift',
    rejected_by: 'system_dedup',
    pre_dedup_status: data.status || null,
    pre_dedup_total_pay: data.total_pay ?? data.payment_amount ?? null,
    updated_at: admin.firestore.FieldValue.serverTimestamp(),
  });
}

/**
 * Scheduled function that runs every 30 minutes to fix shifts that are still marked as "active"
 * but should be completed. Also handles missing clock-outs for timesheet entries.
 *
 * Runs every 30 minutes
 */
const fixActiveShiftsStatus = onSchedule('every 30 minutes', async () => {
  console.log('🔍 Starting to fix active shifts status...\n');

  const db = admin.firestore();
  const now = admin.firestore.Timestamp.now();
  const nowDate = now.toDate();

  try {
    // 1. Find all shifts with status "active" that have passed their end time
    console.log('📋 Finding shifts with status "active" that have ended...');
    const activeShiftsQuery = await db
      .collection('teaching_shifts')
      .where('status', '==', 'active')
      .get();

    console.log(`Found ${activeShiftsQuery.size} shifts with status "active"\n`);

    let fixedShifts = 0;
    let fixedTimesheets = 0;
    let skippedShifts = 0;

    for (const shiftDoc of activeShiftsQuery.docs) {
      const shiftData = shiftDoc.data();
      const shiftId = shiftDoc.id;
      const shiftEnd = shiftData.shift_end?.toDate() || shiftData.shiftEnd?.toDate();
      const shiftStart = shiftData.shift_start?.toDate() || shiftData.shiftStart?.toDate();

      if (!shiftEnd) {
        console.log(`⚠️  Shift ${shiftId} has no end time, skipping...`);
        skippedShifts++;
        continue;
      }

      // Check if shift end time has passed
      if (shiftEnd > nowDate) {
        // Shift hasn't ended yet, skip it
        continue;
      }

      console.log(`\n🔧 Processing shift ${shiftId}`);
      console.log(`   End time: ${shiftEnd.toISOString()}`);
      console.log(`   Current time: ${nowDate.toISOString()}`);

      // 2. Check for timesheet entries for this shift
      const timesheetQuery = await db
        .collection('timesheet_entries')
        .where('shift_id', '==', shiftId)
        .get();

      if (timesheetQuery.empty) {
        // No timesheet entries: still route through canonical recompute so
        // form-only completions are preserved instead of being marked missed.
        const recomputeResult = await recomputeShiftCompletionForShiftId(db, shiftId);
        console.log(
          `   ✅ Recomputed no-timesheet shift -> status=${recomputeResult.status || recomputeResult.reason}`,
        );
        fixedShifts++;
        continue;
      }

      // 3. Check timesheet entries for clock-out status
      let hasActiveEntry = false;
      let hasCompletedEntry = false;
      let totalWorkedMinutes = 0;

      // Same teacher + same shift + overlapping time = the same clock-in
      // recorded more than once. Decide up front which entries are payable so
      // the auto clock-out below can never pay a duplicate.
      const dedupInput = timesheetQuery.docs
        .filter((d) => d.data().status !== 'rejected')
        .map((d) => ({
          id: d.id,
          teacherId: d.data().teacher_id || d.data().teacherId || '',
          clockInMs: timesheetClockInMs(d.data()),
          clockOutMs: timesheetClockOutMs(d.data()),
        }));
      const {duplicateIds} = partitionEntriesForPayment(dedupInput, shiftEnd.getTime());

      for (const timesheetDoc of timesheetQuery.docs) {
        const timesheetData = timesheetDoc.data();

        // Skip rejected timesheets when calculating worked time
        if (timesheetData.status === 'rejected') {
          continue;
        }

        if (duplicateIds.has(timesheetDoc.id)) {
          console.log(`   🚫 Rejecting duplicate timesheet entry ${timesheetDoc.id} (same clock-in recorded more than once)`);
          await rejectDuplicateTimesheet(timesheetDoc, shiftEnd);
          fixedTimesheets++;
          continue;
        }

        const clockIn = timesheetData.clock_in_time?.toDate() ||
                       timesheetData.clock_in_timestamp?.toDate();
        const clockOut = timesheetData.clock_out_time?.toDate() ||
                        timesheetData.clock_out_timestamp?.toDate();

        if (!clockIn) {
          continue;
        }

        if (!clockOut) {
          // Active entry without clock-out - need to auto clock-out
          console.log(`   ⏰ Found active timesheet entry ${timesheetDoc.id} without clock-out`);
          
          // Auto clock-out at shift end time (capped)
          const effectiveEndTime = shiftEnd;
          const workedMs = Math.max(0, effectiveEndTime.getTime() - clockIn.getTime());
          const workedMinutes = Math.floor(workedMs / 60000);
          totalWorkedMinutes += workedMinutes;

          // Calculate payment
          const hourlyRate = timesheetData.hourly_rate || shiftData.hourly_rate || 0;
          const hoursWorked = workedMs / 3600000;
          const calculatedPay = Math.round(hoursWorked * hourlyRate * 100) / 100;

          // Format duration
          const hours = Math.floor(workedMinutes / 60);
          const minutes = workedMinutes % 60;
          const totalHours = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;

          const updates = {
            clock_out_time: admin.firestore.Timestamp.fromDate(effectiveEndTime),
            clock_out_timestamp: admin.firestore.Timestamp.fromDate(effectiveEndTime),
            effective_end_timestamp: admin.firestore.Timestamp.fromDate(effectiveEndTime),
            total_hours: totalHours,
            total_pay: calculatedPay,
            payment_amount: calculatedPay,
            status: 'pending',
            completion_method: 'auto',
            updated_at: admin.firestore.FieldValue.serverTimestamp(),
          };

          await timesheetDoc.ref.update(updates);
          console.log(`   ✅ Auto-clocked out timesheet entry ${timesheetDoc.id}`);
          console.log(`      Worked: ${totalHours}, Pay: $${calculatedPay.toFixed(2)}`);
          fixedTimesheets++;
          hasCompletedEntry = true;
        } else {
          // Entry already has clock-out
          hasCompletedEntry = true;
          const workedMs = clockOut.getTime() - clockIn.getTime();
          const workedMinutes = Math.floor(workedMs / 60000);
          totalWorkedMinutes += workedMinutes;
        }
      }

      // 4. Determine shift status based on worked time using the unified aggregator
      const result = await recomputeShiftCompletionForShiftId(db, shiftId);

      if (!result.skipped) {
        fixedShifts++;
        console.log(`   ✅ Updated shift ${shiftId} to status: ${result.status} (worked: ${result.workedMinutes} min)`);
      }
    }

    // 6. Also check for any timesheet entries without clock-out that are past their shift end
    console.log('\n🔍 Checking for orphaned active timesheet entries...');
    const activeTimesheetsQuery = await db
      .collection('timesheet_entries')
      .where('clock_out_time', '==', null)
      .get();

    let orphanedFixed = 0;
    for (const timesheetDoc of activeTimesheetsQuery.docs) {
      const timesheetData = timesheetDoc.data();
      const shiftId = timesheetData.shift_id;
      const clockIn = timesheetData.clock_in_time?.toDate() || 
                     timesheetData.clock_in_timestamp?.toDate();

      if (!shiftId || !clockIn) {
        continue;
      }

      // Get shift to check end time
      const shiftDoc = await db.collection('teaching_shifts').doc(shiftId).get();
      if (!shiftDoc.exists) {
        continue;
      }

      const shiftData = shiftDoc.data();
      const shiftEnd = shiftData.shift_end?.toDate() || shiftData.shiftEnd?.toDate();
      
      if (!shiftEnd || shiftEnd > nowDate) {
        // Shift hasn't ended yet, skip
        continue;
      }

      // This timesheet entry should have been clocked out
      console.log(`\n   ⏰ Found orphaned active timesheet ${timesheetDoc.id} for shift ${shiftId}`);

      // Never pay an orphaned entry that duplicates another entry on the same
      // shift (same teacher, overlapping time window).
      const siblingsQuery = await db
        .collection('timesheet_entries')
        .where('shift_id', '==', shiftId)
        .get();
      const siblingInput = siblingsQuery.docs
        .filter((d) => d.data().status !== 'rejected')
        .map((d) => ({
          id: d.id,
          teacherId: d.data().teacher_id || d.data().teacherId || '',
          clockInMs: timesheetClockInMs(d.data()),
          clockOutMs: timesheetClockOutMs(d.data()),
        }));
      const orphanDedup = partitionEntriesForPayment(siblingInput, shiftEnd.getTime());
      if (orphanDedup.duplicateIds.has(timesheetDoc.id)) {
        console.log(`   🚫 Rejecting duplicate orphaned entry ${timesheetDoc.id}`);
        await rejectDuplicateTimesheet(timesheetDoc, shiftEnd);
        orphanedFixed++;
        fixedTimesheets++;
        continue;
      }

      // Auto clock-out
      const effectiveEndTime = shiftEnd;
      const workedMs = Math.max(0, effectiveEndTime.getTime() - clockIn.getTime());
      const workedMinutes = Math.floor(workedMs / 60000);

      const hourlyRate = timesheetData.hourly_rate || shiftData.hourly_rate || 0;
      const hoursWorked = workedMs / 3600000;
      const calculatedPay = Math.round(hoursWorked * hourlyRate * 100) / 100;

      const hours = Math.floor(workedMinutes / 60);
      const minutes = workedMinutes % 60;
      const totalHours = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;

      await timesheetDoc.ref.update({
        clock_out_time: admin.firestore.Timestamp.fromDate(effectiveEndTime),
        clock_out_timestamp: admin.firestore.Timestamp.fromDate(effectiveEndTime),
        effective_end_timestamp: admin.firestore.Timestamp.fromDate(effectiveEndTime),
        total_hours: totalHours,
        total_pay: calculatedPay,
        payment_amount: calculatedPay,
        status: 'pending',
        completion_method: 'auto',
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
      });

      console.log(`   ✅ Auto-clocked out orphaned entry`);
      orphanedFixed++;
      fixedTimesheets++;
    }

    // Summary
    console.log('\n' + '='.repeat(60));
    console.log('📊 SUMMARY');
    console.log('='.repeat(60));
    console.log(`✅ Fixed shifts: ${fixedShifts}`);
    console.log(`✅ Fixed timesheet entries: ${fixedTimesheets}`);
    console.log(`⏭️  Skipped shifts: ${skippedShifts}`);
    console.log(`🔍 Orphaned entries fixed: ${orphanedFixed}`);
    console.log('='.repeat(60));
    console.log('\n✨ Done!');
  } catch (error) {
    console.error('❌ Error in fixActiveShiftsStatus:', error);
    throw error;
  }
});

/**
 * Scheduled function that runs every 30 minutes to comprehensively fix timesheet and shift issues:
 * 1. Fix shifts that are still "active" or "scheduled" but should be completed
 * 2. Fix payment amounts that are 0 but should have values
 * 3. Fix overpaid shifts (> hourly rate for scheduled duration)
 * 4. Ensure payment_amount is set correctly in all timesheet entries
 * 
 * Runs every 30 minutes
 */
const fixTimesheetsPayAndStatus = onSchedule('every 30 minutes', async () => {
  console.log('🔧 Comprehensive Timesheet & Shift Fix Script');
  console.log('============================================\n');

  const db = admin.firestore();
  const stats = {
    shiftsFixed: 0,
    shiftsChecked: 0,
    timesheetsFixed: 0,
    timesheetsChecked: 0,
    zeroPayFixed: 0,
    overpaidFixed: 0,
    errors: []
  };

  try {
    // Step 1: Fix shifts that are still "active" or "scheduled" but should be completed.
    // Only a shift whose end has passed can need completing, so ask for those
    // rather than every open shift on the books (thousands, every 30 minutes).
    console.log('📋 Step 1: Fixing shifts that should be completed...');
    const shiftsSnapshot = await db.collection('teaching_shifts')
      .where('status', 'in', ['active', 'scheduled'])
      .where('shift_end', '<', admin.firestore.Timestamp.fromDate(new Date()))
      .get();
    
    stats.shiftsChecked = shiftsSnapshot.docs.length;
    console.log(`   Found ${stats.shiftsChecked} active/scheduled shifts to check\n`);

    let shiftBatchCount = 0;

    for (const shiftDoc of shiftsSnapshot.docs) {
      const shiftData = shiftDoc.data();
      const shiftId = shiftDoc.id;
      const shiftEnd = shiftData.shift_end?.toDate();
      const shiftStart = shiftData.shift_start?.toDate();
      
      if (!shiftEnd || !shiftStart) {
        continue;
      }

      const now = new Date();
      
      // If shift end time has passed, check if it should be completed
      if (shiftEnd < now) {
        const result = await recomputeShiftCompletionForShiftId(db, shiftId);
        
        if (!result.skipped) {
          stats.shiftsFixed++;
          console.log(`   ✓ Shift ${shiftId}: updated to ${result.status} (worked: ${result.workedMinutes} min)`);
        }
      }
    }

    console.log(`\n✅ Fixed ${stats.shiftsFixed} shifts\n`);
  } catch (error) {
    console.error('\n❌ Error in fixTimesheetsPayAndStatus:', error);
    console.error('Stack trace:', error.stack);
    throw error;
  }
});

// The timesheet payment repair used to be Step 2 of the 30-minute job above:
// every timesheet ever written (6,000+) plus one shift read per timesheet, 48
// times a day, to catch a zero or an overpayment. It is a repair sweep over
// historical rows, not a live path, so every six hours loses nothing.
const fixTimesheetsPayment = onSchedule('every 6 hours', async () => {
  console.log('🔧 Timesheet Payment Repair');
  console.log('===========================\n');

  const db = admin.firestore();
  const stats = {
    timesheetsFixed: 0,
    timesheetsChecked: 0,
    zeroPayFixed: 0,
    overpaidFixed: 0,
    errors: []
  };

  try {
    console.log('📋 Fixing timesheet payment issues...');
    const timesheetsSnapshot = await db.collection('timesheet_entries').get();
    stats.timesheetsChecked = timesheetsSnapshot.docs.length;
    console.log(`   Found ${stats.timesheetsChecked} timesheet entries to check\n`);

    let timesheetBatch = db.batch();
    let timesheetBatchCount = 0;
    const timesheetBatchSize = 500;

    for (const timesheetDoc of timesheetsSnapshot.docs) {
        const timesheetData = timesheetDoc.data();
        
        // Skip rejected timesheets when calculating worked time
        if (timesheetData.status === 'rejected') {
          continue;
        }

        const timesheetId = timesheetDoc.id;
      const shiftId = timesheetData.shift_id || timesheetData.shiftId;
      
      if (!shiftId) {
        continue; // Skip orphaned entries (handled by cleanup script)
      }

      // Get shift data
      const shiftDoc = await db.collection('teaching_shifts').doc(shiftId).get();
      if (!shiftDoc.exists) {
        continue; // Skip orphaned entries
      }

      const shiftData = shiftDoc.data();
      const shiftStart = shiftData.shift_start?.toDate();
      const shiftEnd = shiftData.shift_end?.toDate();
      const hourlyRate = shiftData.hourly_rate || timesheetData.hourly_rate || 0;

      if (!shiftStart || !shiftEnd || hourlyRate <= 0) {
        continue;
      }

      // Get clock-in and clock-out times
      const clockIn = timesheetData.clock_in_timestamp?.toDate();
      const clockOut = timesheetData.clock_out_timestamp?.toDate();
      
      if (!clockIn) {
        continue; // No clock-in, can't calculate payment
      }

      // Cap start time to shift start (no payment for early clock-ins)
      const effectiveStartTime = clockIn < shiftStart ? shiftStart : clockIn;
      
      // Cap end time to shift end (no payment for late clock-outs)
      const effectiveEndTime = clockOut && clockOut > shiftEnd ? shiftEnd : (clockOut || shiftEnd);
      
      // Calculate duration
      const rawDuration = Math.floor((effectiveEndTime - effectiveStartTime) / 1000 / 60); // minutes
      const scheduledDuration = Math.floor((shiftEnd - shiftStart) / 1000 / 60); // minutes
      
      // Cap total duration to scheduled duration (prevent overpayment)
      const billableMinutes = Math.min(Math.max(0, rawDuration), scheduledDuration);
      const hoursWorked = billableMinutes / 60.0;
      const correctPayment = Math.round(hoursWorked * hourlyRate * 100) / 100; // Round to 2 decimals
      
      // Get current payment
      const currentPayment = timesheetData.payment_amount || timesheetData.total_pay || 0;
      
      // Check if payment needs fixing
      let needsFix = false;
      const updateData = {};
      
      // Fix zero payment
      if (currentPayment === 0 && billableMinutes > 0) {
        updateData.payment_amount = correctPayment;
        updateData.total_pay = correctPayment;
        updateData.hourly_rate = hourlyRate;
        needsFix = true;
        stats.zeroPayFixed++;
      }
      
      // Fix overpayment (more than scheduled duration * hourly rate)
      const maxPayment = (scheduledDuration / 60.0) * hourlyRate;
      if (currentPayment > maxPayment + 0.01) { // Add small tolerance for rounding
        updateData.payment_amount = correctPayment;
        updateData.total_pay = correctPayment;
        updateData.hourly_rate = hourlyRate;
        needsFix = true;
        stats.overpaidFixed++;
        console.log(`   ⚠️  Overpaid: ${timesheetId} - Current: $${currentPayment.toFixed(2)}, Correct: $${correctPayment.toFixed(2)} (${billableMinutes} min @ $${hourlyRate}/hr)`);
      }
      
      // Ensure payment_amount is set even if it's correct
      if (!timesheetData.payment_amount && currentPayment > 0) {
        updateData.payment_amount = correctPayment;
        needsFix = true;
      }

      if (needsFix) {
        updateData.updated_at = admin.firestore.FieldValue.serverTimestamp();
        timesheetBatch.update(timesheetDoc.ref, updateData);
        timesheetBatchCount++;
        
        if (timesheetBatchCount >= timesheetBatchSize) {
          await timesheetBatch.commit();
          console.log(`   Committed batch of ${timesheetBatchCount} timesheet updates...`);
          timesheetBatch = db.batch();
          timesheetBatchCount = 0;
        }
        
        stats.timesheetsFixed++;
      }
    }

    if (timesheetBatchCount > 0) {
      await timesheetBatch.commit();
      console.log(`   Committed final batch of ${timesheetBatchCount} timesheet updates...`);
    }

    // Summary
    console.log('\n📊 Fix Summary:');
    console.log('================');
    console.log(`   Timesheets checked: ${stats.timesheetsChecked}`);
    console.log(`   Timesheets fixed: ${stats.timesheetsFixed}`);
    console.log(`   Zero payment fixed: ${stats.zeroPayFixed}`);
    console.log(`   Overpaid fixed: ${stats.overpaidFixed}`);

    if (stats.errors.length > 0) {
      console.log(`\n⚠️  Errors encountered: ${stats.errors.length}`);
      stats.errors.forEach(err => console.log(`   - ${err}`));
    }

    console.log('\n✅ All fixes completed successfully!');
  } catch (error) {
    console.error('\n❌ Error in fixTimesheetsPayment:', error);
    console.error('Stack trace:', error.stack);
    throw error;
  }
});

const _normalizeRescheduleTimezone = (timezone) => {
  const tz = (timezone || '').toString().trim();
  if (!tz) return 'UTC';
  const dt = DateTime.now().setZone(tz);
  if (!dt.isValid) return 'UTC';
  return tz;
};

const _parseRescheduleDateTime = ({
  value,
  timezone,
  label,
}) => {
  const raw = (value || '').toString().trim();
  if (!raw) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      `${label} is required`,
    );
  }

  const hasExplicitOffset =
    raw.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(raw);

  let dt;
  if (hasExplicitOffset) {
    dt = DateTime.fromISO(raw, {setZone: true});
    if (!dt.isValid) {
      throw new functions.https.HttpsError(
        'invalid-argument',
        `Invalid ${label} datetime`,
      );
    }
    return dt.setZone(timezone);
  }

  dt = DateTime.fromISO(raw, {zone: timezone});
  if (!dt.isValid) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      `Invalid ${label} datetime`,
    );
  }

  return dt;
};

const _resolveRescheduleWindow = ({
  newStartTime,
  newEndTime,
  newStartLocal,
  newEndLocal,
  timezone,
  fallbackTimezone,
}) => {
  const resolvedTimezone = _normalizeRescheduleTimezone(
    timezone || fallbackTimezone || 'UTC',
  );

  const startInput = (newStartLocal || newStartTime || '').toString().trim();
  const endInput = (newEndLocal || newEndTime || '').toString().trim();

  if (!startInput || !endInput) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Missing required fields: provide new start and end times.',
    );
  }

  const startDt = _parseRescheduleDateTime({
    value: startInput,
    timezone: resolvedTimezone,
    label: 'new start time',
  });
  const endDt = _parseRescheduleDateTime({
    value: endInput,
    timezone: resolvedTimezone,
    label: 'new end time',
  });

  if (endDt <= startDt) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'End time must be after start time',
    );
  }

  const durationMinutes = Math.round(endDt.diff(startDt, 'minutes').minutes);
  // A class window longer than 12 hours is always a date mistake (the picker
  // left the end on a different day than the start). Real incidents: two
  // 25-hour shifts that then blocked scheduling with invisible conflicts.
  if (durationMinutes > 12 * 60) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      `That window is ${Math.round(durationMinutes / 60)} hours long — ` +
      'check that the end date matches the start date.',
    );
  }

  return {
    timezone: resolvedTimezone,
    startDt,
    endDt,
    durationMinutes,
    startHm: startDt.toFormat('HH:mm'),
    endHm: endDt.toFormat('HH:mm'),
  };
};

const _studentMatchStopwords = new Set([
  'a',
  'all',
  'am',
  'at',
  'change',
  'class',
  'classes',
  'for',
  'future',
  'in',
  'my',
  'of',
  'on',
  'only',
  'pm',
  'shift',
  'student',
  'teacher',
  'the',
  'this',
  'time',
  'to',
  'today',
  'tomorrow',
  'with',
]);

const _normalizeStudentMatchText = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const _stringListFromFields = (shiftData, fields) => {
  const values = [];
  fields.forEach((field) => {
    const raw = shiftData[field];
    if (Array.isArray(raw)) {
      raw.forEach((item) => {
        const text = String(item || '').trim();
        if (text) values.push(text);
      });
      return;
    }
    const text = String(raw || '').trim();
    if (text) values.push(text);
  });
  return values;
};

const _studentNameMatches = (candidateNames, rawQuery) => {
  const query = _normalizeStudentMatchText(rawQuery);
  if (!query) return true;

  const queryTokens = query
    .split(' ')
    .map((token) => token.trim())
    .filter((token) =>
      token.length >= 3 && !_studentMatchStopwords.has(token),
    );

  return candidateNames.some((candidate) => {
    const normalizedCandidate = _normalizeStudentMatchText(candidate);
    if (!normalizedCandidate) return false;

    if (
      normalizedCandidate.includes(query) ||
      query.includes(normalizedCandidate)
    ) {
      return true;
    }

    if (queryTokens.length === 0) return false;
    return queryTokens.some((token) => normalizedCandidate.includes(token));
  });
};

const _matchesStudentFilter = ({
  shiftData,
  studentId,
  studentName,
}) => {
  const ids = _stringListFromFields(shiftData, [
    'student_ids',
    'studentIds',
    'student_id',
    'studentId',
  ]);
  const names = _stringListFromFields(shiftData, [
    'student_names',
    'studentNames',
    'student_name',
    'studentName',
    'auto_generated_name',
    'custom_name',
  ]);

  if (studentId) {
    const normalizedStudentId = String(studentId).trim();
    if (!ids.map((id) => String(id).trim()).includes(normalizedStudentId)) {
      return false;
    }
  }

  if (studentName) {
    if (!_studentNameMatches(names, studentName)) return false;
  }

  return true;
};

const _rescheduleShiftLifecycleTasks = async ({
  shiftId,
  newStart,
  newEnd,
}) => {
  await ensureTasksConfig();
  const shiftStartTaskId = `shift-start-${shiftId}`;
  const shiftEndTaskId = `shift-end-${shiftId}`;

  // Delete old tasks
  await deleteTaskIfExists(shiftStartTaskId);
  await deleteTaskIfExists(shiftEndTaskId);

  // Schedule new tasks if shift is in the future
  if (newStart <= new Date()) {
    return;
  }

  const serviceAccountEmail = await getTasksServiceAccount();

  const startTask = {
    httpRequest: {
      httpMethod: 'POST',
      url: `https://${FUNCTION_REGION}-${PROJECT_ID}.cloudfunctions.net/handleShiftStartTask`,
      headers: {'Content-Type': 'application/json'},
      body: Buffer.from(JSON.stringify({
        shiftId,
        shiftStart: newStart.toISOString(),
      })).toString('base64'),
      oidcToken: {serviceAccountEmail},
    },
    scheduleTime: {seconds: Math.floor(newStart.getTime() / 1000)},
  };

  await tasksClient.createTask({
    parent: queuePath(),
    task: {...startTask, name: taskName(shiftStartTaskId)},
  });

  const endTask = {
    httpRequest: {
      httpMethod: 'POST',
      url: `https://${FUNCTION_REGION}-${PROJECT_ID}.cloudfunctions.net/handleShiftEndTask`,
      headers: {'Content-Type': 'application/json'},
      body: Buffer.from(JSON.stringify({
        shiftId,
        shiftEnd: newEnd.toISOString(),
      })).toString('base64'),
      oidcToken: {serviceAccountEmail},
    },
    scheduleTime: {seconds: Math.floor(newEnd.getTime() / 1000)},
  };

  await tasksClient.createTask({
    parent: queuePath(),
    task: {...endTask, name: taskName(shiftEndTaskId)},
  });
};

/**
 * Teacher Reschedule Shift
 * Allows teachers to reschedule their own shifts with proper audit trail
 */
const teacherRescheduleShift = onCall({cors: true, invoker: 'public'}, async (request) => {
  try {
    return await _teacherRescheduleShiftImpl(request);
  } catch (err) {
    // A refusal used to leave nothing in the logs but an HTTP 400, and the app
    // showed a message with no reason in it, so nobody could tell which rule
    // had fired. Record what was asked for and why it was turned down.
    if (err instanceof functions.https.HttpsError) {
      console.warn('teacherRescheduleShift refused', JSON.stringify({
        uid: request.auth?.uid || null,
        shiftId: request.data?.shiftId || null,
        requestedStart: request.data?.newStartTime || request.data?.newStartLocal || null,
        requestedEnd: request.data?.newEndTime || request.data?.newEndLocal || null,
        timezone: request.data?.timezone || null,
        code: err.code,
        reason: err.message,
      }));
    } else {
      console.error('teacherRescheduleShift failed', {
        uid: request.auth?.uid || null,
        shiftId: request.data?.shiftId || null,
      }, err);
    }
    throw err;
  }
});

const _teacherRescheduleShiftImpl = async (request) => {
  const {
    shiftId,
    newStartTime,
    newEndTime,
    newStartLocal,
    newEndLocal,
    timezone,
    reason,
  } = request.data || {};
  const uid = request.auth?.uid;

  if (!uid) {
    throw new functions.https.HttpsError('unauthenticated', 'User must be logged in');
  }

  if (!shiftId) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing required field: shiftId');
  }

  const db = admin.firestore();
  const shiftRef = db.collection('teaching_shifts').doc(shiftId);
  const shiftDoc = await shiftRef.get();

  if (!shiftDoc.exists) {
    throw new functions.https.HttpsError('not-found', 'Shift not found');
  }

  const shiftData = shiftDoc.data();

  // Verify the user is the assigned teacher
  if (shiftData.teacher_id !== uid) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Only the assigned teacher can reschedule this shift'
    );
  }

  // Verify the shift is not already completed or cancelled
  if (['completed', 'cancelled', 'missed'].includes(shiftData.status)) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      `Cannot reschedule a ${shiftData.status} shift`
    );
  }

  const originalStartTime = toDate(shiftData.shift_start);
  const originalEndTime = toDate(shiftData.shift_end);
  const resolvedWindow = _resolveRescheduleWindow({
    newStartTime,
    newEndTime,
    newStartLocal,
    newEndLocal,
    timezone,
    fallbackTimezone: shiftData.teacher_timezone || shiftData.admin_timezone || 'UTC',
  });
  const newStart = resolvedWindow.startDt.toUTC().toJSDate();
  const newEnd = resolvedWindow.endDt.toUTC().toJSDate();

  // A reschedule moves a class, it never makes it longer: the scheduled
  // window is also the pay window, so letting a teacher stretch it would let
  // them raise their own pay. (Shortening is allowed.)
  const originalDurationMinutes =
    Math.round((originalEndTime.getTime() - originalStartTime.getTime()) / 60000);
  if (originalDurationMinutes > 0 &&
      resolvedWindow.durationMinutes > originalDurationMinutes) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      `A reschedule keeps the class the same length ` +
      `(${originalDurationMinutes} minutes) — pick an end time ` +
      `${originalDurationMinutes} minutes after the start.`,
    );
  }

  // Moving the class must pass the same overlap rule as scheduling it: the
  // teacher can't reschedule onto a time where they already have a class.
  {
    const windowStart = new Date(newStart.getTime() - 24 * 3600e3);
    const windowEnd = new Date(newStart.getTime() + 48 * 3600e3);
    let mineDocs;
    try {
      const mineSnap = await db.collection('teaching_shifts')
        .where('teacher_id', '==', uid)
        .where('shift_start', '>=', admin.firestore.Timestamp.fromDate(windowStart))
        .where('shift_start', '<', admin.firestore.Timestamp.fromDate(windowEnd))
        .get();
      mineDocs = mineSnap.docs;
    } catch (err) {
      const missingIndex = err?.code === 9 &&
        String(err?.message || '').toLowerCase().includes('index');
      if (!missingIndex) throw err;
      const mineSnap = await db.collection('teaching_shifts')
        .where('teacher_id', '==', uid).get();
      mineDocs = mineSnap.docs;
    }
    const mine = mineDocs.map((d) => {
      const x = d.data() || {};
      return {
        id: d.id,
        startMs: x.shift_start?.toDate?.()?.getTime?.() ?? NaN,
        endMs: x.shift_end?.toDate?.()?.getTime?.() ?? NaN,
        status: x.status || '',
        name: x.custom_name || x.auto_generated_name || '',
      };
    });
    const conflict = findClaimConflict(newStart.getTime(), newEnd.getTime(), mine, shiftId);
    if (conflict) {
      throw new functions.https.HttpsError('failed-precondition',
        `You already have "${conflict.name}" at that time — pick a different time.`);
    }
  }

  const batch = db.batch();

  // Update the shift
  batch.update(shiftRef, {
    shift_start: admin.firestore.Timestamp.fromDate(newStart),
    shift_end: admin.firestore.Timestamp.fromDate(newEnd),
    teacher_timezone: resolvedWindow.timezone,
    teacher_modified: true,
    teacher_modified_at: admin.firestore.FieldValue.serverTimestamp(),
    teacher_modified_by: uid,
    teacher_modification_reason: reason || 'Schedule adjustment requested by teacher',
    original_start_time: admin.firestore.Timestamp.fromDate(originalStartTime),
    original_end_time: admin.firestore.Timestamp.fromDate(originalEndTime),
    modification_count: admin.firestore.FieldValue.increment(1),
    last_modified: admin.firestore.FieldValue.serverTimestamp(),
  });

  // Create audit trail entry
  const modificationRef = db.collection('shift_modifications').doc();
  batch.set(modificationRef, {
    shift_id: shiftId,
    teacher_id: uid,
    teacher_name: shiftData.teacher_name || 'Unknown',
    original_start_time: admin.firestore.Timestamp.fromDate(originalStartTime),
    original_end_time: admin.firestore.Timestamp.fromDate(originalEndTime),
    new_start_time: admin.firestore.Timestamp.fromDate(newStart),
    new_end_time: admin.firestore.Timestamp.fromDate(newEnd),
    timezone_used: resolvedWindow.timezone,
    reason: reason || 'Schedule adjustment',
    modified_at: admin.firestore.FieldValue.serverTimestamp(),
    modified_by_type: 'teacher',
  });

  await batch.commit();

  // Reschedule lifecycle tasks for the new times
  try {
    await _rescheduleShiftLifecycleTasks({shiftId, newStart, newEnd});
    console.log(`Rescheduled lifecycle tasks for shift ${shiftId}`);
  } catch (taskError) {
    // Log but don't fail - the shift update was successful
    console.warn(`Warning: Failed to reschedule lifecycle tasks for shift ${shiftId}:`, taskError);
  }

  return {
    success: true,
    message: 'Shift rescheduled successfully',
    newStartTime: newStart.toISOString(),
    newEndTime: newEnd.toISOString(),
    timezoneUsed: resolvedWindow.timezone,
  };
};

/**
 * Teacher Reschedule Future Shifts
 * Updates upcoming shifts for the same class series and, when available, updates template time.
 */
const _rescheduleFutureShiftsForTeacher = async (
  request,
  {rescheduleLifecycleTasks = _rescheduleShiftLifecycleTasks} = {},
) => {
  const {
    shiftId,
    studentId,
    studentName,
    newStartTime,
    newEndTime,
    newStartLocal,
    newEndLocal,
    timezone,
    reason,
    applyFromDate,
    confirm,
  } = request.data || {};
  const uid = request.auth?.uid;

  if (!uid) {
    throw new functions.https.HttpsError('unauthenticated', 'User must be logged in');
  }

  if (confirm !== undefined && confirm !== true) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'Confirmation required before rescheduling future shifts.',
    );
  }

  const studentIdFilter = (studentId || '').toString().trim();
  const studentNameFilter = (studentName || '').toString().trim();

  const db = admin.firestore();
  let anchorShiftDoc = null;

  if (shiftId) {
    anchorShiftDoc = await db.collection('teaching_shifts').doc(String(shiftId).trim()).get();
    if (!anchorShiftDoc.exists) {
      throw new functions.https.HttpsError('not-found', 'Shift not found');
    }
  } else {
    const snapshot = await db.collection('teaching_shifts')
      .where('teacher_id', '==', uid)
      .limit(400)
      .get();

    const now = new Date();
    const candidates = snapshot.docs
      .filter((doc) => {
        const data = doc.data() || {};
        const status = (data.status || '').toString().trim().toLowerCase();
        if (['completed', 'cancelled', 'missed'].includes(status)) return false;
        const start = toDate(data.shift_start || data.start_time);
        if (!start || Number.isNaN(start.getTime()) || start < now) return false;
        return _matchesStudentFilter({
          shiftData: data,
          studentId: studentIdFilter,
          studentName: studentNameFilter,
        });
      })
      .sort((a, b) => {
        const aStart = toDate((a.data() || {}).shift_start || (a.data() || {}).start_time);
        const bStart = toDate((b.data() || {}).shift_start || (b.data() || {}).start_time);
        return (aStart?.getTime() || 0) - (bStart?.getTime() || 0);
      });

    if (candidates.length === 0) {
      throw new functions.https.HttpsError(
        'not-found',
        'No upcoming shift found for this teacher and student filter.',
      );
    }

    anchorShiftDoc = candidates[0];
  }

  const anchorShiftData = anchorShiftDoc.data() || {};
  if (anchorShiftData.teacher_id !== uid) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Only the assigned teacher can reschedule these shifts',
    );
  }

  const anchorStatus = (anchorShiftData.status || '').toString().trim().toLowerCase();
  if (['completed', 'cancelled', 'missed'].includes(anchorStatus)) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      `Cannot reschedule a ${anchorStatus} shift`,
    );
  }

  const resolvedWindow = _resolveRescheduleWindow({
    newStartTime,
    newEndTime,
    newStartLocal,
    newEndLocal,
    timezone,
    fallbackTimezone: anchorShiftData.teacher_timezone || anchorShiftData.admin_timezone || 'UTC',
  });

  let applyFromUtc = DateTime.now().toUTC();
  if ((applyFromDate || '').toString().trim()) {
    const applyFromDt = _parseRescheduleDateTime({
      value: applyFromDate,
      timezone: resolvedWindow.timezone,
      label: 'applyFromDate',
    });
    applyFromUtc = applyFromDt.startOf('day').toUTC();
  }

  const anchorTemplateId = (anchorShiftData.template_id || '').toString().trim();
  const anchorStudentIds = Array.isArray(anchorShiftData.student_ids)
    ? anchorShiftData.student_ids.map((id) => String(id))
    : [];

  const shiftsSnapshot = await db.collection('teaching_shifts')
    .where('teacher_id', '==', uid)
    .limit(600)
    .get();

  const candidateShifts = shiftsSnapshot.docs
    .filter((doc) => {
      const data = doc.data() || {};
      const status = (data.status || '').toString().trim().toLowerCase();
      if (['completed', 'cancelled', 'missed', 'active'].includes(status)) return false;

      const start = toDate(data.shift_start || data.start_time);
      if (!start || Number.isNaN(start.getTime())) return false;
      if (start < applyFromUtc.toJSDate()) return false;

      if (anchorTemplateId) {
        if ((data.template_id || '').toString().trim() !== anchorTemplateId) return false;
      }

      if (!_matchesStudentFilter({
        shiftData: data,
        studentId: studentIdFilter,
        studentName: studentNameFilter,
      })) {
        return false;
      }

      // Fallback guard: when no explicit student filter is supplied and no template_id
      // is available, keep updates within the same anchor student set.
      if (!anchorTemplateId && !studentIdFilter && !studentNameFilter && anchorStudentIds.length > 0) {
        const shiftStudentIds = Array.isArray(data.student_ids)
          ? data.student_ids.map((id) => String(id))
          : [];
        const overlaps = shiftStudentIds.some((id) => anchorStudentIds.includes(id));
        if (!overlaps) return false;
      }

      return true;
    })
    .sort((a, b) => {
      const aStart = toDate((a.data() || {}).shift_start || (a.data() || {}).start_time);
      const bStart = toDate((b.data() || {}).shift_start || (b.data() || {}).start_time);
      return (aStart?.getTime() || 0) - (bStart?.getTime() || 0);
    });

  if (candidateShifts.length === 0) {
    throw new functions.https.HttpsError(
      'not-found',
      'No future shifts matched the requested scope.',
    );
  }

  const startTemplateLocal = resolvedWindow.startDt.setZone(resolvedWindow.timezone);
  const durationMinutes = resolvedWindow.durationMinutes;
  const updatedShiftWindows = [];

  // The whole series must fit before any of it moves: one class is refused
  // when it lands on another, and a series is that same move many times. A
  // clash on a single date refuses the lot, so the teacher is never left with
  // a series half at the old time and half at the new one.
  {
    const moved = [];
    for (const doc of candidateShifts) {
      const data = doc.data() || {};
      const currentStart = toDate(data.shift_start || data.start_time);
      const currentEnd = toDate(data.shift_end || data.end_time);
      if (!currentStart || !currentEnd) continue;
      const local = DateTime.fromJSDate(currentStart, {zone: resolvedWindow.timezone});
      if (!local.isValid) continue;
      const newStart = local.set({
        hour: startTemplateLocal.hour,
        minute: startTemplateLocal.minute,
        second: 0,
        millisecond: 0,
      });
      moved.push({
        id: doc.id,
        startMs: newStart.toMillis(),
        endMs: newStart.plus({minutes: durationMinutes}).toMillis(),
      });
    }
    // A class stored without a start or an end holds no time to clash with.
    const msOf = (value) => {
      if (!value) return NaN;
      const ms = toDate(value).getTime();
      return Number.isFinite(ms) ? ms : NaN;
    };
    // Compared against every class the teacher still has ahead, read by date
    // so the answer does not depend on how many classes they have in all.
    // (A class is at most 12 hours long, so one that started earlier is over.)
    let aheadDocs = shiftsSnapshot.docs;
    try {
      const aheadSnap = await db.collection('teaching_shifts')
        .where('teacher_id', '==', uid)
        .where('shift_start', '>=', admin.firestore.Timestamp.fromMillis(Date.now() - 12 * 3600e3))
        .get();
      aheadDocs = aheadSnap.docs;
    } catch (err) {
      const missingIndex = err?.code === 9 &&
        String(err?.message || '').toLowerCase().includes('index');
      if (!missingIndex) throw err;
    }
    const mine = aheadDocs.map((d) => {
      const x = d.data() || {};
      return {
        id: d.id,
        startMs: msOf(x.shift_start || x.start_time),
        endMs: msOf(x.shift_end || x.end_time),
        status: x.status || '',
        name: x.custom_name || x.auto_generated_name || '',
      };
    });
    const clash = findSeriesMoveConflict(moved, mine, Date.now());
    if (clash) {
      const day = DateTime.fromMillis(clash.startMs, {zone: resolvedWindow.timezone})
        .toFormat('ccc, LLL d');
      throw new functions.https.HttpsError('failed-precondition',
        `You already have "${clash.conflict.name}" at that time on ${day} — pick a different time.`);
    }
  }

  let updatedCount = 0;
  for (let i = 0; i < candidateShifts.length; i += 250) {
    const chunk = candidateShifts.slice(i, i + 250);
    const batch = db.batch();

    for (const doc of chunk) {
      const data = doc.data() || {};
      const currentStart = toDate(data.shift_start || data.start_time);
      const currentEnd = toDate(data.shift_end || data.end_time);
      if (!currentStart || !currentEnd) continue;

      const currentStartLocal = DateTime.fromJSDate(currentStart, {zone: resolvedWindow.timezone});
      if (!currentStartLocal.isValid) continue;

      const newShiftStartLocal = currentStartLocal.set({
        hour: startTemplateLocal.hour,
        minute: startTemplateLocal.minute,
        second: 0,
        millisecond: 0,
      });
      const newShiftEndLocal = newShiftStartLocal.plus({minutes: durationMinutes});

      const newShiftStartUtc = newShiftStartLocal.toUTC().toJSDate();
      const newShiftEndUtc = newShiftEndLocal.toUTC().toJSDate();

      batch.update(doc.ref, {
        shift_start: admin.firestore.Timestamp.fromDate(newShiftStartUtc),
        shift_end: admin.firestore.Timestamp.fromDate(newShiftEndUtc),
        teacher_timezone: resolvedWindow.timezone,
        teacher_modified: true,
        teacher_modified_at: admin.firestore.FieldValue.serverTimestamp(),
        teacher_modified_by: uid,
        teacher_modification_reason: reason || 'Future schedule adjustment requested by teacher',
        original_start_time: admin.firestore.Timestamp.fromDate(currentStart),
        original_end_time: admin.firestore.Timestamp.fromDate(currentEnd),
        modification_count: admin.firestore.FieldValue.increment(1),
        last_modified: admin.firestore.FieldValue.serverTimestamp(),
      });

      const modificationRef = db.collection('shift_modifications').doc();
      batch.set(modificationRef, {
        shift_id: doc.id,
        teacher_id: uid,
        teacher_name: data.teacher_name || anchorShiftData.teacher_name || 'Unknown',
        original_start_time: admin.firestore.Timestamp.fromDate(currentStart),
        original_end_time: admin.firestore.Timestamp.fromDate(currentEnd),
        new_start_time: admin.firestore.Timestamp.fromDate(newShiftStartUtc),
        new_end_time: admin.firestore.Timestamp.fromDate(newShiftEndUtc),
        timezone_used: resolvedWindow.timezone,
        reason: reason || 'Future schedule adjustment',
        modified_at: admin.firestore.FieldValue.serverTimestamp(),
        modified_by_type: 'teacher',
        template_id: data.template_id || null,
      });

      updatedShiftWindows.push({
        shiftId: doc.id,
        newStart: newShiftStartUtc,
        newEnd: newShiftEndUtc,
      });
      updatedCount += 1;
    }

    await batch.commit();
  }

  let templateUpdated = false;
  if (anchorTemplateId) {
    const templateRef = db.collection('shift_templates').doc(anchorTemplateId);
    const templateDoc = await templateRef.get();
    if (templateDoc.exists) {
      const templateData = templateDoc.data() || {};
      if (templateData.teacher_id === uid) {
        const allowTemplateUpdate = _matchesStudentFilter({
          shiftData: templateData,
          studentId: studentIdFilter,
          studentName: studentNameFilter,
        });

        if (allowTemplateUpdate) {
          await templateRef.set({
            start_time: resolvedWindow.startHm,
            end_time: resolvedWindow.endHm,
            duration_minutes: durationMinutes,
            teacher_timezone: resolvedWindow.timezone,
            last_modified: admin.firestore.FieldValue.serverTimestamp(),
          }, {merge: true});
          templateUpdated = true;
        }
      }
    }
  }

  let lifecycleRescheduled = 0;
  for (const item of updatedShiftWindows) {
    try {
      await rescheduleLifecycleTasks({
        shiftId: item.shiftId,
        newStart: item.newStart,
        newEnd: item.newEnd,
      });
      lifecycleRescheduled += 1;
    } catch (taskError) {
      console.warn(
        `Warning: Failed to reschedule lifecycle tasks for shift ${item.shiftId}:`,
        taskError,
      );
    }
  }

  return {
    success: true,
    message: `Rescheduled ${updatedCount} future shift(s).`,
    updatedShiftCount: updatedCount,
    lifecycleRescheduledCount: lifecycleRescheduled,
    templateUpdated,
    timezoneUsed: resolvedWindow.timezone,
    templateId: anchorTemplateId || null,
  };
};

const teacherRescheduleFutureShifts = onCall(
  {cors: true, invoker: 'public'},
  (request) => _rescheduleFutureShiftsForTeacher(request),
);

/**
 * HTTP handler for Cloud Tasks to send shift/class notification
 * This is triggered by scheduled tasks, not called directly
 */
const handleShiftNotificationTask = onRequest(async (req, res) => {
  try {
    const {shiftId, notificationType} = req.body;
    
    console.log(`🔔 Processing notification task for shift ${shiftId}, type: ${notificationType}`);
    
    const shiftDoc = await admin.firestore().collection('teaching_shifts').doc(shiftId).get();
    
    if (!shiftDoc.exists) {
      console.log(`Shift ${shiftId} no longer exists - skipping notification`);
      return res.status(200).json({success: true, skipped: true, reason: 'Shift not found'});
    }
    
    const shift = shiftDoc.data();
    
    // Skip if shift is cancelled
    if (shift.status === 'cancelled') {
      console.log(`Shift ${shiftId} is cancelled - skipping notification`);
      return res.status(200).json({success: true, skipped: true, reason: 'Shift cancelled'});
    }
    
    const shiftStart = shift.shift_start.toDate();
    const now = new Date();
    const minutesUntilShift = Math.floor((shiftStart.getTime() - now.getTime()) / 1000 / 60);
    
    // Skip if shift already started
    if (minutesUntilShift < 0) {
      console.log(`Shift ${shiftId} already started - skipping notification`);
      return res.status(200).json({success: true, skipped: true, reason: 'Shift already started'});
    }
    
    const displayName = shift.custom_name || shift.auto_generated_name || 'Your class';
    const teacherId = shift.teacher_id;
    const teacherName = shift.teacher_name || 'your teacher';
    
    let teacherNotificationSent = false;
    let studentNotificationsSent = 0;
    
    // Send teacher notification (check preferences)
    if (teacherId) {
      const teacherDoc = await admin.firestore().collection('users').doc(teacherId).get();
      if (teacherDoc.exists) {
        const teacherData = teacherDoc.data();
        const notifPrefs = teacherData.notificationPreferences || {};
        const isEnabled = notifPrefs.shiftEnabled !== false;
        
        if (isEnabled) {
          const teacherTimezone = await getUserTimezone(teacherId);
          const shiftDateTime = formatDateInTimezone(shiftStart, teacherTimezone);
          
          const notification = {
            title: '🔔 Class Starting Soon',
            body: `${displayName} starts in ${minutesUntilShift} minutes at ${shiftDateTime}`,
          };
          
          const data = {
            type: 'shift',
            action: 'reminder',
            shiftId,
            teacherId,
          };
          
          const result = await sendFCMNotificationToTeacher(teacherId, notification, data);
          teacherNotificationSent = result.success;
        }
      }
    }
    
    // Send student notifications (check each student's preferences)
    const studentIds = shift.student_ids || [];
    for (const studentId of studentIds) {
      try {
        const studentDoc = await admin.firestore().collection('users').doc(studentId).get();
        if (!studentDoc.exists) continue;
        
        const studentData = studentDoc.data();
        const notifPrefs = studentData.notificationPreferences || {};
        // Default to enabled for students
        const isEnabled = notifPrefs.classEnabled !== false;
        
        if (!isEnabled) {
          console.log(`Class notifications disabled for student ${studentId}`);
          continue;
        }
        
        const studentTimezone = await getUserTimezone(studentId);
        const shiftDateTime = formatDateInTimezone(shiftStart, studentTimezone);
        
        const notification = {
          title: '📚 Class Starting Soon!',
          body: `${displayName} with ${teacherName} starts in ${minutesUntilShift} minutes at ${shiftDateTime}`,
        };
        
        const data = {
          type: 'class_reminder',
          action: 'reminder',
          shiftId,
        };
        
        const result = await sendFCMNotificationToStudent(studentId, notification, data);
        if (result.success) studentNotificationsSent++;
      } catch (error) {
        console.error(`Error sending to student ${studentId}:`, error);
      }
    }
    
    console.log(`✅ Notification task completed: teacher=${teacherNotificationSent}, students=${studentNotificationsSent}`);
    
    res.status(200).json({
      success: true,
      teacherNotificationSent,
      studentNotificationsSent,
    });
  } catch (error) {
    console.error('handleShiftNotificationTask error:', error);
    res.status(500).json({success: false, error: error.message});
  }
});

/**
 * Schedule a notification task for a shift
 * @param {string} shiftId - The shift ID
 * @param {Date} shiftStart - When the shift starts
 * @param {number} minutesBefore - How many minutes before to send notification (default 15)
 */
const scheduleShiftNotificationTask = async (shiftId, shiftStart, minutesBefore = 15) => {
  try {
    await ensureTasksConfig();
    
    const notificationTime = new Date(shiftStart.getTime() - (minutesBefore * 60 * 1000));
    
    // Don't schedule if notification time is in the past
    if (notificationTime.getTime() <= Date.now()) {
      console.log(`Notification time for shift ${shiftId} is in the past - skipping`);
      return {success: false, reason: 'Notification time in past'};
    }
    
    const queue = queuePath();
    const serviceAccountEmail = await getTasksServiceAccount();
    const taskId = `shift-${shiftId}-notification-${minutesBefore}min`;
    const fullTaskName = tasksClient.taskPath(PROJECT_ID, 'northamerica-northeast1', 'shift-lifecycle-queue', taskId);
    
    // Delete existing task if any
    await deleteTaskIfExists(fullTaskName);
    
    const task = {
      name: fullTaskName,
      httpRequest: {
        httpMethod: 'POST',
        url: buildFunctionUrl('handleShiftNotificationTask'),
        headers: {'Content-Type': 'application/json'},
        body: encodeTaskBody({
          shiftId,
          notificationType: 'reminder',
          minutesBefore,
        }),
        oidcToken: {
          serviceAccountEmail,
        },
      },
      scheduleTime: toScheduleTime(ensureFutureDate(notificationTime)),
    };
    
    await tasksClient.createTask({parent: queue, task});
    console.log(`✅ Scheduled notification task for shift ${shiftId} at ${notificationTime.toISOString()}`);
    
    return {success: true, scheduledFor: notificationTime.toISOString()};
  } catch (error) {
    console.error(`Error scheduling notification for shift ${shiftId}:`, error);
    return {success: false, error: error.message};
  }
};

/**
 * Cancel a scheduled notification task
 */
const cancelShiftNotificationTask = async (shiftId, minutesBefore = 15) => {
  try {
    const taskId = `shift-${shiftId}-notification-${minutesBefore}min`;
    const fullTaskName = tasksClient.taskPath(PROJECT_ID, 'northamerica-northeast1', 'shift-lifecycle-queue', taskId);
    await deleteTaskIfExists(fullTaskName);
    console.log(`🗑️ Cancelled notification task for shift ${shiftId}`);
    return {success: true};
  } catch (error) {
    console.error(`Error cancelling notification for shift ${shiftId}:`, error);
    return {success: false, error: error.message};
  }
};

module.exports = {
  __test__: {
    partitionEntriesForPayment,
    isStampedeDuplicate,
    findClaimConflict,
    findSeriesMoveConflict,
    _rescheduleFutureShiftsForTeacher,
    _resolveRescheduleWindow,
    notifyTeachersOfPublishedShiftOffer,
    recordShiftTradeEvent,
  },
  scheduleShiftLifecycle,
  handleShiftStartTask,
  handleShiftEndTask,
  onTimesheetWritten,
  onFormResponseWritten,
  handleShiftNotificationTask,
  onShiftCreated,
  onShiftUpdated,
  onShiftCancelled,
  onShiftDeleted,
  sendScheduledShiftReminders,
  scheduleUpcomingShiftLifecycleTasks,
  scheduleShiftNotificationTask,
  cancelShiftNotificationTask,
  fixActiveShiftsStatus,
  fixTimesheetsPayAndStatus,
  fixTimesheetsPayment,
  teacherRescheduleShift,
  teacherRescheduleFutureShifts,
  // CORS + public Cloud Run invoker so browser OPTIONS preflight succeeds; auth
  // is still required inside the handler (request.auth).
  claimShift: onCall({cors: true, invoker: 'public'}, async (request) => {
    try {
      if (!request.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
      }
      const {shiftId} = request.data || {};
      if (!shiftId) {
        throw new functions.https.HttpsError('invalid-argument', 'shiftId is required');
      }
      await transferOfferedShift({shiftId: String(shiftId), toUid: request.auth.uid, assignedBy: null});
      return {success: true};
    } catch (error) {
      console.error('[claimShift] Error:', error);
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      throw new functions.https.HttpsError(
        'internal',
        error && error.message ? String(error.message) : 'claimShift failed',
      );
    }
  }),

  // An admin gives an offered class or duty to a chosen teacher. Same checks
  // and same hand-over as a teacher claiming it themselves.
  assignOfferedShift: onCall({cors: true, invoker: 'public'}, async (request) => {
    try {
      if (!request.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
      }
      await requireAdminCaller(request.auth.uid);
      const {shiftId, teacherId} = request.data || {};
      if (!shiftId || !teacherId) {
        throw new functions.https.HttpsError('invalid-argument', 'shiftId and teacherId are required');
      }
      await transferOfferedShift({
        shiftId: String(shiftId),
        toUid: String(teacherId),
        assignedBy: request.auth.uid,
      });
      return {success: true};
    } catch (error) {
      console.error('[assignOfferedShift] Error:', error);
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      throw new functions.https.HttpsError(
        'internal',
        error && error.message ? String(error.message) : 'assignOfferedShift failed',
      );
    }
  }),

  // Offer one or more classes / duties to others, or take the offers back.
  // The holder may do it for their own; an admin for anybody's. Each shift is
  // judged on its own, so one that already started does not block the rest.
  setShiftOffers: onCall({cors: true, invoker: 'public'}, async (request) => {
    try {
      if (!request.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
      }
      const uid = request.auth.uid;
      const data = request.data || {};
      const offered = data.offered === true;
      const shiftIds = Array.isArray(data.shiftIds) ?
        [...new Set(data.shiftIds.map((id) => String(id || '').trim()).filter(Boolean))] :
        [];
      if (shiftIds.length === 0) {
        throw new functions.https.HttpsError('invalid-argument', 'shiftIds is required');
      }
      if (shiftIds.length > 60) {
        throw new functions.https.HttpsError('invalid-argument', 'At most 60 shifts at a time');
      }

      const db = admin.firestore();
      const callerDoc = await db.collection('users').doc(uid).get();
      const callerIsAdmin = shiftTrading.isAdminUser(callerDoc.exists ? callerDoc.data() : null);
      const nowMs = Date.now();
      const results = [];

      for (const shiftId of shiftIds) {
        const shiftRef = db.collection('teaching_shifts').doc(shiftId);
        try {
          await db.runTransaction(async (transaction) => {
            const snap = await transaction.get(shiftRef);
            if (!snap.exists) {
              throw new functions.https.HttpsError('not-found', 'Shift not found');
            }
            const shiftData = snap.data();
            const isHolder = shiftData.teacher_id === uid;
            if (!isHolder && !callerIsAdmin) {
              throw new functions.https.HttpsError('permission-denied', 'This is not your class');
            }
            if (offered) {
              if (shiftData.is_published === true) return;
              const refusal = shiftTrading.offerRefusal(shiftData, nowMs);
              if (refusal) {
                throw new functions.https.HttpsError('failed-precondition', refusal);
              }
              transaction.update(shiftRef, {
                is_published: true,
                published_at: admin.firestore.FieldValue.serverTimestamp(),
                published_by: uid,
                original_teacher_id: shiftData.teacher_id || null,
                original_teacher_name: shiftData.teacher_name || '',
                last_modified: admin.firestore.FieldValue.serverTimestamp(),
              });
            } else {
              if (shiftData.is_published !== true) return;
              transaction.update(shiftRef, {
                is_published: false,
                published_at: null,
                published_by: null,
                original_teacher_id: admin.firestore.FieldValue.delete(),
                original_teacher_name: admin.firestore.FieldValue.delete(),
                shift_trade_withdrawn_by: uid,
                last_modified: admin.firestore.FieldValue.serverTimestamp(),
              });
            }
          });
          results.push({shiftId, ok: true});
        } catch (err) {
          results.push({
            shiftId,
            ok: false,
            reason: err instanceof functions.https.HttpsError ? err.message : 'Could not update this class',
          });
          if (!(err instanceof functions.https.HttpsError)) {
            console.error(`[setShiftOffers] ${shiftId}`, err);
          }
        }
      }

      return {success: results.every((r) => r.ok), results};
    } catch (error) {
      console.error('[setShiftOffers] Error:', error);
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      throw new functions.https.HttpsError(
        'internal',
        error && error.message ? String(error.message) : 'setShiftOffers failed',
      );
    }
  }),
};

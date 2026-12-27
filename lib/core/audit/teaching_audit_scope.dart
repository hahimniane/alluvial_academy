/// What a teaching audit covers: the classes a person teaches.
///
/// A leadership duty, a meeting or a training belongs to the leader's own pay
/// and never to a teaching audit. Counted there, a duty the person missed
/// became a missed class, and a duty they clocked was added to their teaching
/// hours while leader pay counted it again.
///
/// A class or clock-in record with no category is a class.
bool countsInTeachingAudit(Map<String, dynamic>? record) {
  if (record == null) return true;
  final raw = record['shift_category'] ?? record['shiftCategory'];
  final category = raw is String ? raw.trim().toLowerCase() : '';
  return category.isEmpty || category == 'teaching';
}

/// A class an admin paused: for a break, or because its teacher asked and an
/// admin approved.
///
/// It was taken off the schedule on purpose, so it is not a class the teacher
/// was due to teach. It stays in the audit's list as cancelled, but it is not
/// counted as scheduled: counted there, an approved pause pulled the teacher's
/// completion rate down. An ordinary cancellation is not a pause.
bool isPausedClass(Map<String, dynamic>? record) {
  if (record == null) return false;
  final status = (record['status'] ?? '').toString().trim().toLowerCase();
  if (status != 'cancelled') return false;
  bool has(String key) {
    final value = record[key];
    return value is String && value.trim().isNotEmpty;
  }

  return has('pre_pause_status') || has('pause_request_id');
}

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

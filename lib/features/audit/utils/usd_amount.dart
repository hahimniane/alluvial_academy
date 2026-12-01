/// Reads a dollar amount typed into the leader audit (pay for the month,
/// bonus, pay cut).
///
/// People type amounts the way they write them: `$1,500`, `1500 USD`,
/// `1 500`, `1500,50`. Reading those with a plain `double.tryParse` gave 0
/// for anything with a symbol, word or space, so the pay saved as 0 while the
/// CEO notes beside it saved fine, and approval was refused.
///
/// Returns:
/// - `0` for a blank field (no amount),
/// - the amount, rounded to cents, when the text reads as one,
/// - `null` when there is text but no clear amount (letters only, a negative
///   amount, more than one number), so the caller can say so instead of
///   saving 0.
///
/// Separators: when both `.` and `,` appear, the last one is the decimal mark
/// (`1,500.50`, `1.500,50`). A lone `,` followed by exactly three digits is a
/// thousands separator (`1,500`); otherwise it is the decimal mark (`1500,5`).
/// A lone `.` is always the decimal mark. Spaces (including the narrow
/// no-break space French formatting uses) and apostrophes are thousands
/// separators.
double? parseUsdAmount(String? raw) {
  final text = (raw ?? '').trim();
  if (text.isEmpty) return 0;

  // Drop thousands spaces and apostrophes first so "1 500" stays one number.
  var s = text.replaceAll(RegExp("[\\s\u00A0\u202F'\u2019]"), '');
  // Drop currency signs and words ($, USD, US$, dollars...).
  s = s.replaceAll(
      RegExp(r'(usd|us\$|dollars?|\$)', caseSensitive: false), '');
  if (s.isEmpty) return null;

  // Anything left must be digits and separators only.
  if (!RegExp(r'^[0-9.,]+$').hasMatch(s)) return null;
  if (!RegExp(r'[0-9]').hasMatch(s)) return null;

  final lastDot = s.lastIndexOf('.');
  final lastComma = s.lastIndexOf(',');
  String normalized;
  if (lastDot >= 0 && lastComma >= 0) {
    final decimalIsDot = lastDot > lastComma;
    final thousands = decimalIsDot ? ',' : '.';
    final decimal = decimalIsDot ? '.' : ',';
    normalized = s.replaceAll(thousands, '');
    if (decimal.allMatches(normalized).length > 1) return null;
    normalized = normalized.replaceAll(decimal, '.');
  } else if (lastComma >= 0) {
    final count = ','.allMatches(s).length;
    final after = s.length - lastComma - 1;
    if (count > 1) {
      // 1,500,000: every comma groups three digits.
      if (!RegExp(r'^\d{1,3}(,\d{3})+$').hasMatch(s)) return null;
      normalized = s.replaceAll(',', '');
    } else if (after == 3 && lastComma > 0) {
      normalized = s.replaceAll(',', '');
    } else {
      normalized = s.replaceAll(',', '.');
    }
  } else if (lastDot >= 0) {
    final count = '.'.allMatches(s).length;
    if (count > 1) {
      // 1.500.000: every dot groups three digits.
      if (!RegExp(r'^\d{1,3}(\.\d{3})+$').hasMatch(s)) return null;
      normalized = s.replaceAll('.', '');
    } else {
      normalized = s;
    }
  } else {
    normalized = s;
  }

  final value = double.tryParse(normalized);
  if (value == null || value.isNaN || value.isInfinite || value < 0) {
    return null;
  }
  return (value * 100).roundToDouble() / 100;
}

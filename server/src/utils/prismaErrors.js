export function isUniqueViolation(err, fieldHint = '') {
  if (!err || err.code !== 'P2002') return false;
  if (!fieldHint) return true;
  const target = Array.isArray(err.meta?.target)
    ? err.meta.target.join(',')
    : String(err.meta?.target || err.message || '');
  return target.toLowerCase().includes(fieldHint.toLowerCase());
}

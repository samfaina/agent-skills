export function average(values) {
  if (values.length === 0) throw new RangeError('average() needs at least one value');
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

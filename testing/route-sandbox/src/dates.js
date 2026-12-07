// Formats a Date as YYYY-MM-DD, in UTC.
export function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

// Reads a YYYY-MM-DD string as a Date at midnight UTC.
export function parseDate(text) {
  return new Date(`${text}T00:00:00Z`);
}

export function capitalize(text) {
  if (text === '') return text;
  return text[0].toUpperCase() + text.slice(1);
}

export function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

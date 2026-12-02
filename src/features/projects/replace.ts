import type { Text } from '@codemirror/state';

export function literalPattern(query: string, sensitive: boolean) {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), sensitive ? 'gu' : 'giu');
}

export function literalChanges(
  document: Text,
  query: string,
  replacement: string,
  sensitive: boolean,
) {
  if (!query) return [];
  const expression = literalPattern(query, sensitive);
  const changes = [];
  let offset = 0;
  // CodeMirror counts one position per line break, including in CRLF files.
  for (const line of document.iterLines()) {
    for (const match of line.matchAll(expression)) {
      const from = offset + match.index;
      changes.push({ from, to: from + match[0].length, insert: replacement });
    }
    offset += line.length + 1;
  }
  return changes;
}

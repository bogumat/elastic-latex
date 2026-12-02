import type { EditorState, Text } from '@codemirror/state';

interface Section {
  title: string;
  line: number;
}
export interface SourceLocation {
  line: number;
  section?: Section;
}
interface OutlineEntry {
  line: number;
  kind: 'heading' | 'begin' | 'end';
  value: string;
}

const byDocument = new WeakMap<Text, Section[]>();
const byLeaf = new WeakMap<Text, OutlineEntry[]>();
const heading =
  /^\s*\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?(?:\[[^\]]*\])?\{/;
const literal = /^\s*\\(begin|end)\{(verbatim\*?|Verbatim|lstlisting|minted)\}/;

function headingTitle(text: string, start: number) {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '%') break;
    else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i);
  }
}

// CodeMirror reuses the untouched leaves of its text tree between edits.
// Store relative line numbers so an edit above a leaf can reuse its entries too.
function leafEntries(leaf: Text) {
  const cached = byLeaf.get(leaf);
  if (cached) return cached;
  const entries: OutlineEntry[] = [];
  let line = 0;
  for (const text of leaf.iterLines()) {
    line++;
    const boundary = literal.exec(text);
    if (boundary) {
      const kind = boundary[1] === 'begin' ? 'begin' : 'end';
      entries.push({ line, kind, value: boundary[2] });
      if (kind === 'begin' && text.includes(`\\end{${boundary[2]}}`, boundary[0].length))
        entries.push({ line, kind: 'end', value: boundary[2] });
      continue;
    }
    const command = heading.exec(text);
    const title = command && headingTitle(text, command[0].length);
    if (title) entries.push({ line, kind: 'heading', value: title });
  }
  byLeaf.set(leaf, entries);
  return entries;
}

function sectionsIn(doc: Text) {
  const cached = byDocument.get(doc);
  if (cached) return cached;
  const sections: Section[] = [];
  let environment: string | undefined;
  let offset = 0;
  function visit(node: Text) {
    if (node.children) {
      node.children.forEach(visit);
      return;
    }
    for (const entry of leafEntries(node)) {
      if (environment) {
        if (entry.kind === 'end' && entry.value === environment) environment = undefined;
      } else if (entry.kind === 'begin') environment = entry.value;
      else if (entry.kind === 'heading')
        sections.push({ line: offset + entry.line, title: entry.value });
    }
    offset += node.lines;
  }
  visit(doc);
  byDocument.set(doc, sections);
  return sections;
}

export function locationAt(doc: Text, position: number): SourceLocation {
  const sections = sectionsIn(doc);
  const line = doc.lineAt(position).number;
  let low = 0;
  let high = sections.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sections[middle].line <= line) low = middle + 1;
    else high = middle;
  }
  return { line, section: sections[low - 1] };
}

export function sourceLocation(state: EditorState): SourceLocation {
  return locationAt(state.doc, state.selection.main.head);
}

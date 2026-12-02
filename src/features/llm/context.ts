import type { Text } from '@codemirror/state';
import type { Documents } from '../editor/documents';
import { codeContext, escaped } from '../editor/latex-syntax';
import { locationAt } from '../editor/outline';
import type { EditTarget } from './selection';

export interface ModelContext {
  section?: string;
  before?: string;
  after?: string;
  setup?: string;
  labels?: string;
  citationKeys?: string;
}
export const groups = {
  nearby: ['section', 'before', 'after'],
  setup: ['setup'],
  keys: ['labels', 'citationKeys'],
} as const;
export type ContextGroup = keyof typeof groups;
const prefixLimit = 32 * 1024;
const encoder = new TextEncoder();

function fit(text: string, bytes: number, tail = false) {
  const chars = Array.from(
    (tail ? text.slice(-bytes) : text.slice(0, bytes)).replace(
      /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,
      '',
    ),
  );
  if (tail) chars.reverse();
  let used = 0;
  let n = 0;
  for (const c of chars) {
    used += c.length === 2 ? 4 : c.charCodeAt(0) < 128 ? 1 : c.charCodeAt(0) < 2048 ? 2 : 3;
    if (used > bytes) break;
    n++;
  }
  const kept = chars.slice(0, n);
  return (tail ? kept.reverse() : kept).join('');
}

function nearbyText(target: EditTarget): ModelContext {
  const doc = target.doc;
  const first = doc.lineAt(target.from).number;
  const last = doc.lineAt(target.to).number;
  const start = Math.max(doc.line(Math.max(1, first - 6)).from, target.from - 1536);
  const end = Math.min(doc.line(Math.min(doc.lines, last + 6)).to, target.to + 1536);
  // A UTF-16 slice may start or end in the middle of an astral character.
  const before = fit(doc.sliceString(start, target.from), 1536, true);
  const after = fit(doc.sliceString(target.to, end), 1536);
  const heading = locationAt(doc, target.from).section;
  return {
    section: heading && fit(heading.title, 512),
    before: before.trim() ? before : undefined,
    after: after.trim() ? after : undefined,
  };
}

function prefix(doc: Text) {
  const text = doc.sliceString(0, Math.min(doc.length, prefixLimit));
  return doc.length > prefixLimit ? text.slice(0, Math.max(0, text.lastIndexOf('\n'))) : text;
}

// Read complete balanced arguments; a truncated or unsupported declaration is omitted.
function argument(text: string, at: number, open: string, close: string, limit = 1536) {
  if (text[at] !== open) return;
  let depth = 1;
  let braces = 0;
  for (let i = at + 1; i < text.length && i - at <= limit; i++) {
    const c = text[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (open !== '{' && c === '{') {
      braces++;
      continue;
    }
    if (open !== '{' && c === '}') {
      braces--;
      continue;
    }
    if (braces) continue;
    if (c === open) depth++;
    if (c === close && --depth === 0) return i + 1;
  }
}

function setupIn(preamble: string) {
  const pattern =
    /^[ \t]*(\\(documentclass|usepackage|RequirePackage|newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|newenvironment|renewenvironment)\*?)(?![a-zA-Z@])/gm;
  const declarations = new Set<string>();
  let bytes = 0;
  for (let m; (m = pattern.exec(preamble));) {
    const start = pattern.lastIndex - m[1].length;
    let at = pattern.lastIndex;
    const skip = () => {
      while (at < preamble.length && /\s/.test(preamble[at])) at++;
    };
    const group = (open: string, close: string) => {
      skip();
      const end = argument(preamble, at, open, close);
      if (end === undefined) return false;
      at = end;
      return true;
    };
    const optional = () => {
      skip();
      return preamble[at] !== '[' || group('[', ']');
    };
    if (['documentclass', 'usepackage', 'RequirePackage'].includes(m[2])) {
      if (!optional() || !group('{', '}')) continue;
    } else {
      skip();
      if (preamble[at] === '\\') {
        const name = /^\\[a-zA-Z@]+/.exec(preamble.slice(at, at + 256));
        if (!name) continue;
        at += name[0].length;
      } else if (!group('{', '}')) continue;
      if (!optional() || !optional() || !group('{', '}')) continue;
      if (m[2].endsWith('environment') && !group('{', '}')) continue;
    }
    pattern.lastIndex = at;
    const declaration = preamble.slice(start, at).replace(/[ \t]+\n/g, '\n');
    const size = encoder.encode(declaration).length + (declarations.size ? 1 : 0);
    if (size > 1536 || bytes + size > 3072 || declarations.has(declaration)) continue;
    declarations.add(declaration);
    bytes += size;
  }
  return [...declarations].join('\n') || undefined;
}

function addKeys(set: Set<string>, matches: Iterable<RegExpMatchArray>, code: string) {
  for (const m of matches) {
    if (set.size >= 40) break;
    if (!escaped(code, m.index!)) set.add(m[1]);
  }
}

function keyList(keys: Set<string>) {
  const list: string[] = [];
  let bytes = 0;
  for (const key of keys) {
    const extra = encoder.encode(key).length + (list.length ? 2 : 0);
    if (bytes + extra > 1024) break;
    bytes += extra;
    list.push(key);
  }
  return list.join(', ') || undefined;
}

export function snapshotInputs(target: EditTarget, documents: Documents, root: string) {
  const buffers = new Map<string, Text>();
  for (const file of documents.files.values()) buffers.set(file.path, file.state.doc);
  buffers.set(target.path, target.doc);
  return { nearby: nearbyText(target), active: prefix(target.doc), buffers, root };
}

export interface SourceWindow {
  text: string;
  tail: string;
}

function windowOf(doc: Text, includeTail: boolean): SourceWindow {
  let tail = '';
  if (includeTail && doc.length > prefixLimit) {
    const last = doc.sliceString(doc.length - 8192);
    const newline = last.indexOf('\n');
    if (newline >= 0) tail = last.slice(newline + 1);
  }
  return { text: prefix(doc), tail };
}

function preamble(code: string) {
  const body = code.search(/\\begin\s*\{document\}/);
  return body < 0 ? code : code.slice(0, body);
}

// The compiler runs from the project directory. Only follow literal paths inside it.
function literalPath(raw: string, type: 'tex' | 'bib') {
  const path = raw.trim().replace(/^\.\//, '');
  if (
    !path ||
    !/^[\p{L}\p{N}_ /.-]+$/u.test(path) ||
    path.split('/').some((part) => !part || part.startsWith('.'))
  )
    return;
  const leaf = path.split('/').at(-1)!;
  if (leaf.includes('.') && !leaf.endsWith('.' + type)) return;
  return leaf.includes('.') ? path : path + '.' + type;
}

function bibliographyPaths(code: string) {
  const paths = new Set<string>();
  for (const m of code.matchAll(
    /\\(?:addbibresource(?:\[[^\]\n]*\])?|bibliography)\s*\{([^{}\n]+)\}/g,
  )) {
    if (escaped(code, m.index!)) continue;
    for (const raw of m[1].split(',')) {
      const path = literalPath(raw, 'bib');
      if (path) paths.add(path);
      if (paths.size === 2) return [...paths];
    }
  }
  return [...paths];
}

function preambleInputs(code: string, root: string) {
  const paths = new Set<string>();
  const pattern = /^[ \t]*\\input\s*\{([^{}\n]+)\}/gm;
  for (const m of code.matchAll(pattern)) {
    const path = literalPath(m[1], 'tex');
    if (path && path !== root) paths.add(path);
    if (paths.size === 2) break;
  }
  return { paths: [...paths], pattern };
}

function bibliographyKeys(text: string, keys: Set<string>) {
  const entries = /^[ \t]*@([a-z]+)\s*([({])/gim;
  let m;
  while (keys.size < 40 && (m = entries.exec(text))) {
    const at = entries.lastIndex;
    if (!/^(comment|string|preamble)$/i.test(m[1])) {
      const key = /^\s*([^\s,{}()]{1,128})\s*,/.exec(text.slice(at, at + 256));
      if (key) keys.add(key[1]);
    }
    // Skip the full record, including entry-looking text in abstracts or comments.
    const end = argument(text, at - 1, m[2], m[2] === '{' ? '}' : ')', text.length);
    if (!end) break;
    entries.lastIndex = end;
  }
}

export async function collectContext(
  snapshot: ReturnType<typeof snapshotInputs>,
  read: (path: string, includeTail: boolean) => Promise<SourceWindow>,
) {
  const errors: string[] = [];
  async function load(path: string) {
    const includeTail = path === snapshot.root;
    const doc = snapshot.buffers.get(path);
    if (doc) return { path, ...windowOf(doc, includeTail) };
    try {
      return { path, ...(await read(path, includeTail)) };
    } catch {
      errors.push(path);
      return { path, text: '', tail: '' };
    }
  }
  const root = snapshot.root ? await load(snapshot.root) : undefined;
  const rootCode = codeContext(root?.text ?? '').text;
  const tailCode = codeContext(root?.tail ?? '').text;
  const rootPreamble = preamble(rootCode);
  const inputs = preambleInputs(rootPreamble, snapshot.root);
  const [preambles, bibs] = await Promise.all([
    Promise.all(inputs.paths.map(load)),
    Promise.all(bibliographyPaths(rootCode + '\n' + tailCode).map(load)),
  ]);
  const activeCode = snapshot.active === root?.text ? rootCode : codeContext(snapshot.active).text;
  const labels = new Set<string>();
  const citations = new Set<string>();
  for (const code of new Set([activeCode, rootCode, tailCode])) {
    addKeys(labels, code.matchAll(/\\label\s*\{([^\s{},]{1,128})\}/g), code);
    addKeys(
      citations,
      code.matchAll(/\\bibitem\s*(?:\[[^\]\n]*\]\s*)?\{([^\s{},]{1,128})\}/g),
      code,
    );
  }
  for (const { text } of bibs) bibliographyKeys(text, citations);
  const included = new Map(preambles.map((p) => [p.path, preamble(codeContext(p.text).text)]));
  const expanded = rootPreamble.replace(inputs.pattern, (_, raw: string) => {
    const path = literalPath(raw, 'tex') ?? '';
    const declarations = included.get(path);
    included.delete(path);
    return declarations ?? '';
  });
  return {
    data: {
      ...snapshot.nearby,
      setup: setupIn(expanded),
      labels: keyList(labels),
      citationKeys: keyList(citations),
    },
    setupPaths: [snapshot.root, ...inputs.paths].filter(Boolean),
    bibPaths: bibs.map((b) => b.path),
    errors,
  };
}

export function selectedContext(all: ModelContext, chosen: ContextGroup[]) {
  const result: ModelContext = {};
  for (const group of chosen) {
    for (const field of groups[group]) if (all[field]) result[field] = all[field];
  }
  return Object.keys(result).length ? result : undefined;
}

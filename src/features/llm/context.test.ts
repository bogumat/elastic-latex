import { describe, it, expect, vi } from 'vitest';
import { Documents } from '../editor/documents';
import { capture } from './selection';
import { collectContext, selectedContext, snapshotInputs } from './context';

function fixtures(source: string) {
  const docs = new Documents('test', {
    readFile: async () => {
      throw Error();
    },
    saveFile: async () => '2',
  });
  docs.holdAutosave(true);
  const add = (path: string, text: string) =>
    docs.add(path, { text, version: '1', lineEnding: '\n' });
  const file = add('chapters/results.tex', source);
  const pos = source.indexOf('TARGET');
  return { docs, file, add, target: capture(file, pos, pos + 6) };
}

describe('LaTeX request context', () => {
  it('takes nearby wording from the captured buffer and reads only direct literal dependencies', async () => {
    const f = fixtures(
      '\\section{Results}\nWe used scale A.\nTARGET then measured B.\\label{sec:B}',
    );
    const root = String.raw`\documentclass[11pt]{article}
% \input{secret}
\input{macros}
\input{../outside}
\addbibresource{refs.bib}
\author{Unrelated metadata}
\begin{document}
\input{chapters/results}
\newcommand{\bodyonly}{skip}
\end{document}`;
    f.add(
      'macros.tex',
      String.raw`\usepackage{booktabs} % private annotation
\newcommand{\unit}[2][m]{%
  \ensuremath{#2\,\mathrm{#1}}}
\newenvironment{result}{\begingroup}{\endgroup}
\input{recursive}
\begin{verbatim}
\usepackage{example}
\end{verbatim}`,
    );
    const snapshot = snapshotInputs(f.target, f.docs, 'main.tex');
    f.docs.edit(f.file, {
      changes: { from: 0, to: f.file.state.doc.length, insert: 'different draft' },
    });
    const read = vi.fn(async (path: string) => {
      if (path === 'main.tex') return { text: root, tail: '' };
      if (path === 'refs.bib')
        return { text: '@article{Wang2024,\n title={Private metadata}\n}', tail: '' };
      throw Error(path);
    });
    const { data, errors } = await collectContext(snapshot, read);
    expect(errors).toEqual([]);
    expect(read.mock.calls.map(([path]) => path)).toEqual(['main.tex', 'refs.bib']);
    expect(data).toMatchObject({
      section: 'Results',
      before: expect.stringContaining('We used scale A.'),
      after: expect.stringContaining('then measured B.'),
      labels: 'sec:B',
      citationKeys: 'Wang2024',
    });
    expect(data.setup).toContain('\\usepackage{booktabs}');
    expect(data.setup).toContain('\\ensuremath{#2\\,\\mathrm{#1}}}');
    expect(data.setup).toContain('\\newenvironment{result}');
    expect(JSON.stringify(data)).not.toMatch(
      /TARGET|different draft|private|metadata|recursive|example|bodyonly/i,
    );
    expect(selectedContext(data, ['keys'])).toEqual({ labels: 'sec:B', citationKeys: 'Wang2024' });
    expect(selectedContext(data, [])).toBeUndefined();
  });
  it('bounds Unicode excerpts, keeps complete declarations and deduplicates keys', async () => {
    const f = fixtures('😀'.repeat(1001) + 'TARGET' + '😀'.repeat(1001));
    f.add(
      'main.tex',
      '\\label{one} \\label{one}\n\\newcommand{\\tooLong}{' +
        '2'.repeat(2000) +
        '}\n\\usepackage{ok}',
    );
    const { data } = await collectContext(
      snapshotInputs(f.target, f.docs, 'main.tex'),
      async () => {
        throw Error();
      },
    );
    expect(new TextEncoder().encode(data.before).length).toBe(1536);
    expect(data.after).toBe('😀'.repeat(384));
    expect(data.before).toBe(data.after);
    expect(data.setup).toBe('\\usepackage{ok}');
    expect(data.labels).toBe('one');
  });
  it('preserves available context if a referenced file cannot be read', async () => {
    const f = fixtures('Before TARGET after.');
    f.add('main.tex', '\\documentclass{article}\n\\input{missing}');
    const { data, errors } = await collectContext(
      snapshotInputs(f.target, f.docs, 'main.tex'),
      async () => {
        throw Error('missing');
      },
    );
    expect(errors).toEqual(['missing.tex']);
    expect(data.setup).toBe('\\documentclass{article}');
    expect(data.before).toBe('Before ');
  });
  it('finds a trailing bibliography in a long root and ignores entries nested in BibTeX metadata', async () => {
    const f = fixtures('TARGET');
    f.add(
      'main.tex',
      '\\newcommand{\\first}{A}\n\\input{format}\n\\renewcommand{\\first}{C}\n\\begin{document}\n' +
        'Manuscript text.\n'.repeat(4000) +
        '\\bibliography{papers}\n\\end{document}',
    );
    f.add('format.tex', '\\renewcommand{\\first}{B}');
    f.add(
      'papers.bib',
      '@comment{\n@article{fake, title={Hidden}}\n}\n@article{real,\n abstract={\n@book{example,}\n}\n}',
    );
    const { data } = await collectContext(
      snapshotInputs(f.target, f.docs, 'main.tex'),
      async () => {
        throw Error();
      },
    );
    expect(data.citationKeys).toBe('real');
    expect(data.setup).toBe(
      '\\newcommand{\\first}{A}\n\\renewcommand{\\first}{B}\n\\renewcommand{\\first}{C}',
    );
  });
});

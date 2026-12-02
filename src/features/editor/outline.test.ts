import { EditorState } from '@codemirror/state';
import { expect, it } from 'vitest';
import { sourceLocation } from './outline';

it('reuses heading positions after earlier edits and tracks literal blocks across leaves', () => {
  const lines = Array<string>(300).fill('body');
  lines[2] = '\\section[short]{Title {with} braces}\\label{intro}';
  lines[10] = '\\begin{verbatim*}';
  lines[90] = '\\section{Example}';
  lines[130] = '\\end{verbatim*}';
  lines[150] = '\\section*{Final}';
  const state = EditorState.create({ doc: lines.join('\n') });
  const at = (state: EditorState, line: number) =>
    sourceLocation(state.update({ selection: { anchor: state.doc.line(line).from } }).state);
  expect(at(state, 1).section).toBeUndefined();
  expect(at(state, 100).section).toEqual({ title: 'Title {with} braces', line: 3 });
  expect(at(state, 180).section).toEqual({ title: 'Final', line: 151 });
  const edited = state.update({
    changes: [
      { from: 0, insert: 'new\n' },
      { from: state.doc.line(11).from, to: state.doc.line(11).to, insert: '% removed' },
    ],
  }).state;
  expect(at(edited, 100).section).toEqual({ title: 'Example', line: 92 });
  expect(at(edited, 180).section).toEqual({ title: 'Final', line: 152 });
});

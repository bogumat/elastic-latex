import { expect, it } from 'vitest';
import { literalChanges } from './replace';

it('replaces escaped search characters and keeps replacement dollars literal', () => {
  const doc = Text.of(['a.b A.B']);
  expect(literalChanges(doc, 'a.b', '$1', false)).toEqual([
    { from: 0, to: 3, insert: '$1' },
    { from: 4, to: 7, insert: '$1' },
  ]);
  expect(literalChanges(doc, 'a.b', '', true)).toHaveLength(1);
  expect(literalChanges(doc, '', 'x', false)).toEqual([]);
});
import { EditorState, Text } from '@codemirror/state';

it('preserves CRLF and uses editor offsets after Unicode and multiple newlines', () => {
  const state = EditorState.create({
    doc: '😀\r\n\r\nſample text\r\nSAMPLE',
    extensions: EditorState.lineSeparator.of('\r\n'),
  });
  const changes = literalChanges(state.doc, 'sample', '$1', false);
  expect(state.update({ changes }).state.sliceDoc()).toBe('😀\r\n\r\n$1 text\r\n$1');
});

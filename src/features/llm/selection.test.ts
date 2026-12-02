import { expect, it } from 'vitest';
import { Documents } from '../editor/documents';
import {
  applyReplacement,
  capture,
  fitsModelPassage,
  matchPdfText,
  sourceTarget,
} from './selection';
import { llmSettings } from './preferences';

function fixture() {
  const docs = new Documents('test', {
    readFile: async () => {
      throw Error();
    },
    saveFile: async () => '2',
  });
  docs.holdAutosave(true);
  const file = docs.add('main.tex', {
    text: 'Hello Hello\r\nHello\\ref{figure}',
    version: '1',
    lineEnding: '\r\n',
  });
  return { docs, file };
}

it('bounds review previews by UTF-8 bytes before mounting them', () => {
  const limit = '😀'.repeat(32 * 1024);
  expect(fitsModelPassage(limit)).toBe(true);
  expect(fitsModelPassage(limit + 'a')).toBe(false);
});

it('requires a unique literal PDF match on the mapped line', () => {
  const { file } = fixture();
  expect(matchPdfText(file, 1, 'Hello')).toBeUndefined();
  expect(matchPdfText(file, 2, 'Figure 1')).toBeUndefined();
  expect(matchPdfText(file, 2, 'Hello')?.source).toBe('Hello');
});
it('preserves line endings and refuses stale or reopened documents', () => {
  const { docs, file } = fixture();
  const target = capture(file, 0, 5);
  applyReplacement(docs, target, 'Hi\nthere');
  expect(file.state.sliceDoc()).toBe('Hi\r\nthere Hello\r\nHello\\ref{figure}');
  expect(() => applyReplacement(docs, target, 'stale')).toThrow('changed');
  const reopened = capture(file, 0, 2);
  docs.add(file.path, { text: 'Hi', version: '3', lineEnding: '\n' });
  expect(() => applyReplacement(docs, reopened, 'stale')).toThrow('changed');
});
it('migrates missing or invalid preferences to disabled local editing', () => {
  expect(llmSettings()).toMatchObject({ enabled: false, provider: 'ollama' });
  expect(llmSettings({ provider: 'constructor' as never, enabled: 'true' as never })).toEqual(
    llmSettings(),
  );
});

it('maps the writing cursor precisely and preserves CRLF when inserting a draft', () => {
  const { docs, file } = fixture();
  docs.edit(file, { selection: { anchor: 3 } });
  expect(sourceTarget(file, 'write')).toMatchObject({ from: 3, to: 3, source: '' });
  expect(sourceTarget(file, 'edit')?.source).toBe('Hello Hello');
  docs.edit(file, { selection: { anchor: 8, head: 1 } });
  expect(sourceTarget(file, 'write')?.source).toBe('ello He');
  const target = capture(file, 3, 3);
  applyReplacement(docs, target, '😀\nβ');
  expect(file.state.sliceDoc()).toBe('Hel😀\r\nβlo Hello\r\nHello\\ref{figure}');
  expect(file.state.selection.main.head).toBe(7);
});

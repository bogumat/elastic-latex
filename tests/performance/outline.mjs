import { EditorState } from '@codemirror/state';
import { sourceLocation } from '../../src/features/editor/outline.ts';

const lines = Array.from({ length: 50_000 }, (_, i) =>
  i % 1000 === 0 ? `\\section{Section ${i}}` : 'An ordinary line of LaTeX prose.',
);
const doc = lines.join('\n');
let state = EditorState.create({ doc, selection: { anchor: doc.length } });
sourceLocation(state);

const samples = [];
for (let i = 0; i < 220; i++) {
  state = state.update({ changes: { from: state.doc.length, insert: 'x' } }).state;
  const start = performance.now();
  const location = sourceLocation(state);
  const elapsed = performance.now() - start;
  if (location.section?.line !== 49_001) throw new Error('Incorrect active section');
  if (i >= 20) samples.push(elapsed);
}
samples.sort((a, b) => a - b);
const percentile = (p) => samples[Math.ceil(samples.length * p) - 1].toFixed(3);
console.log(`Post-edit section lookup · ${samples.length} samples · p50 ${percentile(0.5)} ms · p95 ${percentile(0.95)} ms`);

import { expect, it, vi } from 'vitest';
import { ProjectOperations } from './project-operations';

it('holds autosave once an operation starts and rejects overlapping disk work', async () => {
  const holdAutosave = vi.fn();
  const operations = new ProjectOperations({ holdAutosave });
  let finish!: () => void;
  const work = operations.run(
    { kind: 'build' },
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  expect(operations.snapshot().active?.kind).toBe('build');
  expect(holdAutosave).toHaveBeenLastCalledWith(true);
  const overlapping = vi.fn();
  await expect(operations.run({ kind: 'files' }, overlapping)).rejects.toThrow('active operation');
  expect(overlapping).not.toHaveBeenCalled();
  finish();
  await work;
  expect(operations.snapshot().active).toBeNull();
  expect(holdAutosave).toHaveBeenLastCalledWith(false);
});

it('releases a failed operation and allows the next one', async () => {
  const holdAutosave = vi.fn();
  const operations = new ProjectOperations({ holdAutosave });
  await expect(
    operations.run({ kind: 'files' }, async () => {
      throw new Error('disk full');
    }),
  ).rejects.toThrow('disk full');
  expect(operations.snapshot().active).toBeNull();
  expect(holdAutosave).toHaveBeenLastCalledWith(false);
  await expect(operations.run({ kind: 'build' }, async () => 'built')).resolves.toBe('built');
});

it('retains the autosave barrier across failed pull reloads until a successful retry', async () => {
  const holdAutosave = vi.fn();
  const operations = new ProjectOperations({ holdAutosave });
  await expect(
    operations.run({ kind: 'git', action: 'pull' }, async () => {
      operations.requireReload(true);
      throw new Error('cannot reload');
    }),
  ).rejects.toThrow('cannot reload');
  expect(operations.snapshot()).toEqual({ active: null, reloadRequired: true });
  expect(holdAutosave).toHaveBeenLastCalledWith(true);
  await expect(operations.run({ kind: 'build' }, async () => {})).rejects.toThrow('Reload files');
  await expect(
    operations.run({ kind: 'reload' }, async () => {
      throw new Error('still unavailable');
    }),
  ).rejects.toThrow();
  expect(holdAutosave).toHaveBeenLastCalledWith(true);
  await operations.run({ kind: 'reload' }, async () => operations.requireReload(false));
  expect(holdAutosave).toHaveBeenLastCalledWith(false);
  expect(operations.snapshot()).toEqual({ active: null, reloadRequired: false });
});

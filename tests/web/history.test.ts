import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeRunMetadata } from '../../src/core/run-meta.ts';
import { listRuns } from '../../src/web/history.ts';
import { withTempDir } from '../helpers/tmp.ts';

const idOf = (n: number): string => `2026-01-01T00-00-${String(n).padStart(2, '0')}.000Z`;

async function makeRun(root: string, n: number, students = 0): Promise<void> {
  const dir = join(root, idOf(n));
  await mkdir(dir, { recursive: true });
  await writeRunMetadata(dir, {
    schemaVersion: 1,
    assignment: `A${n}`,
    assignmentDir: '/a',
    inputPath: '/i',
    outDir: dir,
    startedAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`,
    locale: 'en',
    version: '1',
  });
  for (let s = 0; s < students; s++) {
    await mkdir(join(dir, `s${s}`), { recursive: true });
    await writeFile(join(dir, `s${s}`, 'results.json'), '{}'); // a list only counts them; it must not parse them
  }
}

describe('listRuns', () => {
  it('returns the newest runs when there are more than the limit', async () => {
    await withTempDir(async (root) => {
      for (let n = 1; n <= 25; n++) await makeRun(root, n);
      const runs = await listRuns(root, 20);
      expect(runs).toHaveLength(20);
      expect(runs[0]?.id).toBe(idOf(25)); // newest first
      expect(runs.at(-1)?.id).toBe(idOf(6)); // the 5 oldest are the ones left out
    });
  });

  it('counts the students of a run without reading their result files', async () => {
    await withTempDir(async (root) => {
      await makeRun(root, 1, 3);
      const [run] = await listRuns(root);
      expect(run).toMatchObject({ assignment: 'A1', studentCount: 3, students: [] });
    });
  });
});

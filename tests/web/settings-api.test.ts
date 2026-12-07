import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultDataDir } from '../../src/core/data-dir.ts';
import { loadSettings, resetSettings, saveSettings, settingsPath } from '../../src/core/settings.ts';
import { buildRunArgs } from '../../src/web/run-manager.ts';
import { startServer, type StartedServer } from '../../src/web/server.ts';
import { GOOD, addStudent, fakeAssignment } from '../helpers/fake-assignment.ts';
import { withTempDir } from '../helpers/tmp.ts';

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

interface RunInfo {
  status: string;
  failUnder?: number;
  belowThreshold?: string[];
  error?: string;
  students: Array<{ studentId: string; points: number; max: number }>;
}

describe('buildRunArgs', () => {
  const base = { assignmentDir: '/a', inputPath: '/i' };

  it('sends nothing for the options left to the stored settings', () => {
    expect(buildRunArgs(base, '/out')).toEqual(['run', '/a', '/i', '--out', '/out', '--events']);
  });

  it('turns the options into flags, with explicit negatives for a stored default', () => {
    const args = buildRunArgs(
      { ...base, only: ['x', 'y'], locale: 'sk', keepWorkdirs: false, failUnder: 12, manualFile: '/m.yaml', limits: { run_timeout_sec: 5, output_limit_bytes: 2048 } },
      '/out',
    );
    expect(args).toEqual([
      'run', '/a', '/i', '--out', '/out', '--events',
      '--only', 'x,y', '--locale', 'sk', '--no-keep-workdirs', '--fail-under', '12', '--manual', '/m.yaml',
      '--limit', 'run_timeout_sec=5', '--limit', 'output_limit_bytes=2048',
    ]);
    expect(buildRunArgs({ ...base, keepWorkdirs: true, failUnder: null }, '/o')).toEqual(
      expect.arrayContaining(['--keep-workdirs', '--fail-under', 'none']),
    );
  });
});

describe('web settings and run options', () => {
  let server: StartedServer;
  let base: string;
  let root: string;
  let web: (path: string, options?: RequestInit) => Promise<Response>;
  const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;
  const post = (path: string, body: unknown, method = 'POST'): Promise<Response> => web(path, { method, body: JSON.stringify(body) });
  const finished = (runId: string): Promise<RunInfo> =>
    waitFor(async () => {
      const run = await json<RunInfo>(await web(`/api/runs/${runId}`));
      return run.status === 'running' ? null : run;
    });

  beforeEach(async () => {
    await resetSettings();
    root = await mkdtemp(join(tmpdir(), 'tui-grade-web-settings-'));
    server = await startServer({ resultsRoot: join(root, 'results'), port: 0 });
    base = server.url.replace(/\/$/, '');
    web = (path, options = {}) =>
      fetch(base + path, {
        ...options,
        headers: {
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options.method !== undefined && options.method !== 'GET' ? { 'X-TUI-Grade': '1', Origin: base } : {}),
          ...(options.headers ?? {}),
        },
      });
  });

  afterEach(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
    await resetSettings();
  });

  describe('/api/settings', () => {
    it('reports the stored settings, the built-in values and the effective ones', async () => {
      const body = await json<Record<string, unknown>>(await web('/api/settings'));
      expect(body).toMatchObject({
        settings: {},
        path: settingsPath(),
        issues: [],
        builtin: { locale: 'en', keepWorkdirs: false, failUnder: null, limits: { run_timeout_sec: 10, screen_scrollback_lines: 50_000 } },
        effective: { locale: 'en', resultsRoot: server.manager.resultsRoot, keepWorkdirs: false, failUnder: null },
        limitMax: { screen_scrollback_lines: 1_000_000 },
      });
    });

    it('saves a patch to the settings file in the data directory and returns the new state', async () => {
      const response = await post('/api/settings', { locale: 'sk', failUnder: 7.5, limits: { run_timeout_sec: 20 } }, 'PUT');
      expect(response.status).toBe(200);
      expect(await json(response)).toMatchObject({
        settings: { locale: 'sk', failUnder: 7.5, limits: { run_timeout_sec: 20 } },
        effective: { locale: 'sk', failUnder: 7.5, limits: { run_timeout_sec: 20, output_limit_bytes: 1_048_576 } },
      });
      expect(JSON.parse(await readFile(join(defaultDataDir(), 'settings.json'), 'utf8'))).toMatchObject({ locale: 'sk' });
      expect((await post('/api/settings', { locale: null, limits: { run_timeout_sec: null } }, 'PUT')).status).toBe(200);
      expect((await loadSettings()).settings).toEqual({ failUnder: 7.5 });
    });

    it('rejects invalid values and unknown keys with 400 and stores nothing', async () => {
      for (const bad of [{ locale: 'de' }, { failUnder: -1 }, { limits: { run_timeout_sec: 0 } }, { limits: { screen_scrollback_lines: 2_000_000 } }, { nope: 1 }, [1]]) {
        const response = await post('/api/settings', bad, 'PUT');
        expect(response.status).toBe(400);
        expect((await json<{ error: { code: string } }>(response)).error.code).toBe('invalid_settings');
      }
      expect(existsSync(settingsPath())).toBe(false);
    });

    it('DELETE resets to the built-in values', async () => {
      await saveSettings({ locale: 'sk' });
      const response = await web('/api/settings', { method: 'DELETE' });
      expect(response.status).toBe(200);
      expect(await json(response)).toMatchObject({ settings: {} });
      expect(existsSync(settingsPath())).toBe(false);
    });

    it('reports a corrupt file as an issue and still answers', async () => {
      await mkdir(defaultDataDir(), { recursive: true });
      await writeFile(settingsPath(), '{ nope');
      const body = await json<{ settings: object; issues: unknown[] }>(await web('/api/settings'));
      expect(body.settings).toEqual({});
      expect(body.issues).toHaveLength(1);
    });

    it('accepts writes only from the dashboard (same security checks as every other write)', async () => {
      for (const method of ['PUT', 'DELETE']) {
        const body = method === 'PUT' ? { body: '{}' } : {};
        const noHeader = await fetch(`${base}/api/settings`, { method, headers: { 'Content-Type': 'application/json', Origin: base }, ...body });
        expect(noHeader.status).toBe(403);
        const wrongOrigin = await fetch(`${base}/api/settings`, {
          method,
          headers: { 'Content-Type': 'application/json', 'X-TUI-Grade': '1', Origin: 'http://evil.example' },
          ...body,
        });
        expect(wrongOrigin.status).toBe(403);
      }
      expect(existsSync(settingsPath())).toBe(false);
    });

    it('/api/state carries the stored settings', async () => {
      await saveSettings({ theme: 'dark' });
      expect(await json(await web('/api/state'))).toMatchObject({ settings: { theme: 'dark' }, settingsIssues: [] });
    });
  });

  describe('results folder', () => {
    it('switches the history and the place of new runs while the server runs, and persists it', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        const other = join(dir, 'other-results');
        const response = await post('/api/settings', { resultsRoot: other }, 'PUT');
        expect(response.status).toBe(200);
        expect(existsSync(other)).toBe(true);
        expect(server.manager.resultsRoot).toBe(other);
        expect((await json<{ resultsRoot: string }>(await web('/api/state'))).resultsRoot).toBe(other);
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input }));
        await finished(runId);
        expect(existsSync(join(other, runId, 'summary.csv'))).toBe(true);
        expect(await json<unknown[]>(await web('/api/runs'))).toHaveLength(1);
        expect((await loadSettings()).settings.resultsRoot).toBe(other);
      });
    });

    it('saving other settings does not move a folder the server was started with (--results-root)', async () => {
      const started = server.manager.resultsRoot;
      // What the Settings page sends: every field, with an empty results folder as null.
      expect((await post('/api/settings', { locale: 'sk', resultsRoot: null, theme: 'dark' }, 'PUT')).status).toBe(200);
      expect(server.manager.resultsRoot).toBe(started);
      // A stored folder that differs from the one in use is not applied by an unrelated save either.
      await withTempDir(async (dir) => {
        await saveSettings({ resultsRoot: join(dir, 'stored') });
        await post('/api/settings', { resultsRoot: join(dir, 'stored'), keepWorkdirs: true }, 'PUT');
        expect(server.manager.resultsRoot).toBe(started);
      });
    });

    it('a reset with no stored folder leaves the folder in use alone', async () => {
      const started = server.manager.resultsRoot;
      await web('/api/settings', { method: 'DELETE' });
      expect(server.manager.resultsRoot).toBe(started);
    });

    it('resetting the folder (null) goes back to the data directory', async () => {
      await withTempDir(async (dir) => {
        await post('/api/settings', { resultsRoot: join(dir, 'x') }, 'PUT');
        await post('/api/settings', { resultsRoot: null }, 'PUT');
        expect(server.manager.resultsRoot).toBe(defaultDataDir());
      });
    });

    it('is refused with 409 while a run is in progress, and nothing is stored', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir, {
          scenarios: '- id: hang\n  title: Hang\n  steps:\n    - run: { timeout: 30 }\n  expect:\n    - exit_code: 0\n',
        });
        await addStudent(env, 'alice', '#!/bin/sh\nsleep 30\n');
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input }));
        await new Promise((resolve) => setTimeout(resolve, 300));
        const response = await post('/api/settings', { resultsRoot: join(dir, 'later') }, 'PUT');
        expect(response.status).toBe(409);
        expect((await json<{ error: { code: string } }>(response)).error.code).toBe('run_in_progress');
        expect((await loadSettings()).settings.resultsRoot).toBeUndefined();
        await post(`/api/runs/${runId}/stop`, {});
        await finished(runId);
      });
    });

    it('rejects a folder that cannot be created', async () => {
      await withTempDir(async (dir) => {
        await writeFile(join(dir, 'file'), 'x');
        const response = await post('/api/settings', { resultsRoot: join(dir, 'file', 'inside') }, 'PUT');
        expect(response.status).toBe(400);
        expect((await loadSettings()).settings.resultsRoot).toBeUndefined();
      });
    });
  });

  describe('POST /api/runs concurrency', () => {
    it('starts only one run when two requests arrive together', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        const body = { assignmentDir: env.assignment, inputPath: env.input };
        const statuses = (await Promise.all([post('/api/runs', body), post('/api/runs', body)])).map((r) => r.status).sort();
        expect(statuses).toEqual([202, 409]);
        await waitFor(async () => (server.manager.active() === null ? true : null)); // the one run that started finishes
        expect(await json<unknown[]>(await web('/api/runs'))).toHaveLength(1);
      });
    });
  });

  describe('POST /api/runs options', () => {
    it('fail-under below the threshold is a finished run with a list of students, not a failure', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD); // 16 of 20
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, failUnder: 18 }));
        expect(await finished(runId)).toMatchObject({ status: 'done', failUnder: 18, belowThreshold: ['alice'] });
        const ok = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, failUnder: 10 }));
        expect(await finished(ok.runId)).toMatchObject({ status: 'done', failUnder: 10, belowThreshold: [] });
      });
    });

    it('the stored fail-under applies when the form says nothing; null switches it off for the run', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        await saveSettings({ failUnder: 18 });
        const stored = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input }));
        expect(await finished(stored.runId)).toMatchObject({ status: 'done', failUnder: 18, belowThreshold: ['alice'] });
        const off = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, failUnder: null }));
        const offRun = await finished(off.runId);
        expect(offRun.status).toBe('done');
        expect(offRun.belowThreshold).toBeUndefined();
      });
    });

    it('limits from the form beat the assignment; stored limits sit below it', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir); // run_timeout_sec: 2
        await addStudent(env, 'alice', '#!/bin/sh\nsleep 1\necho ok\n');
        await saveSettings({ limits: { run_timeout_sec: 0.3 } });
        const plain = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input }));
        expect((await finished(plain.runId)).students[0]?.points).toBe(16);
        const strict = await json<{ runId: string }>(
          await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, limits: { run_timeout_sec: 0.3 } }),
        );
        expect((await finished(strict.runId)).students[0]?.points).toBeLessThan(16);
      });
    }, 30_000); // two real runs; the plain one spends 1 s in each of three scenario runs

    it('rejects invalid options with 400 before anything starts', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        const ok = { assignmentDir: env.assignment, inputPath: env.input };
        for (const bad of [
          { failUnder: -1 },
          { failUnder: 'x' },
          { limits: { bogus: 1 } },
          { limits: { run_timeout_sec: 0 } },
          { limits: 'x' },
          { keepWorkdirs: 'yes' },
          { manualFile: join(dir, 'missing.yaml') },
        ]) {
          const response = await post('/api/runs', { ...ok, ...bad });
          expect(response.status).toBe(400);
        }
        expect(existsSync(env.marker)).toBe(false);
        expect(server.manager.active()).toBeNull();
      });
    });

    it('a manual points file given at the start is used', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        const manual = join(dir, 'manual.yaml');
        await writeFile(manual, 'alice:\n  review: 4\n');
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, manualFile: manual }));
        expect((await finished(runId)).students[0]?.points).toBe(20);
      });
    });

    it('remembers the last assignment and submissions paths', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        await post('/api/inspect', { assignmentDir: env.assignment });
        expect((await loadSettings()).settings).toEqual({ lastAssignmentDir: env.assignment });
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input }));
        await finished(runId);
        expect((await loadSettings()).settings).toEqual({ lastAssignmentDir: env.assignment, lastInputPath: env.input });
      });
    });
  });

  describe('POST /api/runs/:id/rescore', () => {
    it('recomputes the reports in another locale without rebuilding, and rejects bad input', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, locale: 'en' }));
        await finished(runId);
        const marker = await stat(env.marker);
        const report = join(server.manager.resultsRoot, runId, 'alice', 'report.md');
        expect(await readFile(report, 'utf8')).toContain('Mode fast');
        const response = await post(`/api/runs/${runId}/rescore`, { locale: 'sk' });
        expect(response.status).toBe(200);
        expect(await json(response)).toMatchObject({ students: [{ studentId: 'alice', points: 16, max: 20 }] });
        expect(await readFile(report, 'utf8')).toContain('Správa o hodnotení');
        expect((await stat(env.marker)).mtimeMs).toBe(marker.mtimeMs);

        expect((await post(`/api/runs/${runId}/rescore`, { locale: 'de' })).status).toBe(400);
        expect((await post(`/api/runs/${runId}/rescore`, { manualFile: join(dir, 'missing.yaml') })).status).toBe(400);
        expect((await post('/api/runs/nope/rescore', {})).status).toBe(404);

        const manual = join(dir, 'manual.yaml');
        await writeFile(manual, 'alice:\n  review: 4\n');
        expect(await json(await post(`/api/runs/${runId}/rescore`, { manualFile: manual }))).toMatchObject({ students: [{ points: 20 }] });
      });
    });

    it('keeps the locale of the run when none is given', async () => {
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        await addStudent(env, 'alice', GOOD);
        const { runId } = await json<{ runId: string }>(await post('/api/runs', { assignmentDir: env.assignment, inputPath: env.input, locale: 'sk' }));
        await finished(runId);
        await post(`/api/runs/${runId}/rescore`, {});
        expect(await readFile(join(server.manager.resultsRoot, runId, 'alice', 'report.md'), 'utf8')).toContain('Správa o hodnotení');
      });
    });
  });

  describe('describe and schema', () => {
    it('POST /api/describe lists the vocabulary, with or without an assignment', async () => {
      const bare = await json<Array<{ kind: string; name: string }>>(await post('/api/describe', {}));
      expect(bare.some((entry) => entry.kind === 'check' && entry.name === 'exit_code')).toBe(true);
      await withTempDir(async (dir) => {
        const env = await fakeAssignment(dir);
        const withDir = await json<Array<{ kind: string; name: string }>>(await post('/api/describe', { assignmentDir: env.assignment }));
        expect(withDir.some((entry) => entry.kind === 'builder' && entry.name === 'custom')).toBe(true);
        expect((await post('/api/describe', { assignmentDir: join(dir, 'nowhere') })).status).toBe(400);
      });
    });

    it('POST /api/schema returns the JSON Schema of a scenario file', async () => {
      const schema = await json<{ type: string; $defs: Record<string, unknown> }>(await post('/api/schema', {}));
      expect(schema.type).toBe('array');
      expect(Object.keys(schema.$defs)).toEqual(expect.arrayContaining(['assignment', 'scenario', 'step', 'check']));
    });

    // A GET can be fired by any web page; loading an assignment imports its plugins, so it must be a protected write.
    it('has no GET route that loads an assignment, and the POST routes need the dashboard headers', async () => {
      for (const path of ['/api/describe', '/api/schema']) {
        expect((await web(path)).status).toBe(404);
        const noHeader = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}' });
        expect(noHeader.status).toBe(403);
      }
    });
  });

  describe('file browser modes', () => {
    it('lists only directories for dir, and yaml files as well for file', async () => {
      await withTempDir(async (dir) => {
        await mkdir(join(dir, 'sub'));
        await writeFile(join(dir, 'manual.yaml'), 'a: 1\n');
        await writeFile(join(dir, 'notes.txt'), 'x');
        await writeFile(join(dir, 'pack.zip'), 'x');
        const names = async (mode: string): Promise<string[]> =>
          (await json<{ entries: Array<{ name: string }> }>(await web(`/api/fs?mode=${mode}&path=${encodeURIComponent(dir)}`))).entries.map((entry) => entry.name);
        expect(await names('dir')).toEqual(['sub']);
        expect(await names('file')).toEqual(['sub', 'manual.yaml']);
        expect(await names('submissions')).toEqual(['sub', 'pack.zip']);
      });
    });
  });
});

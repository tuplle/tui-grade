import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../../src/cli/main.ts';
import { UsageError } from '../../src/cli/common.ts';
import { parseFailUnder, parseLimitFlags, resolveRunSettings } from '../../src/cli/run-settings.ts';
import { defaultDataDir } from '../../src/core/data-dir.ts';
import { settingsPath, saveSettings } from '../../src/core/settings.ts';
import { GOOD, addStudent, fakeAssignment } from '../helpers/fake-assignment.ts';
import { withTempDir } from '../helpers/tmp.ts';

interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
}

async function cli(argv: string[], cwd?: string): Promise<Outcome> {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    stdout: { write: (s) => (stdout += s) },
    stderr: { write: (s) => (stderr += s) },
    ...(cwd === undefined ? {} : { cwd }),
  });
  return { code, stdout, stderr };
}

/** The Jest setup points TUI_GRADE_DATA_DIR to a temp dir; every test starts without a settings file. */
const clean = async (): Promise<void> => {
  await main(['settings', '--reset'], { stdout: { write: () => true }, stderr: { write: () => true } });
};
beforeEach(clean);
afterAll(clean);

describe('parseLimitFlags', () => {
  it('parses key=value pairs of the overridable limits', () => {
    expect(parseLimitFlags(['run_timeout_sec=20', 'output_limit_bytes=4096'])).toEqual({ run_timeout_sec: 20, output_limit_bytes: 4096 });
    expect(parseLimitFlags(undefined)).toEqual({});
  });

  it('rejects unknown keys, a missing value, non-numbers and out-of-range values with a usage error', () => {
    for (const bad of ['nope=1', 'run_timeout_sec', 'run_timeout_sec=abc', 'run_timeout_sec=0', 'screen_scrollback_lines=1.5', 'screen_scrollback_lines=1000001']) {
      expect(() => parseLimitFlags([bad])).toThrow(UsageError);
    }
  });
});

describe('parseFailUnder', () => {
  it('accepts a non-negative decimal or none', () => {
    expect(parseFailUnder('7.5')).toBe(7.5);
    expect(parseFailUnder('none')).toBe('none');
    expect(parseFailUnder(undefined)).toBeUndefined();
    expect(() => parseFailUnder('-1')).toThrow(UsageError);
    expect(() => parseFailUnder('x')).toThrow(UsageError);
  });
});

describe('resolveRunSettings (command line > assignment.yaml > settings > built-in)', () => {
  const settings = { locale: 'sk', keepWorkdirs: true, failUnder: 10, resultsRoot: '/data/runs', limits: { run_timeout_sec: 20 } } as const;

  it('uses the settings where the command line says nothing', () => {
    expect(resolveRunSettings({}, { ...settings })).toEqual({
      keepWorkdirs: true,
      failUnder: 10,
      resultsRoot: '/data/runs',
      defaults: { locale: 'sk', limits: { run_timeout_sec: 20 } },
    });
  });

  it('lets the command line win', () => {
    const resolved = resolveRunSettings(
      { locale: 'en', keepWorkdirs: false, failUnder: 3, limits: { run_timeout_sec: 5 } },
      { ...settings },
    );
    expect(resolved).toMatchObject({ locale: 'en', keepWorkdirs: false, failUnder: 3, limits: { run_timeout_sec: 5 } });
  });

  it('--fail-under none switches off the stored threshold', () => {
    expect(resolveRunSettings({ failUnder: 'none' }, { ...settings }).failUnder).toBeUndefined();
  });

  it('falls back to the data directory when nothing names a results folder', () => {
    expect(resolveRunSettings({}, {}).resultsRoot).toBe(defaultDataDir());
  });
});

describe('tui-grade settings', () => {
  it('shows the file path and the (empty) settings', async () => {
    const out = await cli(['settings', '--json']);
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual({ path: settingsPath(), settings: {}, issues: [] });
  });

  it('--set and --unset change the stored file; values are typed', async () => {
    const set = await cli(['settings', '--set', 'locale=sk', '--set', 'keepWorkdirs=true', '--set', 'failUnder=7.5', '--set', 'limits.run_timeout_sec=20']);
    expect(set.code).toBe(0);
    expect(JSON.parse(await readFile(settingsPath(), 'utf8'))).toEqual({
      locale: 'sk',
      keepWorkdirs: true,
      failUnder: 7.5,
      limits: { run_timeout_sec: 20 },
    });
    const unset = await cli(['settings', '--unset', 'locale', '--unset', 'limits.run_timeout_sec']);
    expect(unset.code).toBe(0);
    expect(JSON.parse(await readFile(settingsPath(), 'utf8'))).toEqual({ keepWorkdirs: true, failUnder: 7.5 });
    expect((await cli(['settings'])).stdout).toContain('keepWorkdirs');
  });

  it('--reset deletes the file', async () => {
    await saveSettings({ locale: 'sk' });
    expect((await cli(['settings', '--reset'])).code).toBe(0);
    expect(existsSync(settingsPath())).toBe(false);
  });

  it('rejects an unknown key, a bad value and a mix of --reset with changes, and writes nothing', async () => {
    for (const argv of [['settings', '--set', 'nope=1'], ['settings', '--set', 'locale=de'], ['settings', '--set', 'limits.run_timeout_sec=0'], ['settings', '--set', 'novalue'], ['settings', '--reset', '--set', 'locale=sk']]) {
      const out = await cli(argv);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain('error:');
    }
    expect(existsSync(settingsPath())).toBe(false);
  });

  it('reports a corrupt file as a warning but still works', async () => {
    await writeFile(settingsPath(), '{ nope').catch(async () => {
      await saveSettings({});
      await writeFile(settingsPath(), '{ nope');
    });
    const out = await cli(['settings', '--json']);
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout).issues).toHaveLength(1);
  });
});

describe('tui-grade run with stored settings', () => {
  it('stores the run in settings.resultsRoot when --out is not given, and --out wins', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root);
      await addStudent(env, 'alice', GOOD);
      const stored = join(root, 'stored');
      await saveSettings({ resultsRoot: stored });
      expect((await cli(['run', env.assignment, env.input])).code).toBe(0);
      expect(await readdir(stored)).toHaveLength(1);
      const explicit = join(root, 'explicit');
      expect((await cli(['run', env.assignment, env.input, '--out', explicit])).code).toBe(0);
      expect(existsSync(join(explicit, 'summary.csv'))).toBe(true);
      expect(await readdir(stored)).toHaveLength(1);
    });
  });

  it('applies the stored fail-under; --fail-under overrides it and none switches it off', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root);
      await addStudent(env, 'alice', GOOD); // 16 of 20
      await saveSettings({ failUnder: 18 });
      expect((await cli(['run', env.assignment, env.input, '--out', join(root, 'a')])).code).toBe(2);
      expect((await cli(['run', env.assignment, env.input, '--out', join(root, 'b'), '--fail-under', '10'])).code).toBe(0);
      expect((await cli(['run', env.assignment, env.input, '--out', join(root, 'c'), '--fail-under', 'none'])).code).toBe(0);
    });
  });

  it('the stored locale applies where the assignment names none; --locale wins', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root);
      await addStudent(env, 'alice', GOOD);
      await saveSettings({ locale: 'sk' });
      await cli(['run', env.assignment, env.input, '--out', join(root, 'a')]);
      expect(JSON.parse(await readFile(join(root, 'a', 'run.json'), 'utf8')).locale).toBe('sk');
      await cli(['run', env.assignment, env.input, '--out', join(root, 'b'), '--locale', 'en']);
      expect(JSON.parse(await readFile(join(root, 'b', 'run.json'), 'utf8')).locale).toBe('en');
    });
  });

  it('a stored limit sits below assignment.yaml, --limit beats it', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root); // the assignment sets run_timeout_sec: 2
      await addStudent(env, 'alice', '#!/bin/sh\nsleep 1\necho ok\n');
      await saveSettings({ limits: { run_timeout_sec: 0.3 } });
      const plain = await cli(['run', env.assignment, env.input, '--out', join(root, 'a'), '--fail-under', '16']);
      expect(plain.code).toBe(0); // 16 points: the assignment's 2 s applies
      const strict = await cli(['run', env.assignment, env.input, '--out', join(root, 'b'), '--fail-under', '16', '--limit', 'run_timeout_sec=0.3']);
      expect(strict.code).toBe(2);
    });
  });

  it('rejects a bad --limit before anything starts', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root);
      const out = await cli(['run', env.assignment, env.input, '--out', join(root, 'a'), '--limit', 'bogus=1']);
      expect(out.code).toBe(1);
      expect(existsSync(env.marker)).toBe(false);
    });
  });

  it('a corrupt settings file only produces a warning; grading goes on with the built-in values', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root);
      await addStudent(env, 'alice', GOOD);
      await saveSettings({});
      await writeFile(settingsPath(), '{ nope');
      const out = await cli(['run', env.assignment, env.input, '--out', join(root, 'a')]);
      expect(out.code).toBe(0);
      expect(out.stderr).toContain('settings.json');
    });
  });
});

describe('tui-grade rescore with stored settings', () => {
  it('uses the stored locale unless --locale is given', async () => {
    await withTempDir(async (root) => {
      const env = await fakeAssignment(root);
      await addStudent(env, 'alice', GOOD);
      const out = join(root, 'out');
      await cli(['run', env.assignment, env.input, '--out', out, '--locale', 'en']);
      await saveSettings({ locale: 'sk' });
      expect((await cli(['rescore', env.assignment, out])).code).toBe(0);
      expect(await readFile(join(out, 'alice', 'report.md'), 'utf8')).toContain('Správa o hodnotení');
      expect((await cli(['rescore', env.assignment, out, '--locale', 'en'])).code).toBe(0);
      expect(await readFile(join(out, 'alice', 'report.md'), 'utf8')).toContain('Mode fast');
    });
  });
});

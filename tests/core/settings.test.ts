import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defaultDataDir } from '../../src/core/data-dir.ts';
import {
  SettingsError,
  type SettingsPatch,
  assignmentDefaultsOf,
  loadSettings,
  parsePatch,
  resetSettings,
  resultsRootOf,
  saveSettings,
  settingsPath,
} from '../../src/core/settings.ts';
import { withTempDir } from '../helpers/tmp.ts';

const file = (dir: string): string => join(dir, 'settings.json');

describe('settingsPath', () => {
  it('lives in the data directory, next to the runs', () => {
    expect(settingsPath()).toBe(join(defaultDataDir(), 'settings.json'));
  });
});

describe('loadSettings', () => {
  it('treats a missing file as empty settings', async () => {
    await withTempDir(async (dir) => {
      expect(await loadSettings(file(dir))).toMatchObject({ settings: {}, issues: [], path: file(dir) });
    });
  });

  it('reads valid settings', async () => {
    await withTempDir(async (dir) => {
      const data = { locale: 'sk', keepWorkdirs: true, failUnder: 5.5, theme: 'dark', limits: { run_timeout_sec: 20 } };
      await writeFile(file(dir), JSON.stringify(data));
      const loaded = await loadSettings(file(dir));
      expect(loaded.settings).toEqual(data);
      expect(loaded.issues).toEqual([]);
    });
  });

  it('returns empty settings and an issue for a corrupt file, and never rewrites it', async () => {
    await withTempDir(async (dir) => {
      await writeFile(file(dir), '{ nope');
      const loaded = await loadSettings(file(dir));
      expect(loaded.settings).toEqual({});
      expect(loaded.issues).toHaveLength(1);
      expect(loaded.issues[0]).toMatchObject({ severity: 'warning' });
      expect(await readFile(file(dir), 'utf8')).toBe('{ nope');
    });
  });

  it('drops an invalid field with an issue and keeps the valid ones', async () => {
    await withTempDir(async (dir) => {
      await writeFile(
        file(dir),
        JSON.stringify({ locale: 'xx', keepWorkdirs: true, failUnder: -1, limits: { run_timeout_sec: 0, output_limit_bytes: 4096 } }),
      );
      const loaded = await loadSettings(file(dir));
      expect(loaded.settings).toEqual({ keepWorkdirs: true, limits: { output_limit_bytes: 4096 } });
      expect(loaded.issues.map((i) => i.path).sort()).toEqual(['failUnder', 'limits.run_timeout_sec', 'locale'].map((k) => `${file(dir)}#/${k}`).sort());
    });
  });

  it('warns about unknown keys but keeps them when the file is saved again', async () => {
    await withTempDir(async (dir) => {
      await writeFile(file(dir), JSON.stringify({ locale: 'en', fromNewerVersion: { a: 1 } }));
      const loaded = await loadSettings(file(dir));
      expect(loaded.issues).toEqual([expect.objectContaining({ severity: 'warning', message: expect.stringContaining('fromNewerVersion') })]);
      await saveSettings({ keepWorkdirs: true }, file(dir));
      expect(JSON.parse(await readFile(file(dir), 'utf8'))).toEqual({ locale: 'en', keepWorkdirs: true, fromNewerVersion: { a: 1 } });
    });
  });
});

describe('saveSettings', () => {
  it('creates the directory, writes pretty JSON atomically and returns the merged settings', async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, 'nested', 'settings.json');
      const saved = await saveSettings({ locale: 'sk', limits: { run_timeout_sec: 30 } }, path);
      expect(saved.settings).toEqual({ locale: 'sk', limits: { run_timeout_sec: 30 } });
      expect(await readFile(path, 'utf8')).toBe(`${JSON.stringify({ locale: 'sk', limits: { run_timeout_sec: 30 } }, null, 2)}\n`);
      expect(await readdir(join(dir, 'nested'))).toEqual(['settings.json']); // no temp file left
    });
  });

  it('merges into the stored settings; null removes a key; limits merge key by key', async () => {
    await withTempDir(async (dir) => {
      await saveSettings({ locale: 'sk', keepWorkdirs: true, limits: { run_timeout_sec: 30, build_timeout_sec: 60 } }, file(dir));
      const saved = await saveSettings({ locale: null, limits: { run_timeout_sec: null, output_limit_bytes: 2048 } }, file(dir));
      expect(saved.settings).toEqual({ keepWorkdirs: true, limits: { build_timeout_sec: 60, output_limit_bytes: 2048 } });
      expect((await saveSettings({ limits: null }, file(dir))).settings).toEqual({ keepWorkdirs: true });
    });
  });

  it('stores paths as absolute paths and expands ~', async () => {
    await withTempDir(async (dir) => {
      const saved = await saveSettings({ resultsRoot: '~/runs', lastAssignmentDir: dir }, file(dir));
      expect(saved.settings).toEqual({ resultsRoot: join(homedir(), 'runs'), lastAssignmentDir: dir });
    });
  });

  it('keeps every change when saves overlap (the dashboard saves in the background while you edit)', async () => {
    await withTempDir(async (dir) => {
      const patches: SettingsPatch[] = [
        { locale: 'sk' },
        { keepWorkdirs: true },
        { failUnder: 5 },
        { theme: 'dark' },
        { lastAssignmentDir: join(dir, 'a') },
        { lastInputPath: join(dir, 'i') },
        { limits: { run_timeout_sec: 20 } },
        { limits: { output_limit_bytes: 4096 } },
      ];
      await Promise.all(patches.map((patch) => saveSettings(patch, file(dir))));
      expect((await loadSettings(file(dir))).settings).toEqual({
        locale: 'sk',
        keepWorkdirs: true,
        failUnder: 5,
        theme: 'dark',
        lastAssignmentDir: join(dir, 'a'),
        lastInputPath: join(dir, 'i'),
        limits: { run_timeout_sec: 20, output_limit_bytes: 4096 },
      });
    });
  });

  it('rejects invalid values with SettingsError and writes nothing', async () => {
    await withTempDir(async (dir) => {
      await expect(saveSettings({ locale: 'de' } as never, file(dir))).rejects.toBeInstanceOf(SettingsError);
      await expect(saveSettings({ failUnder: -3 }, file(dir))).rejects.toBeInstanceOf(SettingsError);
      await expect(saveSettings({ surprise: 1 } as never, file(dir))).rejects.toBeInstanceOf(SettingsError);
      expect(existsSync(file(dir))).toBe(false);
    });
  });

  it('does not overwrite a corrupt file when the patch is invalid, but replaces it with a valid patch', async () => {
    await withTempDir(async (dir) => {
      await writeFile(file(dir), '{ nope');
      await expect(saveSettings({ locale: 'de' } as never, file(dir))).rejects.toBeInstanceOf(SettingsError);
      expect(await readFile(file(dir), 'utf8')).toBe('{ nope');
      await saveSettings({ locale: 'en' }, file(dir));
      expect(JSON.parse(await readFile(file(dir), 'utf8'))).toEqual({ locale: 'en' });
    });
  });
});

describe('parsePatch', () => {
  it('bounds limits so that a typo cannot switch off the protection against endless output', () => {
    expect(parsePatch({ limits: { screen_scrollback_lines: 1_000_001 } })).toMatchObject({ ok: false });
    expect(parsePatch({ limits: { output_limit_bytes: 0 } })).toMatchObject({ ok: false });
    expect(parsePatch({ limits: { output_limit_bytes: 1.5 } })).toMatchObject({ ok: false });
    expect(parsePatch({ limits: { run_timeout_sec: 0.5 } })).toMatchObject({ ok: true });
  });

  it('only knows the four overridable limits (the unzip limits stay in the assignment)', () => {
    expect(parsePatch({ limits: { unzip_max_bytes: 1 } })).toMatchObject({ ok: false });
  });

  it('accepts null only to remove a value', () => {
    expect(parsePatch({ theme: null, limits: { run_timeout_sec: null } })).toMatchObject({ ok: true });
    expect(parsePatch({ theme: 'blue' })).toMatchObject({ ok: false });
    expect(parsePatch([])).toMatchObject({ ok: false });
    expect(parsePatch('x')).toMatchObject({ ok: false });
  });
});

describe('resetSettings', () => {
  it('removes the file and is harmless when there is none', async () => {
    await withTempDir(async (dir) => {
      await saveSettings({ locale: 'sk' }, file(dir));
      await resetSettings(file(dir));
      expect(existsSync(file(dir))).toBe(false);
      await resetSettings(file(dir));
    });
  });
});

describe('derived values', () => {
  it('assignmentDefaultsOf gives the locale and limits that sit below assignment.yaml', () => {
    expect(assignmentDefaultsOf({ locale: 'sk', limits: { run_timeout_sec: 20 }, keepWorkdirs: true })).toEqual({
      locale: 'sk',
      limits: { run_timeout_sec: 20 },
    });
    expect(assignmentDefaultsOf({})).toEqual({});
  });

  it('resultsRootOf prefers the stored folder over the data directory', () => {
    expect(resultsRootOf({})).toBe(defaultDataDir());
    expect(resultsRootOf({ resultsRoot: '/somewhere/else' })).toBe('/somewhere/else');
  });
});

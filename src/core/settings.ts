// Persistent program settings: one JSON file in the data directory, next to the runs. Only the CLI and the web
// dashboard read it; the library (`createGrader`, `gradeAll`) never does, so programmatic use stays deterministic.
// Precedence everywhere: command-line argument / dashboard form > assignment.yaml (where it says something) >
// these settings > built-in value.
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { Issue } from './contracts.ts';
import { defaultDataDir } from './data-dir.ts';
import { type AssignmentDefaults, LIMIT_KEYS, type LimitKey, type LimitOverrides, limitProblem } from './limits.ts';
import { resolveUserPath } from './paths.ts';
import { writeFileAtomic } from './workspace.ts';

export interface Settings {
  locale?: 'en' | 'sk';
  /** Where runs are stored (the dashboard's history and the default `--out` of the CLI). */
  resultsRoot?: string;
  keepWorkdirs?: boolean;
  failUnder?: number;
  lastAssignmentDir?: string;
  lastInputPath?: string;
  theme?: 'system' | 'light' | 'dark';
  limits?: LimitOverrides;
}

/** `null` removes a value; limits merge key by key (`limits: null` removes all of them). */
export type SettingsPatch = {
  [K in Exclude<keyof Settings, 'limits'>]?: Settings[K] | null;
} & { limits?: { [K in LimitKey]?: number | null } | null };

export interface LoadedSettings {
  settings: Settings;
  /** Keys this version does not know (written by a newer one); they are kept when the file is saved again. */
  extra: Record<string, unknown>;
  issues: Issue[];
  path: string;
}

/** An invalid patch; the message names the offending field. */
export class SettingsError extends Error {
  override name = 'SettingsError';
}

export const SETTINGS_FILE = 'settings.json';

/** Always in the default data directory, whatever `resultsRoot` says, otherwise it could not be found again. */
export const settingsPath = (): string => join(defaultDataDir(), SETTINGS_FILE);

const absolutePath = z.string().min(1).transform((value) => resolveUserPath(value));

const limitSchema = (key: LimitKey): z.ZodType<number> =>
  z.number().superRefine((value, ctx) => {
    const problem = limitProblem(key, value);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
  });

const FIELDS = {
  locale: z.enum(['en', 'sk']),
  resultsRoot: absolutePath,
  keepWorkdirs: z.boolean(),
  failUnder: z.number().finite().nonnegative(),
  lastAssignmentDir: absolutePath,
  lastInputPath: absolutePath,
  theme: z.enum(['system', 'light', 'dark']),
} as const;
type FieldKey = keyof typeof FIELDS;
const isFieldKey = (key: string): key is FieldKey => Object.hasOwn(FIELDS, key);
const isLimitKey = (key: string): key is LimitKey => (LIMIT_KEYS as readonly string[]).includes(key);

const firstMessage = (error: z.ZodError): string => error.issues[0]?.message ?? 'invalid value';
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads the settings file. Never throws: a missing file is empty settings, a corrupt file or an invalid field is
 * reported as an issue (warning) and skipped, so one bad file can never stop a grading run. The file itself is not
 * touched until `saveSettings` writes it.
 */
export async function loadSettings(path: string = settingsPath()): Promise<LoadedSettings> {
  const settings: Record<string, unknown> = {};
  const extra: Record<string, unknown> = {};
  const issues: Issue[] = [];
  const warn = (key: string, message: string): void => void issues.push({ path: `${path}#/${key}`, message, severity: 'warning' });

  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warn('', `cannot read the settings file: ${(error as Error).message}`);
    return { settings, extra, issues, path };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    warn('', `the settings file is not valid JSON and is ignored: ${(error as Error).message}`);
    return { settings, extra, issues, path };
  }
  if (!isPlainObject(raw)) {
    warn('', 'the settings file must hold a JSON object; it is ignored');
    return { settings, extra, issues, path };
  }

  for (const [key, value] of Object.entries(raw)) {
    if (isFieldKey(key)) {
      const parsed = FIELDS[key].safeParse(value);
      if (parsed.success) settings[key] = parsed.data;
      else warn(key, `${firstMessage(parsed.error)}; ignored`);
    } else if (key === 'limits') {
      if (!isPlainObject(value)) {
        warn(key, 'limits must be an object; ignored');
        continue;
      }
      const limits: LimitOverrides = {};
      for (const [name, limit] of Object.entries(value)) {
        if (!isLimitKey(name)) {
          warn(`limits.${name}`, `unknown limit '${name}'; ignored`);
          continue;
        }
        const parsed = limitSchema(name).safeParse(limit);
        if (parsed.success) limits[name] = parsed.data;
        else warn(`limits.${name}`, `${firstMessage(parsed.error)}; ignored`);
      }
      if (Object.keys(limits).length > 0) settings['limits'] = limits;
    } else {
      extra[key] = value;
      warn(key, `unknown setting '${key}' (kept in the file)`);
    }
  }
  return { settings: settings as Settings, extra, issues, path };
}

const nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();

const patchSchema = z.strictObject({
  locale: nullable(FIELDS.locale),
  resultsRoot: nullable(FIELDS.resultsRoot),
  keepWorkdirs: nullable(FIELDS.keepWorkdirs),
  failUnder: nullable(FIELDS.failUnder),
  lastAssignmentDir: nullable(FIELDS.lastAssignmentDir),
  lastInputPath: nullable(FIELDS.lastInputPath),
  theme: nullable(FIELDS.theme),
  limits: z
    .strictObject({
      build_timeout_sec: nullable(limitSchema('build_timeout_sec')),
      run_timeout_sec: nullable(limitSchema('run_timeout_sec')),
      output_limit_bytes: nullable(limitSchema('output_limit_bytes')),
      screen_scrollback_lines: nullable(limitSchema('screen_scrollback_lines')),
    })
    .nullable()
    .optional(),
});

/** Validates a patch (from the dashboard API, the CLI or code); paths are made absolute (`~` expanded). */
export function parsePatch(input: unknown): { ok: true; patch: SettingsPatch } | { ok: false; error: string } {
  if (!isPlainObject(input)) return { ok: false, error: 'settings must be an object' };
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined ? '' : issue.path.join('.');
    const unknown = issue?.code === 'unrecognized_keys' ? `unknown setting: ${(issue as { keys: string[] }).keys.join(', ')}` : undefined;
    return { ok: false, error: unknown ?? (where === '' ? firstMessage(parsed.error) : `${where}: ${firstMessage(parsed.error)}`) };
  }
  // zod leaves `undefined` for omitted keys only when they were given explicitly; drop them for a clean patch.
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) if (value !== undefined) patch[key] = value;
  return { ok: true, patch: patch as SettingsPatch };
}

function merge(base: Settings, patch: SettingsPatch): Settings {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'limits') continue;
    if (value === null) delete out[key];
    else out[key] = value;
  }
  if (patch.limits === null) delete out['limits'];
  else if (patch.limits !== undefined) {
    const limits: Record<string, number> = { ...(base.limits ?? {}) };
    for (const [key, value] of Object.entries(patch.limits)) {
      if (value === null) delete limits[key];
      else if (value !== undefined) limits[key] = value;
    }
    if (Object.keys(limits).length === 0) delete out['limits'];
    else out['limits'] = limits;
  }
  return out as Settings;
}

/** Saves run one after the other: read-merge-write of two overlapping saves would lose one of the changes. */
let saving: Promise<unknown> = Promise.resolve();

/**
 * Merges a patch into the stored settings and writes the file atomically. Throws `SettingsError` for an invalid patch.
 * shortcut: the queue is per process; only the dashboard server and the `settings` command write, never at the same
 * time in practice. Two processes saving together need a lock file.
 */
export function saveSettings(patch: SettingsPatch, path: string = settingsPath()): Promise<LoadedSettings> {
  const parsed = parsePatch(patch);
  if (!parsed.ok) return Promise.reject(new SettingsError(parsed.error));
  const done = saving.then(async (): Promise<LoadedSettings> => {
    const current = await loadSettings(path);
    const settings = merge(current.settings, parsed.patch);
    await mkdir(dirname(path), { recursive: true });
    await writeFileAtomic(path, `${JSON.stringify({ ...current.extra, ...settings }, null, 2)}\n`);
    return { settings, extra: current.extra, issues: [], path };
  });
  saving = done.catch(() => {}); // a failed save must not block the next one
  return done;
}

/** Deletes the settings file (back to the built-in values). */
export async function resetSettings(path: string = settingsPath()): Promise<void> {
  await rm(path, { force: true });
}

/** What sits below `assignment.yaml`: the locale and the limits the assignment does not set itself. */
export function assignmentDefaultsOf(settings: Settings): AssignmentDefaults {
  return {
    ...(settings.locale === undefined ? {} : { locale: settings.locale }),
    ...(settings.limits === undefined || Object.keys(settings.limits).length === 0 ? {} : { limits: { ...settings.limits } }),
  };
}

/** The folder runs are stored in: the stored one, otherwise the data directory. */
export const resultsRootOf = (settings: Settings): string => settings.resultsRoot ?? defaultDataDir();

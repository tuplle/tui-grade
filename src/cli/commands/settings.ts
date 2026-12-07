import { parseArgs } from 'node:util';
import { LIMIT_KEYS } from '../../core/limits.ts';
import { SettingsError, type SettingsPatch, loadSettings, resetSettings, saveSettings, settingsPath } from '../../core/settings.ts';
import { type Command, USAGE, UsageError, formatIssue, positionalArgs } from '../common.ts';

const STRING_KEYS = ['locale', 'resultsRoot', 'lastAssignmentDir', 'lastInputPath', 'theme'] as const;
const KEYS = [...STRING_KEYS, 'keepWorkdirs', 'failUnder', ...LIMIT_KEYS.map((key) => `limits.${key}`)];

const number = (key: string, text: string): number => {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(value)) throw new UsageError(`${key} needs a number, got '${text}'`);
  return value;
};

/** One `key=value` (or just `key`, for `--unset`) as a fragment of a settings patch. */
function fragment(key: string, text: string | null): SettingsPatch {
  if (!KEYS.includes(key)) throw new UsageError(`unknown setting '${key}'; known: ${KEYS.join(', ')}`);
  if (key.startsWith('limits.')) return { limits: { [key.slice('limits.'.length)]: text === null ? null : number(key, text) } };
  if (text === null) return { [key]: null };
  if (key === 'keepWorkdirs') {
    if (text !== 'true' && text !== 'false') throw new UsageError(`keepWorkdirs must be true or false, got '${text}'`);
    return { keepWorkdirs: text === 'true' };
  }
  if (key === 'failUnder') return { failUnder: number(key, text) };
  return { [key]: text };
}

/** Merges fragments; `limits` fragments combine key by key. */
function combine(parts: SettingsPatch[]): SettingsPatch {
  const out: Record<string, unknown> = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (key === 'limits' && typeof value === 'object' && value !== null) out[key] = { ...(out[key] as object | undefined), ...value };
      else out[key] = value;
    }
  }
  return out as SettingsPatch;
}

export const settingsCommand: Command = async (args, io) => {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: 'boolean' },
      set: { type: 'string', multiple: true },
      unset: { type: 'string', multiple: true },
      reset: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    io.stdout.write(USAGE);
    return 0;
  }
  positionalArgs('settings', positionals, 0, 0);
  const sets = values.set ?? [];
  const unsets = values.unset ?? [];
  if (values.reset === true && (sets.length > 0 || unsets.length > 0)) throw new UsageError('--reset cannot be combined with --set or --unset');

  if (values.reset === true) {
    await resetSettings();
  } else if (sets.length > 0 || unsets.length > 0) {
    const parts = [
      ...sets.map((item) => {
        const at = item.indexOf('=');
        if (at < 0) throw new UsageError(`--set needs key=value, got '${item}'`);
        return fragment(item.slice(0, at), item.slice(at + 1));
      }),
      ...unsets.map((key) => fragment(key, null)),
    ];
    try {
      await saveSettings(combine(parts));
    } catch (error) {
      if (error instanceof SettingsError) throw new UsageError(error.message);
      throw error;
    }
  }

  const loaded = await loadSettings();
  if (values.json === true) {
    io.stdout.write(`${JSON.stringify({ path: loaded.path, settings: loaded.settings, issues: loaded.issues }, null, 2)}\n`);
    return 0;
  }
  for (const issue of loaded.issues) io.stderr.write(`${formatIssue(issue)}\n`);
  io.stdout.write(`${settingsPath()}\n`);
  const { limits, ...rest } = loaded.settings;
  const lines = [
    ...Object.entries(rest).map(([key, value]) => `${key} = ${String(value)}`),
    ...Object.entries(limits ?? {}).map(([key, value]) => `limits.${key} = ${String(value)}`),
  ];
  io.stdout.write(lines.length === 0 ? '(no settings stored; built-in values apply)\n' : `${lines.join('\n')}\n`);
  return 0;
};

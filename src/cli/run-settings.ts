// Command-line values merged with the stored settings. Precedence: command line > assignment.yaml (where it says
// something; the library applies that layer through `defaults`) > settings file > built-in value.
import { type AssignmentDefaults, LIMIT_KEYS, type LimitKey, type LimitOverrides, limitProblem } from '../core/limits.ts';
import { type Settings, assignmentDefaultsOf, loadSettings, resultsRootOf } from '../core/settings.ts';
import { type CliIo, UsageError, formatIssue } from './common.ts';

/** Reads the stored settings; problems with the file are warnings on stderr and never stop the command. */
export async function loadCliSettings(io: CliIo): Promise<Settings> {
  const loaded = await loadSettings();
  for (const issue of loaded.issues) io.stderr.write(`${formatIssue(issue)}\n`);
  return loaded.settings;
}

/** `--limit key=value` (repeatable) as the limits that beat the assignment. */
export function parseLimitFlags(flags: string[] | undefined): LimitOverrides {
  const limits: LimitOverrides = {};
  for (const flag of flags ?? []) {
    const at = flag.indexOf('=');
    const key = at < 0 ? flag : flag.slice(0, at);
    const text = at < 0 ? '' : flag.slice(at + 1);
    if (!(LIMIT_KEYS as readonly string[]).includes(key)) {
      throw new UsageError(`--limit needs key=value with key one of: ${LIMIT_KEYS.join(', ')} (got '${flag}')`);
    }
    const value = text.trim() === '' ? Number.NaN : Number(text);
    const problem = limitProblem(key as LimitKey, value);
    if (problem !== null) throw new UsageError(`--limit ${flag}: ${problem}`);
    limits[key as LimitKey] = value;
  }
  return limits;
}

/** `--fail-under N` as a number, `none` to switch off a stored threshold, `undefined` when the flag is absent. */
export function parseFailUnder(text: string | undefined): number | 'none' | undefined {
  if (text === undefined) return undefined;
  if (text === 'none') return 'none';
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new UsageError(`--fail-under needs a non-negative decimal number such as 12 or 7.5 (or 'none'), got '${text}'`);
  }
  return Number(text);
}

export interface RunCliValues {
  locale?: 'en' | 'sk';
  keepWorkdirs?: boolean;
  failUnder?: number | 'none';
  limits?: LimitOverrides;
}

export interface ResolvedRunSettings {
  /** Beats the assignment's locale (only set when given on the command line). */
  locale?: 'en' | 'sk';
  keepWorkdirs?: boolean;
  failUnder?: number;
  /** Beat the assignment's limits (only those given on the command line). */
  limits?: LimitOverrides;
  /** Sit below the assignment: the stored locale and limits. */
  defaults: AssignmentDefaults;
  resultsRoot: string;
}

export function resolveRunSettings(cli: RunCliValues, settings: Settings): ResolvedRunSettings {
  const keepWorkdirs = cli.keepWorkdirs ?? settings.keepWorkdirs;
  const failUnder = cli.failUnder === 'none' ? undefined : (cli.failUnder ?? settings.failUnder);
  return {
    ...(cli.locale === undefined ? {} : { locale: cli.locale }),
    ...(keepWorkdirs === undefined ? {} : { keepWorkdirs }),
    ...(failUnder === undefined ? {} : { failUnder }),
    ...(cli.limits === undefined || Object.keys(cli.limits).length === 0 ? {} : { limits: cli.limits }),
    defaults: assignmentDefaultsOf(settings),
    resultsRoot: resultsRootOf(settings),
  };
}

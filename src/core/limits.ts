// Limits and defaults shared by the assignment schema, the settings file, the CLI and the runtime (no heavy imports).

/**
 * Rows of terminal scrollback a session keeps above the visible screen (the terminal library's own default is about
 * 10 000). Checks must see the whole output of a program; when it is longer than this, the oldest rows are dropped
 * and the newest are kept. Reading a 50 000-row screen takes roughly 0.2 s, which only long outputs pay.
 */
export const DEFAULT_SCROLLBACK_LINES = 50_000;

/** The limits of `assignment.yaml` that can also be set in the settings file, on the command line and in the dashboard. */
export const LIMIT_KEYS = ['build_timeout_sec', 'run_timeout_sec', 'output_limit_bytes', 'screen_scrollback_lines'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/** A subset of the overridable limits. */
export type LimitOverrides = Partial<Record<LimitKey, number>>;

/** Values used when neither the assignment, the settings nor the command line say anything. */
export const BUILTIN_LIMITS: Readonly<Record<LimitKey, number>> = {
  build_timeout_sec: 120,
  run_timeout_sec: 10,
  output_limit_bytes: 1_048_576,
  screen_scrollback_lines: DEFAULT_SCROLLBACK_LINES,
};

/**
 * Upper bounds for limits that come from the settings file, the command line or the dashboard (not from an assignment,
 * whose author is trusted): a typo must not be able to switch off the protection against endless output or hangs.
 */
export const LIMIT_MAX: Readonly<Record<LimitKey, number>> = {
  build_timeout_sec: 86_400,
  run_timeout_sec: 86_400,
  output_limit_bytes: 1_073_741_824,
  screen_scrollback_lines: 1_000_000,
};

/** Limits whose value must be a whole number (the timeouts may be fractions of a second). */
export const INTEGER_LIMITS: ReadonlySet<LimitKey> = new Set<LimitKey>(['output_limit_bytes', 'screen_scrollback_lines']);

/** Defaults that sit *below* `assignment.yaml`: they apply only where the assignment does not say anything. */
export interface AssignmentDefaults {
  locale?: 'en' | 'sk';
  limits?: LimitOverrides;
}

/** `null` when `value` is a valid value of the limit, otherwise the reason. */
export function limitProblem(key: LimitKey, value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return `${key} must be a positive number`;
  if (INTEGER_LIMITS.has(key) && !Number.isInteger(value)) return `${key} must be a whole number`;
  if (value > LIMIT_MAX[key]) return `${key} must be at most ${LIMIT_MAX[key]}`;
  return null;
}

// Acceptance suite of the four small examples in `examples/`: hello, repl, wordcount and plugin. Each one is checked,
// graded against its reference solution (`solution/`) and against small mutated copies of it that must lose exactly
// the expected scenarios. Together they cover what the engine does end to end: build, runs, terminal sessions,
// matrix, fixtures, groups and manual points, hidden checks, ZIP submissions, reports and user plugins.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import type { DescribeEntry, SubmissionResult } from '../../src/index.ts';
import { createGrader } from '../../src/index.ts';
import { hasTool, itIf } from '../helpers/tmp.ts';
import { makeZip } from '../helpers/zip.ts';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const exampleDir = (name: string): string => fileURLToPath(new URL(`../../examples/${name}`, import.meta.url));

const hasGcc = hasTool('gcc');
const runIf = itIf(hasGcc);

/** Files by path relative to the project root, e.g. `{ 'src/main.c': '...' }`. */
type Files = Record<string, string>;

/** Every file below `solution/` of the example. */
async function solutionOf(name: string): Promise<Files> {
  const dir = join(exampleDir(name), 'solution');
  const files: Files = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files[full.slice(dir.length + 1).replaceAll('\\', '/')] = await readFile(full, 'utf8');
  }
  return files;
}

/** A copy of the solution with `from` replaced by `to` in `src/main.c`; fails loudly when the mutation no longer applies. */
function mutate(solution: Files, from: string, to: string): Files {
  const source = solution['src/main.c'] ?? '';
  if (!source.includes(from)) throw new Error(`mutation target not found in the solution: ${from}`);
  return { ...solution, 'src/main.c': source.replace(from, to) };
}

const under = (prefix: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, text]) => [`${prefix}${path}`, text]));

const failedIds = (r: SubmissionResult): string[] => r.scenarios.filter((s) => s.status !== 'passed').map((s) => s.id).sort();
const group = (r: SubmissionResult, id: string) => {
  const found = r.score.groups.find((g) => g.id === id);
  if (found === undefined) throw new Error(`no group ${id}`);
  return found;
};

/**
 * Grades the submissions in one run (a name ending in `.zip` is packed into an archive, any other name is a folder)
 * before the tests of the block start; `result(id)` is the result of the student with that id.
 */
function useBatch(example: string, submissions: (solution: Files) => Record<string, Files>, options: { locale?: 'sk' } = {}) {
  let root = '';
  const byId = new Map<string, SubmissionResult>();
  beforeAll(async () => {
    if (!hasGcc) return;
    root = await mkdtemp(join(tmpdir(), `tui-grade-${example}-`));
    const input = join(root, 'input');
    await mkdir(input);
    for (const [name, files] of Object.entries(submissions(await solutionOf(example)))) {
      if (name.endsWith('.zip')) {
        await writeFile(join(input, name), await makeZip(Object.entries(files).map(([path, content]) => ({ name: path, content }))));
        continue;
      }
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(input, name, path)), { recursive: true });
        await writeFile(join(input, name, path), content);
      }
    }
    const { results } = await createGrader({ assignmentDir: exampleDir(example) }).run({ inputPath: input, outDir: join(root, 'out'), ...options });
    for (const r of results) byId.set(r.student.id, r);
  }, 180_000);
  afterAll(async () => {
    if (root !== '') await rm(root, { recursive: true, force: true });
  });
  return {
    out: (...path: string[]): string => join(root, 'out', ...path),
    result(id: string): SubmissionResult {
      const r = byId.get(id);
      if (r === undefined) throw new Error(`no result for ${id}`);
      return r;
    },
    ids: (): string[] => [...byId.keys()].sort(),
  };
}

describe.each([
  ['hello', 4],
  ['repl', 5],
  ['wordcount', 5],
  ['plugin', 3],
])('example %s', (name, scenarioCount) => {
  it('passes `check` without any issue', async () => {
    const report = await createGrader({ assignmentDir: exampleDir(name) }).inspect();
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.scenarios).toHaveLength(scenarioCount);
  });
});

describe('example hello', () => {
  const batch = useBatch('hello', (solution) => ({
    solution,
    'no-help': mutate(solution, 'strcmp(argv[1], "--help") == 0', '0'),
    'wrong-exit': mutate(solution, 'return 2;', 'return 1;'),
    hangs: mutate(solution, 'puts("usage: hello [NAME]");', 'puts("usage: hello [NAME]");\n        for (;;) {}'),
    'no-compile': mutate(solution, 'printf(', 'printf(;'),
    'no-marker': { 'main.c': solution['src/main.c'] ?? '' }, // the project is not where `project_root_marker` says
  }));

  runIf('the solution compiles cleanly and scores everything', () => {
    const r = batch.result('solution');
    expect(r.build.ok).toBe(true);
    expect(r.build.warnings).toBe(0);
    expect(failedIds(r)).toEqual([]);
    expect(r.score).toMatchObject({ points: 10, max: 10 });
  });

  runIf('a program without --help fails only the help scenario', () => {
    expect(failedIds(batch.result('no-help'))).toEqual(['help']);
    expect(batch.result('no-help').score.points).toBeCloseTo(8.75, 9); // the exit code still passes: half of the scenario's 2.5
  });

  runIf('a wrong exit code fails only the scenario that checks it', () => {
    expect(failedIds(batch.result('wrong-exit'))).toEqual(['too-many-arguments']);
  });

  runIf('a program that hangs fails only its scenario, within the time limit', () => {
    const r = batch.result('hangs');
    expect(failedIds(r)).toEqual(['help']);
    const help = r.scenarios.find((s) => s.id === 'help');
    expect(help?.status).toBe('failed'); // a timeout fails the checks; it is no error of the grader
    expect(help?.durationMs).toBeGreaterThanOrEqual(1900); // run_timeout_sec: 2
    expect(help?.durationMs).toBeLessThan(8000);
    expect(r.durationMs).toBeLessThan(20_000);
  });

  runIf('a program that does not compile scores nothing and shows the compiler output', async () => {
    const r = batch.result('no-compile');
    expect(r.build).toMatchObject({ ok: false, message: 'build_failed' });
    expect(r.build.log).toContain('main.c');
    expect(r.score.points).toBe(0);
    expect(await readFile(batch.out('no-compile', 'report.md'), 'utf8')).toContain('main.c');
  });

  runIf('a project without src/main.c is reported as project_root_not_found', () => {
    const r = batch.result('no-marker');
    expect(r.structure.rootFound).toBe(false);
    expect(r.build).toMatchObject({ ok: false, message: 'project_root_not_found' });
    expect(r.score.points).toBe(0);
  });

  runIf('summary.csv has one row per submission and one column per scenario', async () => {
    const lines = (await readFile(batch.out('summary.csv'), 'utf8')).trim().split('\n');
    expect(lines[0]).toBe('student;points;max;greets-world;greets-name;help;too-many-arguments');
    expect(lines.slice(1).map((line) => line.split(';')[0])).toEqual(batch.ids());
  });
});

describe('example repl', () => {
  const batch = useBatch('repl', (solution) => ({
    solution,
    'wrong-sum': mutate(solution, 'a + b', 'a - b'),
    'no-prompt': mutate(solution, 'printf("> ");', ''),
  }));

  runIf('the solution scores everything, matrix scenarios included', () => {
    const r = batch.result('solution');
    expect(r.build.warnings).toBe(0);
    expect(failedIds(r)).toEqual([]);
    expect(r.scenarios.map((s) => s.id)).toEqual(expect.arrayContaining(['add', 'mul-2', 'mul-3', 'unknown-command', 'quit']));
    expect(r.score).toMatchObject({ points: 10, max: 10 });
  });

  runIf('a wrong sum fails only the add scenario', () => {
    expect(failedIds(batch.result('wrong-sum'))).toEqual(['add']);
  });

  runIf('a program that never shows its prompt ends every session at the time limit', () => {
    const r = batch.result('no-prompt');
    expect(r.scenarios.map((s) => s.status)).toEqual(Array(5).fill('error')); // the expected prompt never came
    expect(r.score.points).toBe(0);
    expect(r.durationMs).toBeLessThan(40_000); // run_timeout_sec: 2 per session
  });

  runIf('the student archive holds the report, the result and the final screens', async () => {
    const zip = await JSZip.loadAsync(await readFile(batch.out('solution', 'solution-results.zip')));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n]?.dir);
    expect(names).toEqual(expect.arrayContaining(['results.json', 'report.md', 'screens/add-session-1.txt']));
    const json = JSON.parse((await zip.file('results.json')?.async('string')) ?? '{}') as { score: { points: number } };
    expect(json.score.points).toBe(10);
    expect(await readFile(batch.out('solution', 'screens', 'add-session-1.txt'), 'utf8')).toContain('add 2 3');
  });
});

describe('example wordcount', () => {
  // Folders and ZIPs are named surname_name_login; the login becomes the student id.
  const batch = useBatch(
    'wordcount',
    (solution) => ({
      Doe_Jane_jdoe: solution,
      Roe_Rick_rroe: mutate(solution, 'printf(', 'printf(;'),
      'Novak_Jan_xnovak.zip': under('proj/', solution), // the project one folder deeper, as students zip it
    }),
    { locale: 'sk' },
  );

  runIf('the solution scores all automatic points and awaits the manual ones', () => {
    const r = batch.result('jdoe');
    expect(r.build.warnings).toBe(0);
    expect(failedIds(r)).toEqual([]);
    expect(r.score).toMatchObject({ automaticPoints: 8, points: 8, max: 10 });
    expect(group(r, 'style')).toMatchObject({ pending: true, manual: true, max: 2, points: 0 });
    expect(group(r, 'build').points).toBeCloseTo(2, 9);
    expect(group(r, 'behaviour').points).toBeCloseTo(6, 9);
  });

  runIf('hidden checks do not reveal their details in results.json', async () => {
    const json = JSON.parse(await readFile(batch.out('jdoe', 'results.json'), 'utf8')) as {
      scenarios: Array<{ checks: Array<{ hidden: boolean; expected?: string; actual?: string; message?: string }> }>;
    };
    const hidden = json.scenarios.flatMap((s) => s.checks).filter((c) => c.hidden);
    expect(hidden.length).toBeGreaterThan(0);
    for (const c of hidden) expect(Object.keys(c).sort()).toEqual(['description', 'hidden', 'name', 'pass', 'weight']);
  });

  runIf('a program that does not compile keeps the points of the static scenario only', async () => {
    const r = batch.result('rroe');
    expect(r.build).toMatchObject({ ok: false, message: 'build_failed' });
    expect(r.build.log).toContain('main.c');
    expect(r.scenarios.find((s) => s.id === 'build-structure')?.status).toBe('passed');
    expect(group(r, 'build').points).toBeCloseTo(1, 9); // one of two scenarios
    expect(group(r, 'behaviour')).toMatchObject({ requiresBuild: true, points: 0 });
    expect(r.score.points).toBe(1);
  });

  runIf('a ZIP with an extra root folder scores like the solution and takes the login as id', () => {
    const r = batch.result('xnovak');
    expect(r.student).toMatchObject({ id: 'xnovak', displayName: 'Novak Jan', parts: { surname: 'Novak', name: 'Jan', login: 'xnovak' } });
    expect(r.source.kind).toBe('zip');
    expect(r.structure.rootFound).toBe(true);
    expect(r.warnings).toEqual([]);
    expect(r.score.points).toBe(batch.result('jdoe').score.points);
  });

  runIf('summary.csv has one row per student and leaves the manual group empty', async () => {
    const lines = (await readFile(batch.out('summary.csv'), 'utf8')).trim().split('\n');
    expect(lines[0]).toBe('student;points;max;build;behaviour;style');
    expect(lines.slice(1).map((line) => line.split(';')[0])).toEqual(['jdoe', 'rroe', 'xnovak']);
    expect(lines.find((line) => line.startsWith('jdoe;'))).toBe('jdoe;8;10;2;6;');
  });

  runIf('report.md is in the language asked for', async () => {
    const report = await readFile(batch.out('jdoe', 'report.md'), 'utf8');
    expect(report.startsWith('# Správa o hodnotení: wordcount')).toBe(true);
    expect(report).toContain('| Skupina | Body |');
    expect(report).toContain('Počítanie slov');
    expect(report).toContain('čaká na ručné hodnotenie');
    expect(report).not.toMatch(/Grading report|Student:/);
  });
});

describe('example plugin', () => {
  const batch = useBatch('plugin', (solution) => ({
    solution,
    'wrong-sum': mutate(solution, 'long total = read_count() + n;', 'long total = n;'),
    'setup-fails': mutate(solution, 'fclose(file);\n        return 0;\n    }\n    fputs("usage', 'fclose(file);\n        return 1;\n    }\n    fputs("usage'),
  }));

  runIf('the solution scores everything, and the plugin step is part of the scenario', () => {
    const r = batch.result('solution');
    expect(failedIds(r)).toEqual([]);
    expect(r.score).toMatchObject({ points: 6, max: 6 });
    expect(r.scenarios.find((s) => s.id === 'adds-up')?.steps.map((step) => step.name)).toEqual(['add_count', 'add_count', 'run']);
  });

  runIf('a wrong total fails only the scenario that adds', () => {
    expect(failedIds(batch.result('wrong-sum'))).toEqual(['adds-up']);
  });

  runIf('a setup step that fails is reported clearly and does not stop the batch', () => {
    const r = batch.result('setup-fails');
    const adds = r.scenarios.find((s) => s.id === 'adds-up');
    expect(adds?.status).toBe('error');
    expect(adds?.error).toContain('counter add 2 exited with code 1');
    expect(r.scenarios.filter((s) => s.id !== 'adds-up').every((s) => s.status === 'passed')).toBe(true); // they need no setup
    expect(batch.ids()).toEqual(['setup-fails', 'solution', 'wrong-sum']);
  });

  it('is described by the CLI together with its step, which a plain `describe` does not know', async () => {
    const withDir = JSON.parse((await run('node', [cli, 'describe', exampleDir('plugin'), '--json'])).stdout) as DescribeEntry[];
    const step = withDir.find((e) => e.kind === 'step' && e.name === 'add_count');
    expect(step?.example).toContain('- add_count:');
    expect(step?.params).toBeDefined();
    expect(withDir.some((e) => e.kind === 'step' && e.name === 'run')).toBe(true);
    const plain = JSON.parse((await run('node', [cli, 'describe', '--json'])).stdout) as DescribeEntry[];
    expect(plain.map((e) => e.name)).not.toContain('add_count');
  });
});

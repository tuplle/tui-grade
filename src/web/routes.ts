import { Router, type Request, type Response } from 'express';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadAssignment } from '../core/assignment.ts';
import { defaultDataDir } from '../core/data-dir.ts';
import { ConfigError } from '../core/errors.ts';
import { localize } from '../core/i18n.ts';
import { BUILTIN_LIMITS, LIMIT_KEYS, LIMIT_MAX, type LimitKey, type LimitOverrides, limitProblem } from '../core/limits.ts';
import { resolveUserPath } from '../core/paths.ts';
import { rescoreRun } from '../core/rescore.ts';
import { readRunMetadata, type RunMetadata } from '../core/run-meta.ts';
import {
  type Settings,
  type SettingsPatch,
  assignmentDefaultsOf,
  loadSettings,
  parsePatch,
  resetSettings,
  saveSettings,
} from '../core/settings.ts';
import { validateAssignment } from '../core/validate.ts';
import { VERSION } from '../core/version.ts';
import { createGrader } from '../grader.ts';
import { browse, type BrowseMode } from './fs.ts';
import { HttpError } from './http-error.ts';
import { listRuns, loadRun, runDir, writeManual } from './history.ts';
import { readArtifact, readHeader, readManual, readStudentResult, rows, type RunHeader } from './results.ts';
import type { RunManager, StartRunOptions } from './run-manager.ts';

export interface ApiDeps {
  manager: RunManager;
  shutdown(): void;
  initial?: { assignmentDir?: string; inputPath?: string };
  /** True when the server was started with `--results-root` (a stored folder applies at the next start without it). */
  resultsRootFromFlag?: boolean;
}

const stringField = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new HttpError(400, 'invalid_request', `${name} is required`);
  return value;
};

function stringArray(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new HttpError(400, 'invalid_request', 'only must be an array of scenario ids');
  }
  return value as string[];
}

function pointsBody(value: unknown): Record<string, Record<string, number>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_manual', 'points must be an object of student id → { group id: number }');
  }
  const out: Record<string, Record<string, number>> = {};
  for (const [student, groups] of Object.entries(value)) {
    if (typeof groups !== 'object' || groups === null || Array.isArray(groups)) {
      throw new HttpError(400, 'invalid_manual', `points['${student}'] must be an object`);
    }
    out[student] = {};
    for (const [group, points] of Object.entries(groups)) {
      if (typeof points !== 'number' || !Number.isFinite(points) || points < 0) {
        throw new HttpError(400, 'invalid_manual', `points['${student}']['${group}'] must be a non-negative number`);
      }
      out[student][group] = points;
    }
  }
  return out;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The dashboard's own bookkeeping (last paths) must never make a request fail. */
async function remember(patch: SettingsPatch): Promise<void> {
  try {
    await saveSettings(patch);
  } catch {
    // an unwritable settings file is reported where settings are shown, not here
  }
}

function limitsBody(value: unknown): LimitOverrides | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isObject(value)) throw new HttpError(400, 'invalid_request', 'limits must be an object');
  const limits: LimitOverrides = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null) continue; // an empty form field
    if (!(LIMIT_KEYS as readonly string[]).includes(key)) throw new HttpError(400, 'invalid_request', `unknown limit '${key}'`);
    const problem = limitProblem(key as LimitKey, item);
    if (problem !== null) throw new HttpError(400, 'invalid_request', problem);
    limits[key as LimitKey] = item as number;
  }
  return Object.keys(limits).length === 0 ? undefined : limits;
}

async function manualFileBody(value: unknown): Promise<string | undefined> {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_request', 'manualFile must be a path');
  const path = resolveUserPath(value);
  const info = await stat(path).catch(() => null);
  if (info === null || !info.isFile()) throw new HttpError(400, 'manual_not_found', `manual points file not found: ${path}`);
  return path;
}

function localeBody(value: unknown): 'en' | 'sk' | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value !== 'en' && value !== 'sk') throw new HttpError(400, 'invalid_locale', 'locale must be en or sk');
  return value;
}

/** Everything the dashboard needs to show and edit the settings. */
async function settingsPayload(deps: ApiDeps) {
  const loaded = await loadSettings();
  const s: Settings = loaded.settings;
  return {
    settings: s,
    path: loaded.path,
    issues: loaded.issues,
    resultsRootFromFlag: deps.resultsRootFromFlag === true,
    builtin: { locale: 'en', keepWorkdirs: false, failUnder: null, theme: 'system', resultsRoot: defaultDataDir(), limits: BUILTIN_LIMITS },
    effective: {
      locale: s.locale ?? 'en',
      keepWorkdirs: s.keepWorkdirs ?? false,
      failUnder: s.failUnder ?? null,
      theme: s.theme ?? 'system',
      resultsRoot: deps.manager.resultsRoot,
      limits: { ...BUILTIN_LIMITS, ...s.limits },
    },
    limitMax: LIMIT_MAX,
  };
}

/** Prepares a change of the results folder (refused during a run, created when missing); returns the folder to switch to. */
async function prepareResultsRoot(deps: ApiDeps, target: string): Promise<string | null> {
  if (resolve(target) === deps.manager.resultsRoot) return null;
  if (deps.manager.active()?.status === 'running') {
    throw new HttpError(409, 'run_in_progress', 'The results folder cannot change while a grading run is in progress');
  }
  try {
    await mkdir(target, { recursive: true });
  } catch (error) {
    throw new HttpError(400, 'invalid_settings', `cannot use ${target} as the results folder: ${(error as Error).message}`);
  }
  return target;
}

/** A finished run of this or an earlier session, with the metadata a rescore needs. */
async function finishedRun(deps: ApiDeps, id: string): Promise<{ outDir: string; header: RunHeader; meta: RunMetadata }> {
  const live = deps.manager.get(id);
  if (live?.status === 'running') throw new HttpError(409, 'run_in_progress', 'The run is still in progress');
  const outDir = live?.outDir ?? (await runDir(deps.manager.resultsRoot, id));
  const header = await readHeader(outDir, id);
  if (header === null) throw new HttpError(404, 'run_not_found', `Run '${id}' not found`);
  if (!header.completed) throw new HttpError(400, 'run_incomplete', 'The run has not finished');
  const meta = await readRunMetadata(outDir);
  if (meta === null) throw new HttpError(400, 'run_metadata_missing', 'This run has no assignment metadata; rescore from the CLI');
  return { outDir, header, meta };
}

/** An unusable assignment is the caller's problem (400), not a server fault. */
async function asBadRequest<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ConfigError) throw new HttpError(400, 'assignment_invalid', error.message);
    throw error;
  }
}

async function graderFor(assignmentDir: unknown) {
  const settings = (await loadSettings()).settings;
  const dir = typeof assignmentDir === 'string' && assignmentDir.trim() !== '' ? resolveUserPath(assignmentDir) : undefined;
  return createGrader({ ...(dir === undefined ? {} : { assignmentDir: dir }), defaults: assignmentDefaultsOf(settings) });
}

async function inspect(assignmentDir: string) {
  const dir = resolve(process.cwd(), assignmentDir);
  const settings = (await loadSettings()).settings;
  const loaded = await loadAssignment(dir, { defaults: assignmentDefaultsOf(settings) });
  if (loaded.configOk) await remember({ lastAssignmentDir: dir });
  const issues = !loaded.configOk ? loaded.issues : [...loaded.issues, ...validateAssignment(loaded)];
  const ok = !issues.some((issue) => issue.severity === 'error');
  return {
    ok,
    issues,
    locale: loaded.config.locale,
    assignment: loaded.configOk
      ? {
          name: loaded.config.name,
          maxPoints: loaded.config.max_points,
          locale: loaded.config.locale,
          groups: loaded.config.groups ?? [],
          limits: loaded.config.limits,
          scoring: loaded.config.scoring,
        }
      : null,
    scenarios: loaded.scenarios.map((scenario) => ({
      id: scenario.id,
      title: localize(scenario.title, loaded.config.locale),
      ...(scenario.group === undefined ? {} : { group: scenario.group }),
      file: scenario.file,
    })),
  };
}

function sse(req: Request, res: Response, deps: ApiDeps, id: string): void {
  const run = deps.manager.get(id);
  if (run === null) throw new HttpError(404, 'run_not_found', `Run '${id}' not found`);
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write('retry: 1000\n\n');

  let closed = false;
  const write = (item: { seq: number; event: unknown }): void => {
    if (closed) return;
    res.write(`id: ${item.seq}\nevent: ${(item.event as { type: string }).type}\ndata: ${JSON.stringify(item.event)}\n\n`);
  };
  for (const item of deps.manager.events(id, 0) ?? []) write(item);
  if (run.status !== 'running') {
    res.end();
    return;
  }

  const unsubscribe = deps.manager.subscribe(id, (item) => {
    write(item);
    if ((item.event as { type: string }).type === 'run-end') {
      closed = true;
      unsubscribe?.();
      clearInterval(ping);
      res.end();
    }
  });
  if (unsubscribe === null) {
    res.end();
    return;
  }
  const ping = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, 15_000);
  ping.unref();
  req.on('close', () => {
    closed = true;
    unsubscribe();
    clearInterval(ping);
  });
}

export function createApiRouter(deps: ApiDeps): Router {
  const router = Router();

  router.get('/state', async (_req, res) => {
    const runs = await listRuns(deps.manager.resultsRoot, 20);
    const settings = await loadSettings();
    res.json({
      version: VERSION,
      resultsRoot: deps.manager.resultsRoot,
      active: deps.manager.active(),
      runs,
      settings: settings.settings,
      settingsIssues: settings.issues,
      ...(deps.initial === undefined ? {} : { initial: deps.initial }),
    });
  });

  router.get('/settings', async (_req, res) => {
    res.json(await settingsPayload(deps));
  });

  router.put('/settings', async (req, res) => {
    const parsed = parsePatch(req.body);
    if (!parsed.ok) throw new HttpError(400, 'invalid_settings', parsed.error);
    const patch = parsed.patch;
    // The folder in use changes only when the stored folder does: the Settings page sends every field on each save,
    // and an unrelated save must not move a folder the server was started with (--results-root).
    const stored = (await loadSettings()).settings.resultsRoot ?? null;
    const changes = 'resultsRoot' in patch && (patch.resultsRoot ?? null) !== stored;
    // Validate and prepare the folder first, so a refusal leaves the stored settings unchanged.
    const root = changes ? await prepareResultsRoot(deps, patch.resultsRoot ?? defaultDataDir()) : null;
    await saveSettings(patch);
    if (root !== null) deps.manager.setResultsRoot(root);
    res.json(await settingsPayload(deps));
  });

  router.delete('/settings', async (_req, res) => {
    const hadFolder = (await loadSettings()).settings.resultsRoot !== undefined;
    const root = hadFolder ? await prepareResultsRoot(deps, defaultDataDir()) : null;
    await resetSettings();
    if (root !== null) deps.manager.setResultsRoot(root);
    res.json(await settingsPayload(deps));
  });

  // POST, not GET: loading an assignment imports its plugins, and only writes get the same-origin checks.
  router.post('/describe', async (req, res) => {
    res.json(await asBadRequest(async () => (await graderFor(req.body?.assignmentDir)).describe()));
  });

  router.post('/schema', async (req, res) => {
    res.json(await asBadRequest(async () => (await graderFor(req.body?.assignmentDir)).schema()));
  });

  router.post('/inspect', async (req, res) => {
    const body = req.body as { assignmentDir?: unknown };
    const assignmentDir = stringField(body.assignmentDir, 'assignmentDir');
    res.json(await inspect(assignmentDir));
  });

  router.get('/fs', async (req, res) => {
    const path = typeof req.query.path === 'string' ? req.query.path : undefined;
    const mode: BrowseMode = req.query.mode === 'submissions' || req.query.mode === 'dir' || req.query.mode === 'file' ? req.query.mode : 'assignment';
    res.json(await browse(path, mode));
  });

  router.post('/runs', async (req, res) => {
    const body = (isObject(req.body) ? req.body : {}) as {
      assignmentDir?: unknown;
      inputPath?: unknown;
      only?: unknown;
      locale?: unknown;
      keepWorkdirs?: unknown;
      failUnder?: unknown;
      limits?: unknown;
      manualFile?: unknown;
    };
    const assignmentDir = stringField(body.assignmentDir, 'assignmentDir');
    const inputPath = stringField(body.inputPath, 'inputPath');
    const locale = localeBody(body.locale);
    const only = stringArray(body.only);
    const limits = limitsBody(body.limits);
    const manualFile = await manualFileBody(body.manualFile);
    if (body.keepWorkdirs !== undefined && body.keepWorkdirs !== null && typeof body.keepWorkdirs !== 'boolean') {
      throw new HttpError(400, 'invalid_request', 'keepWorkdirs must be true, false or left out');
    }
    if (body.failUnder !== undefined && body.failUnder !== null && body.failUnder !== '' &&
      (typeof body.failUnder !== 'number' || !Number.isFinite(body.failUnder) || body.failUnder < 0)) {
      throw new HttpError(400, 'invalid_request', 'failUnder must be a non-negative number, null (off) or left out');
    }
    const options: StartRunOptions = {
      assignmentDir,
      inputPath,
      ...(only === undefined ? {} : { only }),
      ...(locale === undefined ? {} : { locale }),
      ...(typeof body.keepWorkdirs === 'boolean' ? { keepWorkdirs: body.keepWorkdirs } : {}),
      ...(body.failUnder === null ? { failUnder: null } : typeof body.failUnder === 'number' ? { failUnder: body.failUnder } : {}),
      ...(manualFile === undefined ? {} : { manualFile }),
      ...(limits === undefined ? {} : { limits }),
    };
    const run = await deps.manager.start(options);
    await remember({ lastAssignmentDir: resolveUserPath(assignmentDir), lastInputPath: resolveUserPath(inputPath) });
    res.status(202).json({ runId: run.id, run });
  });

  router.get('/runs', async (_req, res) => {
    res.json(await listRuns(deps.manager.resultsRoot));
  });

  router.get('/runs/:id', async (req, res) => {
    const id = req.params.id as string;
    const live = deps.manager.get(id);
    res.json(live ?? (await loadRun(deps.manager.resultsRoot, id)));
  });

  router.get('/runs/:id/events', (req, res) => {
    sse(req, res, deps, req.params.id as string);
  });

  router.post('/runs/:id/stop', (req, res) => {
    res.json(deps.manager.stop(req.params.id as string));
  });

  router.get('/runs/:id/students/:studentId', async (req, res) => {
    const id = req.params.id as string;
    const studentId = req.params.studentId as string;
    const live = deps.manager.get(id);
    const outDir = live?.outDir ?? (await runDir(deps.manager.resultsRoot, id));
    const result = await readStudentResult(outDir, studentId);
    if (result === null) throw new HttpError(404, 'result_not_found', 'Student result not found');
    res.json(result);
  });

  router.get('/runs/:id/students/:studentId/artifact', async (req, res) => {
    const id = req.params.id as string;
    const studentId = req.params.studentId as string;
    const path = req.query.path;
    if (typeof path !== 'string') throw new HttpError(400, 'invalid_request', 'path is required');
    const live = deps.manager.get(id);
    const outDir = live?.outDir ?? (await runDir(deps.manager.resultsRoot, id));
    res.type('text/plain').send(await readArtifact(outDir, studentId, path));
  });

  router.get('/runs/:id/students/:studentId/zip', async (req, res) => {
    const id = req.params.id as string;
    const studentId = req.params.studentId as string;
    const live = deps.manager.get(id);
    const outDir = live?.outDir ?? (await runDir(deps.manager.resultsRoot, id));
    const file = join(outDir, studentId, `${studentId}-results.zip`);
    const data = await readFile(file).catch(() => null);
    if (data === null) throw new HttpError(404, 'zip_not_found', 'Student ZIP not found');
    res.type('application/zip').attachment(`${studentId}-results.zip`).send(data);
  });

  router.get('/runs/:id/summary.csv', async (req, res) => {
    const id = req.params.id as string;
    const live = deps.manager.get(id);
    const outDir = live?.outDir ?? (await runDir(deps.manager.resultsRoot, id));
    const data = await readFile(join(outDir, 'summary.csv')).catch(() => null);
    if (data === null) throw new HttpError(404, 'summary_not_found', 'Summary not found');
    res.type('text/csv').send(data);
  });

  router.get('/runs/:id/manual', async (req, res) => {
    const { outDir, header, meta } = await finishedRun(deps, req.params.id as string);
    const loaded = await loadAssignment(meta.assignmentDir);
    res.json({
      groups: (loaded.config.groups ?? [])
        .filter((group) => group.manual === true)
        .map((group) => ({ id: group.id, title: localize(group.title, header.locale), points: group.points })),
      values: await readManual(outDir),
      locale: header.locale,
    });
  });

  router.put('/runs/:id/manual', async (req, res) => {
    const { outDir, header, meta } = await finishedRun(deps, req.params.id as string);
    const points = pointsBody((req.body as { points?: unknown }).points);
    await writeManual(outDir, points);
    const defaults = assignmentDefaultsOf((await loadSettings()).settings);
    const rescored = await asBadRequest(() =>
      rescoreRun({ assignmentDir: meta.assignmentDir, outDir, manualFile: join(outDir, 'manual.yaml'), locale: header.locale, defaults }),
    );
    res.json({ students: rows(rescored.results), issues: rescored.issues });
  });

  // Same as `tui-grade rescore`: recomputes points and reports from the stored results; nothing is built or run.
  router.post('/runs/:id/rescore', async (req, res) => {
    const body = (isObject(req.body) ? req.body : {}) as { locale?: unknown; manualFile?: unknown };
    const locale = localeBody(body.locale);
    const manualFile = await manualFileBody(body.manualFile);
    const { outDir, header, meta } = await finishedRun(deps, req.params.id as string);
    const defaults = assignmentDefaultsOf((await loadSettings()).settings);
    const rescored = await asBadRequest(() =>
      rescoreRun({
        assignmentDir: meta.assignmentDir,
        outDir,
        locale: locale ?? header.locale, // the run's own locale unless another one is asked for
        defaults,
        ...(manualFile === undefined ? {} : { manualFile }),
      }),
    );
    res.json({ students: rows(rescored.results), issues: rescored.issues });
  });

  router.post('/shutdown', (_req, res) => {
    res.json({ ok: true });
    setTimeout(deps.shutdown, 20).unref();
  });

  return router;
}

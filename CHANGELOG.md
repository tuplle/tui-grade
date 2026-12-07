# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project uses semantic versioning.

## [Unreleased]

## [1.1.0] - 2026-12-08

### Added

- JSON Schemas of `assignment.yaml` and of scenario files at fixed URLs on GitHub Pages
  (`https://tuplle.github.io/tui-grade/schema/assignment.json` and `.../scenario.json`), generated when the docs are
  deployed, with a documentation page on using them in an editor. `Grader.schemas()` returns the same two schemas, and
  in them `build` lists the options of each builder.
- `limits.screen_scrollback_lines` (default `50000`) and `runProcess` option `onOverflow: 'kill' | 'keep-tail'`.
- Persistent settings: `settings.json` in the data directory (next to the runs) holds the report locale, results folder,
  `keepWorkdirs`, `failUnder`, theme, remembered paths and the limits `build_timeout_sec`, `run_timeout_sec`,
  `output_limit_bytes`, `screen_scrollback_lines`. Precedence: command-line option or dashboard form >
  `assignment.yaml` (where it says something) > stored setting > built-in value. A corrupt file only produces a warning.
- CLI: `tui-grade settings [--json] [--set key=value] [--unset key] [--reset]`, `run --limit key=value`,
  `--no-keep-workdirs`, `--fail-under none`; `run`, `rescore` and `serve` use the stored settings.
- Dashboard: Settings page, Reference page (`describe` and the JSON Schema), a rescore action, and the run form now has
  every option of `tui-grade run` (fail-under, manual points file, keep work directories, limits). A fail-under miss is
  a finished run with the list of students below the threshold, not a failure. API: `/api/settings`,
  `/api/runs/:id/rescore`, `/api/describe`, `/api/schema`, `/api/fs` modes `dir` and `file`.
- Library: `RunOptions.limits` (beats the assignment) and `RunOptions.defaults` / `createGrader({ defaults })` (below the
  assignment); the library never reads the settings file itself.

### Changed

- The documentation site is for teachers and plugin authors. The architecture, development and publishing pages moved
  to `maintainers/` and are no longer published; `CONTRIBUTING.md` is the contributing guide.
- The examples are four small synthetic assignments (`hello`, `repl`, `wordcount`, `plugin`) of about 25 lines of C each,
  instead of the three copies of real student tasks (`mission`, `sentinel`, `vindex`). Each has a short README and a
  `solution/`; `tests/e2e/examples.test.ts` grades them against their solutions and mutated copies. The quick start and
  the docs use `examples/hello`.
- Rescoring from the dashboard keeps the locale of the run instead of falling back to the assignment's locale.
- `run` unpacks one submission at a time (right before grading it) instead of the whole class up front.
- A `.zip` file larger than `unzip_max_bytes` is refused before it is read into memory.
- `/api/describe` and `/api/schema` are POST routes (they load an assignment's plugins, so they get the same-origin checks).
- Run lists (History, recent runs) only count the students (`studentCount`) instead of reading every result file.

### Fixed

- Checks now see the end of a long program output instead of its beginning. A `run` that prints more than
  `limits.output_limit_bytes` is no longer killed with only the first bytes kept: it runs on and the last
  `output_limit_bytes` are kept (the record is marked `truncated`). A `session` keeps up to 50 000 rows of scrollback
  instead of the terminal library's ~10 000, and drops the oldest rows first.
- A page on another site could make the dashboard load plugin code from a folder through `GET /api/describe` or `/api/schema`.
- Saving the Settings page moved the results folder of a server started with `--results-root`; the folder in use now
  changes only when the stored folder changes.
- History and the recent-runs list showed the oldest runs once there were more than the limit; they show the newest.
- Reading a terminal screen with tens of thousands of blank lines took seconds (quadratic regular expressions).
- Two starts at the same moment launched two grading runs, and the first could no longer be stopped.
- Two overlapping settings saves could lose one of the changes.
- Hook and cleanup warnings (with paths of the grader's machine) are no longer part of the student-facing result and report.

## [1.0.1] - 2026-11-22

### Fixed

- CLI path arguments and options (`--out`, `--manual`, `--results-root`, `--assignment`, `--submissions`) and
  `TUI_GRADE_DATA_DIR` expand a leading `~`, so `--out=~/runs` no longer creates a literal `~/runs` directory in the
  current working directory.

## [1.0.0] - 2026-11-21

### Added

- Plugin-based grading engine with steps, checks, builders, scorers and reporters.
- CLI: `run`, `check`, `describe`, `schema` and `rescore`.
- Plain runs, stdin/stdout/stderr capture, exit-code checks and pseudo-terminal sessions.
- YAML assignments, matrix expansion, localized scenarios, hidden checks, weights and manual groups.
- `gcc`, `cmake` and `custom` builders.
- `json`, `markdown`, `zip` and `csv` reporters with atomic output files.
- Programmatic `createGrader` API.
- Localhost teacher dashboard (`tui-grade` with no command, or `tui-grade serve`):
  assignment/submissions picker, validation, run control, live progress, results, student detail, manual points,
  history and light/dark themes.
- Structured `run --events` NDJSON progress for the dashboard.
- `run.json` metadata, teacher-only `results.full.json`, and student ZIP exclusion of teacher-only files.
- Documentation site built with Docsify v5.
- npm tarball and standalone Linux release bundle with a `pnpm publish` release workflow.
- Example assignments: `mission`, `sentinel` and `vindex`.

### Security

- Student programs run with timeouts, output caps, a minimal environment and process-group cleanup.
- The dashboard binds only to `127.0.0.1` and has no authentication; do not expose it.

[1.1.0]: https://github.com/tuplle/tui-grade/releases/tag/v1.1.0
[1.0.1]: https://github.com/tuplle/tui-grade/releases/tag/v1.0.1
[1.0.0]: https://github.com/tuplle/tui-grade/releases/tag/v1.0.0

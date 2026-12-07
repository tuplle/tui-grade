# CLI reference

```text
tui-grade                                  # start the localhost web dashboard
tui-grade serve [--port N] [--results-root dir]
                [--assignment dir] [--submissions path] [--no-open]
tui-grade run <assignment-dir> <path> [--out dir] [--only id,id] [--locale sk|en]
              [--manual file] [--keep-workdirs | --no-keep-workdirs] [--fail-under N|none]
              [--limit key=value ...] [--events]
tui-grade rescore <assignment-dir> <out-dir> [--manual file] [--locale sk|en]
tui-grade check <assignment-dir> [--json] [--list]
tui-grade describe [assignment-dir] [--json]
tui-grade schema [assignment-dir]
tui-grade settings [--json] [--set key=value ...] [--unset key ...] [--reset]
tui-grade --version
```

Path arguments and options expand a leading `~`, including the `--flag=~/dir` form and `TUI_GRADE_DATA_DIR`;
`TUI_GRADE_DATA_DIR` overrides the default data directory.

## Commands

| Command | What it does |
| --- | --- |
| *(none)* | Starts the localhost dashboard and opens the browser. |
| `serve` | Starts the localhost dashboard explicitly. |
| `run` | Grades every submission found at `<path>`: a folder of submissions, one project folder, or a `.zip`. |
| `rescore` | Recomputes points and regenerates reports from an existing run. No build and no student program is started. |
| `check` | Validates the assignment. Starts no build and no student program. |
| `describe` | Lists steps, checks, builders, reporters and scorers with parameters and examples. |
| `schema` | Prints a JSON Schema of a scenario file and `assignment.yaml`. |
| `settings` | Shows or changes the stored settings (see [Stored settings](#stored-settings)). |

## Stored settings

`settings.json` in the data directory holds defaults for `run`, `rescore`, `serve` and the dashboard. The dashboard's
**Settings** page edits the same file.

```bash
tui-grade settings [--json] [--set key=value ...] [--unset key ...] [--reset]
```

| Key | Type | Meaning |
| --- | --- | --- |
| `locale` | `en` \| `sk` | Report language where `assignment.yaml` names none. |
| `resultsRoot` | path | Where runs are stored: default `--out` of `run`, `--results-root` of `serve`, the dashboard history. |
| `keepWorkdirs` | `true` \| `false` | Default of `--keep-workdirs`. |
| `failUnder` | number ≥ 0 | Default of `--fail-under`. |
| `limits.build_timeout_sec`, `limits.run_timeout_sec` | number > 0, ≤ 86 400 | Limits where `assignment.yaml` sets none. |
| `limits.output_limit_bytes` | whole number, ≤ 1 073 741 824 | idem |
| `limits.screen_scrollback_lines` | whole number, ≤ 1 000 000 | idem |
| `lastAssignmentDir`, `lastInputPath` | path | Remembered by the dashboard (the CLI never writes them). |
| `theme` | `system` \| `light` \| `dark` | Dashboard theme. |

Precedence: **command-line option or dashboard form > `assignment.yaml` (where it says something) > stored setting >
built-in value**. Paths are stored absolute (`~` is expanded). The file is written atomically. A corrupt file or an
invalid value is a warning on stderr and is ignored; keys from a newer version are kept when the file is saved. The
`unzip_*` limits are deliberately not settable here: they stay in the assignment. The library API (`createGrader`) never
reads the file; pass `defaults` and `limits` explicitly.

## `run`

```bash
tui-grade run <assignment-dir> <path> --out <dir>
```

`<path>` can be:

- a directory whose children are submissions (one folder or `.zip` per student),
- a single project folder,
- a single `.zip`.

A submission is located by `project_root_marker` inside the unpacked folder.

| Option | Meaning |
| --- | --- |
| `--out dir` | Output directory. Default: `<platform data dir>/tui-grade/<ISO timestamp>` (Linux `~/.local/share/tui-grade`, macOS `~/Library/Application Support/tui-grade`, Windows `%LOCALAPPDATA%\tui-grade`). |
| `--only id,id` | Run only the listed scenario ids after matrix expansion. Points are split among the selected scenarios only. |
| `--locale sk\|en` | Report language, overriding `assignment.yaml`. |
| `--manual file` | YAML/JSON file `{ studentId: { groupId: points } }` for manual groups. |
| `--keep-workdirs` | Keep temporary build/work directories for debugging. `--no-keep-workdirs` overrides a stored `keepWorkdirs`. |
| `--fail-under N` | Exit with code 2 when any student has fewer than `N` points. `N` is a non-negative decimal number; `none` switches off a stored threshold. |
| `--limit key=value` | Override a limit for this run, beating `assignment.yaml`. Repeatable. Keys: `build_timeout_sec`, `run_timeout_sec`, `output_limit_bytes`, `screen_scrollback_lines`. |
| `--events` | Write versioned progress events as NDJSON on stdout and suppress the human points table. |

The command prints a points table and writes the output tree described in [Outputs](outputs.md).

A student’s failure (does not compile, crashes, hangs) is not an error of the run. Only an invalid assignment, a tool
error or a failing `onRunStart` hook stops it.

## `rescore`

```bash
tui-grade rescore <assignment-dir> <out-dir> [--manual file] [--locale sk|en]
```

Recomputes scores from the stored results, then rewrites:

- `results.json` and `results.full.json`,
- `report.md`,
- `summary.csv`,
- each student’s ZIP.

It does not run hooks, builds, steps, checks or custom reporters. If `--manual` is omitted, it uses `<out-dir>/manual.yaml`
when present.

This is the CLI counterpart of the dashboard’s **Save and re-score**.

## `check`

```bash
tui-grade check <assignment-dir> [--json] [--list]
```

Validates the assignment statically and can list expanded scenario ids:

```bash
tui-grade check examples/hello --list
```

`--json` prints:

```json
{
  "ok": true,
  "issues": [],
  "scenarios": []
}
```

## `describe` and `schema`

`describe` is generated from the registered definitions, so it is always current:

```bash
tui-grade describe
tui-grade describe examples/hello
tui-grade describe examples/hello --json
```

`schema` prints a JSON Schema for editors and AI agents, including the plugins of the assignment you name:

```bash
tui-grade schema examples/hello
```

The schemas of the built-in vocabulary are also published at fixed URLs; see [JSON Schema](json-schema.md).

## `serve`

```bash
tui-grade serve [--port N] [--results-root dir]
                [--assignment dir] [--submissions path] [--no-open]
```

| Option | Meaning |
| --- | --- |
| `--port N` | Listen port. Default `3333`. Use `0` for an OS-assigned port. |
| `--results-root dir` | Where runs are stored. Default: the stored `resultsRoot`, otherwise `<platform data dir>/tui-grade` (Linux `~/.local/share/tui-grade`, macOS `~/Library/Application Support/tui-grade`, Windows `%LOCALAPPDATA%\tui-grade`). `TUI_GRADE_DATA_DIR` overrides the default; a leading `~` is expanded. |
| `--assignment dir` | Prefill the assignment path in the dashboard (wins over the remembered one). |
| `--submissions path` | Prefill the submissions path (wins over the remembered one). |
| `--no-open` | Print the URL without opening a browser. |

The server binds only to `127.0.0.1`. There is no authentication. See [Web UI](web-ui.md).

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success. |
| `1` | Invalid assignment, tool error or bad command line. |
| `2` | `--fail-under` was not met. |
| `130` | Stopped by `SIGINT` (Ctrl-C). |
| `143` | Stopped by `SIGTERM`. |

The dashboard’s **Quit** action and its signal handlers stop the active child grading process and clean up temporary
directories before exiting.

## Machine-readable events

`run --events` emits one JSON object per line on stdout, with `schemaVersion: 1`. Event types include:

- `run-start`
- `submissions`
- `submission-start`
- `build`
- `scenario-start`
- `scenario-end`
- `submission-score`
- `submission-end`
- `run-end`

Human progress stays on stderr. The web dashboard uses this stream for live progress. Event listener failures are
ignored: progress reporting never changes grading.

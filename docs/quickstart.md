# Quick start

This walkthrough uses `examples/hello`, the smallest example: a C program that greets, with 4 scenarios and a
reference solution. The other examples are described in [Examples](examples.md).

## 1. Build or install

From a source checkout:

```bash
pnpm install
pnpm build
alias tui-grade='node dist/cli/main.js'
```

From a published npm release, use `npx tui-grade` or `pnpm exec tui-grade` instead of the alias.

The examples need `gcc`.

## 2. Validate the assignment

```bash
tui-grade check examples/hello
```

Expected output:

```text
valid: 4 scenarios
```

`check` validates YAML, schemas, unknown step/check names, `from` references, fixtures and group ids. It starts no
build and no student program.

Useful variants:

```bash
tui-grade check examples/hello --json
tui-grade check examples/hello --list
tui-grade describe examples/hello
tui-grade schema examples/hello
```

## 3. Grade the reference solution

```bash
tui-grade run examples/hello examples/hello/solution --out /tmp/hello-results
```

The solution earns all **10** points. Change `examples/hello/solution/src/main.c` (say, remove the `--help` branch) and
run again to see which scenario fails and how many points it costs.

Inspect the results:

```bash
cat /tmp/hello-results/summary.csv
cat /tmp/hello-results/solution/report.md
cat /tmp/hello-results/solution/results.json
```

The output also contains `run.json`, logs, final screens, teacher-only `results.full.json` and the student ZIP. See
[Outputs](outputs.md).

## 4. Add manual points

Some groups can be graded by hand. `examples/wordcount` has a `style` group worth 2 points:

```bash
tui-grade run examples/wordcount examples/wordcount/solution --out /tmp/wc      # 8 / 10: style is pending
```

Create `manual.yaml` (student id, group id, points):

```yaml
solution:
  style: 2
```

Re-score the existing run without rebuilding or rerunning student code:

```bash
tui-grade rescore examples/wordcount /tmp/wc --manual manual.yaml               # 10 / 10
```

Or pass the file to `run` with `--manual manual.yaml`.

## 5. Grade a class

Point `run` at a folder whose children are submissions, or at a directory containing `.zip` files:

```bash
tui-grade run examples/hello ~/submissions --out ~/.local/share/tui-grade
```

Each submission is a project folder (located by `project_root_marker`) or a `.zip`. A failure of one submission never
fails the whole run.

## 6. Use the dashboard

```bash
# from a source checkout after pnpm build
node dist/cli/main.js

# or, from a published npm release
npx tui-grade
```

The server starts on `127.0.0.1:3333`, prints the URL and opens the browser. Pick the assignment and submissions,
validate, run and watch progress. Stop uses `SIGTERM` against the child grading process. The dashboard also supports
manual points and run history.

Useful options:

```bash
tui-grade serve --port 4317          # use another port
tui-grade serve --no-open
tui-grade serve --results-root ~/.local/share/tui-grade
tui-grade serve --assignment examples/hello --submissions ~/submissions
```

The dashboard has no login. It is localhost-only and teacher-only. See [Web UI](web-ui.md) and
[Security and limits](security-and-limits.md).

## Next

- [CLI reference](cli.md)
- [Assignments and scenarios](authoring-scenarios.md)
- [Plugins](writing-plugins.md)
- [Examples](examples.md)

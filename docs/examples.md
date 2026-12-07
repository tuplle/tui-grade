# Examples

The repository ships four small assignments in `examples/`. They are made up for learning, not copies of real student
tasks: each is a C program of about 25 lines, one scenario file and a `solution/` you can grade. Start with `hello`.

| Example | The program | What it shows |
| --- | --- | --- |
| [`hello`](../examples/hello) | `hello [NAME]` greets | the smallest `assignment.yaml`, `run` steps, `exit_code`, `stdout_contains`, `stderr_contains` |
| [`repl`](../examples/repl) | `calc` with a prompt: `add 2 3`, `mul 2 3`, `quit` | `session` (terminal): `send`, `expect_screen`; `matrix` |
| [`wordcount`](../examples/wordcount) | `wordcount FILE` counts lines and words | `fixtures/` and `copy`, groups, a manual group, a hidden check, `student_id`, `rounding` |
| [`plugin`](../examples/plugin) | `counter add N` / `counter show` keeps a number | a user plugin that adds a step (`add_count`) |

Every example has the same layout and the same two commands:

```bash
tui-grade check examples/hello                          # validate; starts nothing
tui-grade run examples/hello examples/hello/solution    # grade the working solution
```

`solution/` is a project folder (it contains `src/main.c`), so it can be given to `run` as a submission. Change it and run
again to see which scenarios fail.

`tests/e2e/examples.test.ts` grades each example against its solution and against small broken copies of it (no
`--help`, a wrong exit code, a program that hangs or does not compile, a ZIP with an extra folder, a failing plugin
step). It is skipped when `gcc` is not available.

## Anatomy of an assignment

```text
my-assignment/
  assignment.yaml     what to build, groups, scoring, limits, plugins
  scenarios/*.yaml    scenarios at any depth
  fixtures/           files copied into a scenario work directory
  template/           optional files overlaid before the build
  plugins/            optional steps, checks, builders, reporters or scorers
```

A scenario is a YAML array. A minimal one:

```yaml
- id: help
  title: --help prints the usage
  run: { args: [--help] }
  expect:
    - exit_code: 0
    - stdout_contains: usage
```

See [Assignments and scenarios](authoring-scenarios.md) for the full language.

## Running the examples from source

```bash
pnpm install
pnpm build
node dist/cli/main.js check examples/hello
```

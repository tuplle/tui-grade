# JSON Schema

Two JSON Schemas describe the YAML files of an assignment. An editor with a YAML language server uses them to
complete names, show the description and example of every step and check, and underline mistakes while you type.

| File | Describes | URL |
| --- | --- | --- |
| `assignment.yaml` | the assignment: build, groups, scoring, limits, plugins | <https://tuplle.github.io/tui-grade/schema/assignment.json> |
| `scenarios/*.yaml` | a scenario file: an array of scenarios with their steps and checks | <https://tuplle.github.io/tui-grade/schema/scenario.json> |

The URLs are fixed and always describe the latest release. They are plain JSON Schema (draft 2020-12), so any tool that
reads JSON Schema can use them.

## Use them in a YAML file

Put a comment on the first line. The [YAML language server](https://github.com/redhat-developer/yaml-language-server)
(VS Code with the Red Hat YAML extension, IntelliJ, Neovim, Helix and others) reads it:

```yaml
# yaml-language-server: $schema=https://tuplle.github.io/tui-grade/schema/assignment.json
name: hello
max_points: 10
build:
  type: gcc # the editor now suggests sources, output, std, flags, libs and compiler
  sources: [src/main.c]
  output: bin/hello
```

```yaml
# yaml-language-server: $schema=https://tuplle.github.io/tui-grade/schema/scenario.json
- id: help
  title: --help prints the usage
  run: { args: [--help] }
  expect:
    - exit_code: 0
```

## Or set it once for a whole assignment

In VS Code, `.vscode/settings.json` of the assignment maps files to schemas, so the YAML files stay clean:

```json
{
  "yaml.schemas": {
    "https://tuplle.github.io/tui-grade/schema/assignment.json": "assignment.yaml",
    "https://tuplle.github.io/tui-grade/schema/scenario.json": "scenarios/**/*.yaml"
  }
}
```

## What the schemas know

The published schemas describe the **built-in** steps, checks and builders. An assignment that adds plugins of its own
(see [Plugins](writing-plugins.md)) has more steps and checks than that. For it, print a schema that includes them and
point the editor at the file:

```bash
tui-grade schema my-assignment > my-assignment.schema.json
```

`schema` prints one file with the scenario schema at the top and the `assignment.yaml` schema under `$defs.assignment`.
A schema is only a hint for the editor. [`tui-grade check`](cli.md) remains the check that counts: it also verifies
references between steps and checks, fixtures, groups and scripts, which a schema cannot.

The schemas are generated from the same definitions as [`tui-grade describe`](cli.md), so they are never out of date.

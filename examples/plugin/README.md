# plugin

A program with a state (`counter add N`, `counter show`) and a small user plugin that adds a step to the scenarios.

| File | What it is |
| --- | --- |
| `assignment.yaml` | what to build; `plugins:` lists the plugin |
| `plugins/add-count.js` | the plugin: the step `add_count: N`, about 15 lines |
| `scenarios/counter.yaml` | 3 scenarios; `adds-up` uses the new step |
| `solution/` | a working program to try the assignment on |

```bash
tui-grade check examples/plugin
tui-grade describe examples/plugin          # lists add_count among the steps
tui-grade run examples/plugin examples/plugin/solution          # 6 / 6
```

In your own project the plugin starts with `import { definePlugin, runProcess, z } from 'tui-grade';`. See
[docs/writing-plugins.md](../../docs/writing-plugins.md).

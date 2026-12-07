# repl

A program you talk to: `calc` shows a prompt `> ` and understands `add A B`, `mul A B` and `quit`.

| File | What it is |
| --- | --- |
| `assignment.yaml` | what to build and the limits |
| `scenarios/repl.yaml` | 5 scenarios that type into the program in a terminal (`session`), one of them a `matrix` |
| `solution/` | a working program to try the assignment on |

```bash
tui-grade check examples/repl
tui-grade run examples/repl examples/repl/solution          # 10 / 10
```

The final screen of each session is saved in the results (`screens/`).

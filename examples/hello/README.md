# hello

The smallest assignment: a C program that greets.

| File | What it is |
| --- | --- |
| `assignment.yaml` | what to build and the limits |
| `scenarios/hello.yaml` | 4 scenarios: run the program, check the output and exit code |
| `solution/` | a working program to try the assignment on |

```bash
tui-grade check examples/hello                              # validate, starts nothing
tui-grade run examples/hello examples/hello/solution        # grade the solution: 10 / 10
```

Break `solution/src/main.c` (say, remove the `--help` branch) and run again to see points lost.

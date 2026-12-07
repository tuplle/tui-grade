# wordcount

`wordcount FILE` prints the number of lines and words of a file. Shows fixtures, groups, a hidden check and manual points.

| File | What it is |
| --- | --- |
| `assignment.yaml` | build, groups (one of them graded by hand), how student ids are read from names |
| `scenarios/wordcount.yaml` | 5 scenarios; two are static (no run), two use files from `fixtures/` |
| `fixtures/` | text files that `copy` puts next to the program |
| `solution/` | a working program to try the assignment on |

```bash
tui-grade check examples/wordcount
tui-grade run examples/wordcount examples/wordcount/solution --out /tmp/wc     # 8 / 10: 2 points await you
echo "solution: { style: 2 }" > /tmp/manual.yaml
tui-grade rescore examples/wordcount /tmp/wc --manual /tmp/manual.yaml         # 10 / 10, nothing is run again
```

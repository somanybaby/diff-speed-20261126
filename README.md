[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/somanybaby/diff-speed-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/somanybaby/diff-speed-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# Diff two texts faster — a faster drop-in for makefun-diff 1.0.0

`run(input)` returns exactly what makefun-diff 1.0.0's `diffPatch({ old, new })`
returns, as one string: make.fun's own patch of the two texts. Same bytes on
every case, about 3x faster than the reference on the practice set.

## Files

- `solve.js` — the entry. An ES module, dependency-free, exporting `run(input)`.
- `main.ts` — the harness driver: reads `/input/cases.json`, answers each case
  with `run`, writes `/output/answers.json`. (Outside a container,
  `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` stand in for `/input` / `/output`.)
- `LICENSE` — MIT.

## The output rule (brief, verified against the reference)

- Lines are cut after every `\n` (the only separator; a `\r` is part of its
  line). A last line with no `\n` is a line too. Two lines are equal only when
  they are the same code units, newline or its absence included.
- The common prefix of lines is kept, then the common suffix of the lines
  left. Between them, Myers's greedy search from the first lines, keeping on
  each diagonal the path reaching furthest into the old text; when a deletion
  and an insertion reach the same point, the deletion's (jsdiff takes the
  insertion's); never moving past either text's end, pruning no edge diagonal,
  and following every run of equal lines as far as it goes. The first path to
  reach both ends is the script.
- The patch: one header line
  `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, then per hunk a
  `@ os ol ns nl` line and one line per line it covers (`=` kept, `-` deleted,
  `+` inserted). Each run of changes lists deletions before insertions and
  shows up to 3 kept lines before and after it; two runs at most 6 kept lines
  apart share a hunk. A line that ends its text with no newline is written
  with one and followed by a line `%`. Identical texts are the header alone.

## How it is faster (same search, cheaper steps)

The search is reproduced step for step — same `d` order, same `k` order, same
tie-break, same snake following, same first path to reach both ends. The speed
comes from making each step cheap, not from searching less:

1. **Line interning.** Lines are mapped to integer ids (two maps: `\n`-
   terminated lines and the one bare last line, which can never be equal, so
   they can share one id counter keyed by content). Every later comparison is
   an int compare, and no line string is built except for lines the patch
   actually prints.
2. **Int32Array V rows.** The reference keeps a linked path object per
   `(d, k)`; this keeps one int per `(d, k)` — the furthest old position
   reached on each diagonal (`-1` where no path reaches). Same `d x k`
   iterations, no allocation per step, no GC churn. This is the whole win.
3. **Backtracking through the stored V rows.** Each step's deletion/insertion
   choice is recomputed with the reference's own tie-break, so the recovered
   script is the forward search's script, not merely a shortest one.
4. **Flat run/change/hunk arrays** instead of per-run objects, and the patch
   is assembled from the split texts without materialising line strings.

What was deliberately *not* done: no bidirectional / divide-and-conquer Myers
and no heuristic pruning. Those find *a* shortest path, which is not in
general *the* forward-greedy path the brief pins down — and this generator
deliberately creates many equally short scripts, so the tie-break decides.
Exactness first, speed second.

## Usage

```sh
# answer the practice set (or any /input/cases.json) with this entry
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

`run` throws `TypeError('makefun-diff: the input is { old, new }, two strings')`
for malformed input, as the reference does. No input is cached between cases;
each case is answered alone. No network, no files read, no WASM or native code.

## Measured results (this machine, Node v24.22.1)

Practice set (4 cases, 21,584–31,525 old lines, edit distance D 3,477–3,979):

| case | old/new lines | D | this entry (median) | house baseline (median) |
|------|---------------|---|---------------------|-------------------------|
| g-0001 | 27,073 / 27,372 | 3,793 | 187 ms | 637 ms |
| g-0002 | 25,134 / 25,348 | 3,979 | 198 ms | 634 ms |
| g-0003 | 31,525 / 31,817 | 3,477 | 175 ms | 613 ms |
| g-0004 | 21,584 / 21,869 | 3,739 | 214 ms | 608 ms |

- `run()` only, 7 interleaved rounds, medians: **774 ms vs 2,492 ms total —
  3.22x faster** than the house baseline.
- Whole `main.ts` end to end (incl. Node startup, 8.5 MB `cases.json` parse,
  output write), 5 runs each, medians: **937 ms vs 1,841 ms — 1.96x**.
- Correctness: **4/4 practice cases byte-identical** to the published expected
  answers; two full `main.ts` runs produce byte-identical `answers.json`
  (sha256 `2009ac33…8120bb6`); **6,840 extra fuzz cases** (random small texts,
  mutations, block moves, repeated-line runs, CRLF and bare-ending variants
  covering all four generator ending types) match the reference byte for byte,
  0 mismatches.

See `../VERIFICATION.md` for the full verification record.

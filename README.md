[![competition](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/witty-owl-29/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/witty-owl-29/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# makefun-diff-speed

A fast, dependency-free reimplementation of `makefun-diff` 1.0.0 for the
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126)
bounty on make.fun.

`solve.js` exports `run(input)`, which returns byte-for-byte exactly what
`makefun-diff` 1.0.0 returns for every case: a Myers greedy diff with
prefix/suffix trimming, deletion winning ties over insertion, hunks with up
to 3 kept lines of context, runs at most 6 kept lines apart sharing a hunk,
a `%` line for a missing trailing newline, and a header line
`makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`.

`main.ts` is the harness program: it reads `/input/cases.json`, answers each
case with `run`, and writes `/output/answers.json`.

## How it is fast

- Lines are interned to small integer ids (one shared `Map`), so the diff
  compares integers, never strings.
- The Myers search runs on typed arrays (`Int32Array` per level, stored
  flat for backtracking) with no allocation inside the hot loop; the
  comparison values stay plain small integers so V8 keeps them on the fast
  integer path.
- Prefix and suffix trimming shrinks the diffed region before Myers runs.
- The patch is built into a single string array and joined once.

On the kit's practice set (4 cases, 20k–40k lines each) the diff kernel
runs about **4.7x faster** than the house baseline in-process, and the
whole harness end to end about **2x faster** on wall time (0.77s vs 1.52s
— the rest is node startup plus JSON parse/write, which every entry pays),
with byte-identical output on every practice case, on 20 extra
generator-drawn cases, and on 3,000 small randomised cases plus structured
edge cases (empty texts, missing trailing newlines, CRLF, `\r` inside
lines, fully repeated texts).

## Layout

- `solve.js` — the diff itself (dependency-free ES module).
- `main.ts` — the harness (`node main.ts`, reads `/input/cases.json`,
  writes `/output/answers.json`; never deletes the output directory).
- `LICENSE` — MIT.

// Fast line diff: run(input) returns exactly makefun-diff 1.0.0's patch for
// { old, new }, as one string. Written from scratch for speed.
//
// Method: split both texts into lines (a line keeps its "\n"; a last line
// without one is a line too), intern the lines to small ids so every
// comparison in the search is one integer compare, trim the common prefix
// and suffix, then run Myers' greedy search over the middle. The search
// keeps, for every edit depth d, the furthest old-line count reached on
// each diagonal in a typed array, and rebuilds the edit script by walking
// those levels back down. The patch writer then groups the runs into hunks
// with 3 kept lines of context, exactly as makefun-diff does.
//
// The tie-break is makefun-diff's: on a diagonal, the step further into
// the old text wins, and a deletion wins when both reach the same point.
// A step past the end of either text is never a candidate.
//
// Speed notes. No allocation happens inside the search's inner loop: the
// only allocations are the token arrays, one typed array per depth, and
// the output pieces. Two tricks keep the inner loop tight:
//  - a dead diagonal is stored as 1e9, which fails the same bounds checks
//    a live path must pass, so no separate dead test is needed. The two
//    edge diagonals' missing predecessor is DEAD by a ternary, keeping
//    every value a plain integer so the loop stays on small ints.
//  - the end check only runs on the one diagonal that can reach both
//    ends (k = N - M).
// The snakes use plain bounds checks: the search runs on a trimmed
// middle slice, so a sentinel at the full array's end would let a snake
// run past the slice into the common suffix and the end check would
// never fire.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** A dead diagonal's x: fails every bounds check a live path must pass. */
const DEAD = 1000000000;

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** Kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/**
 * Split a text into its lines and intern them. lines[i] is the line with
 * its "\n" (the last one without, when the text does not end in one);
 * ids[i] is the line's id, shared with the other text through `map`, so
 * equal lines in the two texts share an id and different lines never do.
 */
function tokenize(text, map) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const hasLast = parts[last] !== '';
  const n = last + (hasLast ? 1 : 0);
  const lines = new Array(n);
  const ids = new Int32Array(n);
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    lines[i] = line;
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids[i] = id;
  }
  if (hasLast) {
    const line = parts[last];
    lines[last] = line;
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids[last] = id;
  }
  return { lines, ids, n };
}

/** Append a run, merging it with the previous one when it is the same kind. */
function pushRun(runs, kind, count) {
  const r = runs[runs.length - 1];
  if (r !== undefined && r[0] === kind) r[1] += count;
  else runs.push([kind, count]);
}

/**
 * The edit runs of the middle slices A[a0 .. a0+N) into B[b0 .. b0+M), as
 * [kind, count] pairs in order. Myers' greedy search, deletion winning
 * ties, with every depth's furthest-x levels kept for the walk back.
 * The snakes stop at the slice ends by bounds checks.
 */
function myers(A, a0, N, B, b0, M) {
  if (N === 0) return M === 0 ? [] : [[INS, M]];
  if (M === 0) return [[DEL, N]];

  // Only the diagonal N - M can ever reach both ends.
  const kEnd = N - M;
  const levels = [];
  // Depth 0: the snake from the very start.
  let cur = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[a0 + x] === B[b0 + y]) {
    x++;
    y++;
  }
  cur[0] = x;
  levels.push(cur);
  if (x === N && y === M) return [[KEEP, x]];

  let D = -1;
  for (let d = 1; ; d++) {
    const prev = levels[d - 1];
    cur = new Int32Array(d + 1);
    let done = false;
    for (let j = 0, k = -d; j <= d; j++, k += 2) {
      // The (d-1) diagonals this one extends: k-1 by a deletion, k+1 by
      // an insertion. Level d-1 holds diagonal k' at index (k' + d - 1) / 2,
      // so k-1 sits at j-1 and k+1 at j. The ternaries keep xd and xi
      // plain integers on the two edge diagonals, so the arithmetic below
      // stays on small ints; DEAD fails the bounds checks by itself.
      const xd = j > 0 ? prev[j - 1] : DEAD;
      const xi = j < d ? prev[j] : DEAD;
      const canDel = xd < N;
      const canIns = xi - k <= M;
      if (!canDel && !canIns) {
        cur[j] = DEAD;
        continue;
      }
      // Further into the old text wins; a deletion wins the tie.
      let xx;
      if (canDel && (!canIns || xd + 1 >= xi)) xx = xd + 1;
      else xx = xi;
      let yy = xx - k;
      while (xx < N && yy < M && A[a0 + xx] === B[b0 + yy]) {
        xx++;
        yy++;
      }
      cur[j] = xx;
      if (k === kEnd && xx === N) {
        D = d;
        done = true;
        break;
      }
    }
    levels.push(cur);
    if (done) break;
  }

  // Walk the levels back down from the end, collecting one segment per
  // depth: the edit that depth took and the kept run after it.
  const segs = [];
  let d = D;
  let k = kEnd;
  x = N;
  y = M;
  while (d > 0) {
    const prev = levels[d - 1];
    const j = (k + d) >> 1;
    const xd = j > 0 ? prev[j - 1] : DEAD;
    const xi = j < d ? prev[j] : DEAD;
    const canDel = xd < N;
    const canIns = xi - k <= M;
    const del = canDel && (!canIns || xd + 1 >= xi);
    const xAfter = del ? xd + 1 : xi;
    segs.push([del, x - xAfter]);
    if (del) {
      x = xd;
      y = xd - (k - 1);
      k = k - 1;
    } else {
      x = xi;
      y = xi - (k + 1);
      k = k + 1;
    }
    d--;
  }
  // Depth 0's snake, from the start to where the walk stopped.
  segs.push([null, x]);

  const runs = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i];
    if (seg[0] === true) pushRun(runs, DEL, 1);
    else if (seg[0] === false) pushRun(runs, INS, 1);
    if (seg[1] > 0) pushRun(runs, KEEP, seg[1]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, and "%" when it had no newline. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  const map = new Map();
  const a = tokenize(input.old, map);
  const b = tokenize(input.new, map);
  const n = a.n;
  const m = b.n;
  const A = a.ids;
  const B = b.ids;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  const mid = myers(A, prefix, n - prefix - suffix, B, prefix, m - prefix - suffix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between
  // two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DEL) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aLines = a.lines;
  const bLines = b.lines;
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}

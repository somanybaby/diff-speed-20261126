// makefun-diff 1.0.0, faster drop-in.
//
// run(input) returns exactly what makefun-diff 1.0.0's diffPatch({ old, new })
// returns, as one string: make.fun's own patch of the two texts. The output rule
// is the brief's (and the reference header's): lines are cut after every "\n"
// (a "\r" is part of its line; a last line with no "\n" is a line too); the
// common prefix of lines is kept, then the common suffix of the lines left;
// between them Myers's greedy search from the first lines, keeping on each
// diagonal the path reaching furthest into the old text, taking the deletion
// when a deletion and an insertion reach the same point (jsdiff takes the
// insertion's), never moving past either text's end, pruning no edge diagonal,
// and following every run of equal lines as far as it goes; the first path to
// reach both ends is the script. The patch is one header line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per hunk a
// "@ os ol ns nl" line and one line per line it covers ("=" kept, "-" deleted,
// "+" inserted); each run of changes lists deletions before insertions, shows
// up to 3 kept lines before and after it, and two runs at most 6 kept lines
// apart share a hunk; a line that ends its text with no newline is written
// with one and followed by a line "%"; identical texts are the header alone.
//
// This implementation reproduces that search step for step, and is fast
// because the search itself is cheap, not because it searches less:
//   - Lines are interned to integer ids (one Map per text shape: newline
//     terminated lines and the one bare last line can never be equal, so they
//     intern in separate maps keyed by content). Every later comparison is an
//     int compare, and no line string is ever built except for lines the
//     patch actually prints.
//   - The V arrays are Int32Arrays, one per edit distance d, holding the
//     furthest old position reached on each diagonal (-1 where no path
//     reaches). The reference keeps a linked path object per (d, k); this
//     keeps one int per (d, k) instead, which is the whole speed win: the
//     same d x k iterations, no allocation per step, no GC churn.
//   - The edit script is recovered by backtracking through the stored V
//     rows, recomputing each step's deletion/insertion choice with the
//     reference's own tie-break, so the recovered script is the forward
//     search's script, not merely a shortest one.
// Nothing about the search is approximated: same d order, same k order, same
// tie-break, same snake following, same first path to reach both ends.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** A text split on "\n", without building any line string. */
function splitLines(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  // Lines 0..last-1 end in "\n"; a last line exists only when the text does
  // not end in "\n", and it is the bare parts[last].
  return { parts, last, n: parts[last] === '' ? last : parts.length };
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const A = splitLines(input.old);
  const B = splitLines(input.new);
  const n = A.n;
  const m = B.n;

  // Intern lines to integer ids. mapN holds "\n"-terminated lines keyed by
  // their content, mapB the one bare last line; a terminated line and a bare
  // line are never equal, so the two maps can share one id counter safely.
  const mapN = new Map();
  const mapB = new Map();
  let nextId = 0;
  const a = new Int32Array(n);
  const b = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    const terminated = i < A.last;
    const key = terminated ? A.parts[i] : A.parts[A.last];
    const map = terminated ? mapN : mapB;
    let id = map.get(key);
    if (id === undefined) {
      id = nextId++;
      map.set(key, id);
    }
    a[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const terminated = i < B.last;
    const key = terminated ? B.parts[i] : B.parts[B.last];
    const map = terminated ? mapN : mapB;
    let id = map.get(key);
    if (id === undefined) {
      id = nextId++;
      map.set(key, id);
    }
    b[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const N = n - prefix - suffix;
  const M = m - prefix - suffix;
  const aMid = a.subarray(prefix, n - suffix);
  const bMid = b.subarray(prefix, m - suffix);

  // Myers's greedy search, storing one V row per d: Vs[d][k + d] is the
  // furthest old position reached on diagonal k after d edits and its snake
  // (-1 where no path reaches). d = 0 is the opening snake from (0, 0).
  const Vs = [];
  let D = 0;
  let kEnd = 0;
  let found = false;
  {
    const v0 = new Int32Array(1);
    let x = 0;
    let y = 0;
    while (x < N && y < M && aMid[x] === bMid[y]) {
      x++;
      y++;
    }
    v0[0] = x;
    Vs.push(v0);
    if (x >= N && y >= M) {
      D = 0;
      found = true;
    }
  }
  for (let d = 1; !found; d++) {
    const prev = Vs[d - 1];
    const cur = new Int32Array(2 * d + 1);
    // k = -d: only an insertion from prev[0] can reach it.
    {
      const k = -d;
      const xUp = prev[0];
      let x = -1;
      if (xUp !== -1 && xUp - (k + 1) < M) {
        x = xUp;
        let y = x - k;
        while (x < N && y < M && aMid[x] === bMid[y]) {
          x++;
          y++;
        }
      }
      cur[0] = x;
      if (x >= N && x - k >= M) {
        D = d;
        kEnd = k;
        found = true;
      }
    }
    // Interior k: both predecessors are in range.
    for (let k = -d + 2; !found && k <= d - 2; k += 2) {
      const xDown = prev[k + d - 2];
      const xUp = prev[k + d];
      const canRemove = xDown !== -1 && xDown < N;
      const canAdd = xUp !== -1 && xUp - (k + 1) < M;
      if (!canRemove && !canAdd) {
        cur[k + d] = -1;
        continue;
      }
      // The reference's tie-break: further into the old text wins, and the
      // deletion wins when both reach the same point.
      const byDel = canRemove ? xDown + 1 : -2;
      const byIns = canAdd ? xUp : -2;
      let x = byDel >= byIns ? byDel : byIns;
      let y = x - k;
      while (x < N && y < M && aMid[x] === bMid[y]) {
        x++;
        y++;
      }
      cur[k + d] = x;
      if (x >= N && y >= M) {
        D = d;
        kEnd = k;
        found = true;
      }
    }
    // k = d: only a deletion from prev[2d - 2] can reach it.
    if (!found) {
      const k = d;
      const xDown = prev[2 * d - 2];
      let x = -1;
      if (xDown !== -1 && xDown < N) {
        x = xDown + 1;
        let y = x - k;
        while (x < N && y < M && aMid[x] === bMid[y]) {
          x++;
          y++;
        }
      }
      cur[2 * d] = x;
      if (x >= N && x - k >= M) {
        D = d;
        kEnd = k;
        found = true;
      }
    }
    Vs.push(cur);
  }
  if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (D, kEnd): recompute each step's choice from Vs[d - 1]
  // with the same tie-break, so the script is the forward search's own.
  // Runs are collected in reverse as flat kind/count pairs, then replayed.
  const revKind = [];
  const revCount = [];
  let k = kEnd;
  let x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const prev = Vs[d - 1];
    const iDown = k + d - 2;
    const iUp = k + d;
    const xDown = iDown >= 0 && iDown < prev.length ? prev[iDown] : -1;
    const xUp = iUp >= 0 && iUp < prev.length ? prev[iUp] : -1;
    const canRemove = xDown !== -1 && xDown < N;
    const canAdd = xUp !== -1 && xUp - (k + 1) < M;
    const byDel = canRemove ? xDown + 1 : -2;
    const byIns = canAdd ? xUp : -2;
    if (byDel >= byIns) {
      const keeps = x - xDown - 1;
      if (keeps > 0) {
        revKind.push(KEEP);
        revCount.push(keeps);
      }
      revKind.push(DEL);
      revCount.push(1);
      x = xDown;
      y = xDown - (k - 1);
      k = k - 1;
    } else {
      const keeps = x - xUp;
      if (keeps > 0) {
        revKind.push(KEEP);
        revCount.push(keeps);
      }
      revKind.push(INS);
      revCount.push(1);
      x = xUp;
      y = xUp - (k + 1);
      k = k + 1;
    }
  }
  if (x > 0) {
    revKind.push(KEEP);
    revCount.push(x);
  }
  const runKind = [];
  const runCount = [];
  const pushRun = (kind, count) => {
    const last = runKind.length - 1;
    if (last >= 0 && runKind[last] === kind) runCount[last] += count;
    else {
      runKind.push(kind);
      runCount.push(count);
    }
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  for (let i = revKind.length - 1; i >= 0; i--) pushRun(revKind[i], revCount[i]);
  if (suffix > 0) pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const chO = [];
  const chP = [];
  const chDels = [];
  const chIns = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runKind.length; i++) {
    const kind = runKind[i];
    const count = runCount[i];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    const last = chO.length - 1;
    if (last < 0 || chO[last] + chDels[last] !== o || chP[last] + chIns[last] !== p) {
      chO.push(o);
      chP.push(p);
      chDels.push(0);
      chIns.push(0);
    }
    const c = chO.length - 1;
    if (kind === DEL) {
      chDels[c] += count;
      o += count;
      deleted += count;
    } else {
      chIns[c] += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const CONTEXT = 3;
  const hunkStarts = [];
  const hunkEnds = [];
  for (let i = 0; i < chO.length; i++) {
    if (hunkStarts.length > 0) {
      const prevI = hunkEnds[hunkEnds.length - 1] - 1;
      if (chO[i] - (chO[prevI] + chDels[prevI]) <= 2 * CONTEXT) {
        hunkEnds[hunkEnds.length - 1] = i + 1;
        continue;
      }
    }
    hunkStarts.push(i);
    hunkEnds.push(i + 1);
  }

  // The patch. Lines are materialised only here, for lines the patch prints:
  // a terminated line is its content plus "\n"; a bare last line is written
  // with one and followed by a line "%".
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunkStarts.length} deleted=${deleted} inserted=${inserted}\n`];
  const pushLine = (op, s, idx) => {
    if (idx < s.last) out.push(`${op}${s.parts[idx]}\n`);
    else out.push(`${op}${s.parts[s.last]}\n%\n`);
  };
  for (let h = 0; h < hunkStarts.length; h++) {
    const first = hunkStarts[h];
    const last = hunkEnds[h] - 1;
    const oldStart = Math.max(0, chO[first] - CONTEXT);
    const newStart = chP[first] - (chO[first] - oldStart);
    const after = Math.min(CONTEXT, n - (chO[last] + chDels[last]));
    const oldEnd = chO[last] + chDels[last] + after;
    const newEnd = chP[last] + chIns[last] + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let c = first; c <= last; c++) {
      for (; at < chO[c]; at++) pushLine('=', A, at);
      for (let i = 0; i < chDels[c]; i++) pushLine('-', A, chO[c] + i);
      for (let i = 0; i < chIns[c]; i++) pushLine('+', B, chP[c] + i);
      at = chO[c] + chDels[c];
    }
    for (; at < oldEnd; at++) pushLine('=', A, at);
  }
  return out.join('');
}

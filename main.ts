// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Approach, in short: exact line solving (forward/backward DP over each row and
// column, keeping only the cells every consistent placement agrees on), iterated
// to a fixed point; then full probing (try every unknown cell both ways, keep what
// both trials agree on); then depth-first search with propagation at every node.
// Everything is budgeted in *work* (line solves), never in wall-clock time, so two
// runs on the same set write byte-identical answers. No randomness, no clock, no
// network, no files outside /input, /output and the entry itself.
//
// Why this shape: the generator plants a random grid and keeps only puzzles that
// line solving alone cannot finish, so every puzzle needs search — but the small
// and mid-size ones collapse under probing (the practice set's 15-50 side puzzles
// all fall to line solving + probing + a shallow search), while the 60-70 side
// puzzles have essentially no line-level signal at all (every line still has
// thousands of feasible placements after propagation), so they get a bounded
// token effort and a well-formed best-effort grid instead of eating the 60 s
// wall budget that the solvable puzzles need.
//
// Usage (as the grader runs it): node /bot/main.ts
// Locally: MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

/** Parse puzzle.txt: "<width> <height>", then one clue line per row, then per column. */
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/** The block lengths of one line of cells (FILLED runs). */
function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

const sameClue = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Whether a fully assigned grid satisfies every clue. */
function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  for (let y = 0; y < H; y++) if (!sameClue(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) {
    if (!sameClue(lineClue(Array.from({ length: H }, (_, y) => grid[y * W + x])), cols[x])) return false;
  }
  return true;
}

/**
 * Solve one line exactly: `line` (cells) against `clue`, writing every cell all
 * consistent placements agree on into `out`. Returns false when no placement fits.
 *
 * Method: forward table fwd[j][i] = "the first j blocks fit inside [0, i)" and
 * backward table bwd[j][i] = "blocks j..k-1 fit inside [i, L)". A cell may be
 * empty when some split (j blocks before it, the rest after it) is feasible; it
 * may be filled when some block covers it with feasible sides. A cell forced one
 * way in every placement is settled; a cell with neither option contradicts.
 */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const preF = new Int32Array(L + 1);
  const preE = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
    preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noF = (a, b) => preF[b] - preF[a] === 0;
  const noE = (a, b) => preE[b] - preE[a] === 0;
  const W = L + 1;
  const fwd = new Uint8Array((k + 1) * W);
  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (line[i - 1] !== FILLED && fwd[j * W + i - 1]) ok = 1;
      else {
        const s = i - len;
        if (s >= 0 && noE(s, i)) {
          if (j === 1) {
            if (fwd[s]) ok = 1;
          } else if (s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W + s - 1]) ok = 1;
        }
      }
      fwd[j * W + i] = ok;
    }
  }
  if (!fwd[k * W + L]) return false;
  const W2 = L + 2;
  const bwd = new Uint8Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwd[j * W2 + i + 1]) ok = 1;
      else {
        const e = i + len;
        if (e <= L && noE(i, e)) {
          if (j === k - 1) {
            if (bwd[k * W2 + e]) ok = 1;
          } else if (e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1]) ok = 1;
        }
      }
      bwd[j * W2 + i] = ok;
    }
  }
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) {
      out[c] = FILLED;
      continue;
    }
    let canEmpty = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] && bwd[j * W2 + c + 1]) {
        canEmpty = 1;
        break;
      }
    }
    let canFill = 0;
    for (let j = 0; j < k && !canFill; j++) {
      const len = clue[j];
      for (let s = c - len + 1; s <= c; s++) {
        if (s < 0 || s + len > L || !noE(s, s + len)) continue;
        const left = j === 0 ? fwd[s] : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1];
        if (!left) continue;
        const e = s + len;
        const right = j === k - 1 ? bwd[k * W2 + e] : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1];
        if (right) {
          canFill = 1;
          break;
        }
      }
    }
    if (!canEmpty && !canFill) return false;
    out[c] = canFill && canEmpty ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

/**
 * Line solving to a fixed point on `grid` (changed in place), tracking which
 * lines changed so only dirty lines are re-solved. Returns
 * {status: 'solved' | 'stuck' | 'contradiction', work} where work counts the
 * line solves spent; it stops at `budget` with status 'stuck'.
 */
function lineSolve(puzzle, grid, budget = Infinity, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction', work };
}

/** Line solving with one cell set, on a copy: the copy and its status. */
function trial(puzzle, grid, cell, value, budget) {
  const g = grid.slice();
  g[cell] = value;
  const { width: W, height: H } = puzzle;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

/**
 * Probing on `grid` (changed in place): line solving, then every unknown cell
 * tried both ways — a value that contradicts is ruled out (the other is set),
 * and the cells both trials agree on are set — until a full pass moves nothing.
 * Returns {status, work}; bounded by `budget` line solves, so it is deterministic.
 */
function probe(puzzle, grid, budget = Infinity) {
  let work = 0;
  let r = lineSolve(puzzle, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', work };
      }
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

/** The unknown cell to branch on: the first unknown cell of the line with the fewest unknown cells. */
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * Depth-first search for one solution, within `budget` line solves.
 * {solution, work, complete}: complete when the whole tree was searched inside
 * the budget (or a solution was found). Settles each node with line solving;
 * `withProbing` also probes at every node (stronger, much costlier per node).
 */
function search(puzzle, { budget = Infinity, withProbing = false } = {}) {
  let work = 0;
  let out = false;
  // Settle one node. After a branch only the branched cell's row and column can
  // move first, so line solving there starts from just those two dirty lines
  // instead of re-solving the whole grid at every node.
  const settle = (grid, cell = -1) => {
    let r;
    if (withProbing) {
      r = probe(puzzle, grid, budget - work);
    } else if (cell >= 0) {
      const { width: W, height: H } = puzzle;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[(cell / W) | 0] = 1;
      dc[cell % W] = 1;
      r = lineSolve(puzzle, grid, budget - work, dr, dc);
    } else {
      r = lineSolve(puzzle, grid, budget - work);
    }
    work += r.work;
    if (work > budget) out = true;
    return r.status;
  };
  const visit = (grid, cell = -1) => {
    if (out) return null;
    const status = settle(grid, cell);
    if (out || status === 'contradiction') return null;
    if (status === 'solved') return grid;
    const branch = branchCell(puzzle, grid);
    if (branch < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[branch] = v;
      const s = visit(g, branch);
      if (s) return s;
      if (out) return null;
    }
    return null;
  };
  const solution = visit(new Int8Array(puzzle.width * puzzle.height));
  return { solution, work, complete: !out };
}

/** Work budget (line solves) for one puzzle, by its larger side. */
function budgetsFor(puzzle) {
  const side = Math.max(puzzle.width, puzzle.height);
  // Small and mid-size puzzles fall to probing search; the big ones get only a
  // token effort (their lines carry no signal to search on) so they cannot eat
  // the wall the solvable puzzles need.
  if (side <= 30) return { probe: 0, search: 8000, searchProbing: true };
  if (side <= 50) return { probe: 0, search: 160000, searchProbing: true };
  return { probe: 6000, search: 12000, searchProbing: false };
}

/** Solve one puzzle; always returns a grid (best effort when the budget runs out). */
function solvePuzzle(puzzle) {
  const b = budgetsFor(puzzle);
  const grid = new Int8Array(puzzle.width * puzzle.height);
  let r = lineSolve(puzzle, grid);
  if (r.status === 'solved') return grid;
  if (r.status === 'stuck' && b.probe > 0) {
    r = probe(puzzle, grid, b.probe);
    if (r.status === 'solved') return grid;
  }
  if (r.status === 'stuck') {
    const s = search(puzzle, { budget: b.search, withProbing: b.searchProbing });
    if (s.solution) return s.solution;
  }
  // Best effort: unknowns read as empty, so the answer is always well-formed.
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  return grid;
}

/** Render a grid as solution.txt: one line per row of '#' and '.', trailing newline. */
function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const grid = solvePuzzle(puzzle);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}

"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");
const reference = require("./reference-solver.cjs");

const context = { performance, console, Uint8Array, Int8Array, Array, Math, Date, RangeError, Error };
context.globalThis = context;
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, "../../src/assets/games/loop-fence/engine.js"), "utf8"),
  context
);
const engine = context.LoopFenceEngine;

function rectangleSolution(geom, top, left, height, width) {
  const inside = new Uint8Array(geom.size * geom.size);
  for (let r = top; r < top + height; r++) {
    for (let c = left; c < left + width; c++) inside[r * geom.size + c] = 1;
  }
  return engine.boundaryEdges(geom, inside);
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test("geometry indexing and vertex degrees match the grid", () => {
  for (const size of [5, 7, 10]) {
    const geom = engine.createGeometry(size);
    assert.equal(geom.totalEdges, 2 * size * (size + 1));
    assert.equal(geom.cellEdges.length, size * size);
    assert.equal(geom.vertEdges.length, (size + 1) ** 2);
    assert.equal(geom.vertEdges[0].length, 2);
    assert.equal(geom.vertEdges[size].length, 2);
    assert.equal(geom.vertEdges[Math.floor(size / 2) * (size + 1) + Math.floor(size / 2)].length, 4);
    assert.equal(Object.isFrozen(geom), true);
    assert.equal(Object.isFrozen(geom.cellEdges[0]), true);
    assert.equal(Object.isFrozen(geom.edgeMeta[0]), true);
  }
});

test("region checks reject diagonal pinches and enclosed exterior cells", () => {
  const pinch = new Uint8Array(25);
  pinch[6] = 1;
  pinch[12] = 1;
  assert.equal(engine.isPinch(pinch, 5), true);

  const ring = new Uint8Array(25);
  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= 3; c++) {
      if (r === 1 || r === 3 || c === 1 || c === 3) ring[r * 5 + c] = 1;
    }
  }
  assert.equal(engine.exteriorConnected(ring, 5), false);
});

test("solver proves a single-loop puzzle and rejects impossible clues", () => {
  const geom = engine.createGeometry(5);
  const solution = rectangleSolution(geom, 0, 0, 1, 2);
  const clues = engine.getClues(geom, solution);
  const result = engine.countSolutions(geom, clues, { maxNodes: 50000, preferred: solution });
  assert.equal(result.aborted, false);
  assert.equal(result.found, 1);
  assert.deepEqual(Array.from(result.solution), Array.from(solution));

  const impossible = Array(25).fill(0);
  impossible[0] = 5;
  assert.equal(engine.countSolutions(geom, impossible, { maxNodes: 100 }).found, 0);
});

test("solver rejects separate loops and reports exhausted search budgets", () => {
  const geom = engine.createGeometry(5);
  const twoRegions = new Uint8Array(25);
  twoRegions[0] = 1;
  twoRegions[24] = 1;
  const separateLoops = engine.boundaryEdges(geom, twoRegions);
  assert.equal(engine.createsSingleLoop(geom, separateLoops), false);

  const result = engine.countSolutions(geom, Array(25).fill(null), { maxNodes: 1 });
  assert.equal(result.aborted, true);
});

test("logical hints derive cell and vertex moves from player marks", () => {
  const geom = engine.createGeometry(5);
  const clues = Array(25).fill(null);
  const edges = new Uint8Array(geom.totalEdges);
  clues[0] = 3;
  const [top, right, bottom, left] = geom.cellEdges[0];
  edges[top] = 1;
  edges[bottom] = 2;
  let hint = engine.findLogicalHint(geom, clues, edges);
  assert.equal(hint.kind, "hint");
  assert.equal(hint.source, "cell");
  assert.equal(hint.edge, right);
  assert.equal(hint.value, 1);
  assert.equal(hint.on, 1);
  assert.equal(hint.unknown.length, 2);
  assert.deepEqual(
    Array.from(hint.targetEdges, target => [target.edge, target.value]),
    [[right, 1], [left, 1]]
  );

  clues[0] = null;
  edges.fill(0);
  edges[top] = 1;
  hint = engine.findLogicalHint(geom, clues, edges);
  assert.equal(hint.kind, "hint");
  assert.equal(hint.source, "vertex");
  assert.equal(hint.index, 0);
  assert.equal(hint.edge, left);
  assert.equal(hint.value, 1);
  assert.deepEqual(Array.from(hint.targetEdges, target => [target.edge, target.value]), [[left, 1]]);

  const centerCell = 2 * geom.size + 2;
  const centerCellEdges = geom.cellEdges[centerCell];
  clues[centerCell] = 2;
  edges.fill(0);
  edges[centerCellEdges[0]] = 1;
  edges[centerCellEdges[2]] = 1;
  hint = engine.findLogicalHint(geom, clues, edges);
  assert.equal(hint.source, "cell");
  assert.equal(hint.index, centerCell);
  assert.equal(hint.value, 2);
  assert.deepEqual(
    Array.from(hint.targetEdges, target => [target.edge, target.value]),
    [[centerCellEdges[1], 2], [centerCellEdges[3], 2]]
  );

  clues[centerCell] = null;
  edges.fill(0);
  const centerVertex = 2 * (geom.size + 1) + 2;
  const vertexEdges = geom.vertEdges[centerVertex];
  edges[vertexEdges[0]] = 1;
  edges[vertexEdges[1]] = 1;
  hint = engine.findLogicalHint(geom, clues, edges);
  assert.equal(hint.source, "vertex");
  assert.equal(hint.index, centerVertex);
  assert.equal(hint.value, 2);
  assert.deepEqual(
    Array.from(hint.targetEdges, target => [target.edge, target.value]),
    Array.from(vertexEdges).slice(2).map(edge => [edge, 2])
  );
});

test("logical hints reject local and global conflicts without assuming crosses are correct", () => {
  const geom = engine.createGeometry(5);
  const clues = Array(25).fill(null);
  const edges = new Uint8Array(geom.totalEdges);
  clues[0] = 0;
  edges[geom.cellEdges[0][0]] = 1;
  let hint = engine.findLogicalHint(geom, clues, edges);
  assert.equal(hint.kind, "conflict");
  assert.equal(hint.source, "cell");

  clues[0] = null;
  edges.fill(0);
  for (const edge of geom.cellEdges[0]) edges[edge] = 1;
  edges[geom.cellEdges[24][0]] = 1;
  hint = engine.findLogicalHint(geom, clues, edges);
  assert.equal(hint.kind, "conflict");
  assert.equal(hint.source, null);

  const solution = rectangleSolution(geom, 0, 0, 1, 2);
  const fullClues = engine.getClues(geom, solution);
  edges.fill(0);
  edges[geom.cellEdges[0][0]] = 2;
  hint = engine.findLogicalHint(geom, fullClues, edges);
  assert.equal(hint.kind, "conflict");
  assert.equal(hint.source, null);
});

test("logical hints do not invent deductions or treat exhausted searches as proof", () => {
  const geom = engine.createGeometry(5);
  const clues = Array(25).fill(null);
  const edges = new Uint8Array(geom.totalEdges);
  assert.equal(engine.findLogicalHint(geom, clues, edges).kind, "none");
  assert.equal(engine.countSolutions(geom, clues, { initialEdges: edges, limit: 1, maxNodes: 1 }).aborted, true);
  edges[0] = 3;
  assert.throws(() => engine.countSolutions(geom, clues, { initialEdges: edges }), /Invalid edge state/);
});

test("logical hints on generated puzzles agree with the verified loop", () => {
  for (const size of [5, 7, 10]) {
    for (let sample = 0; sample < 5; sample++) {
      const puzzle = engine.generatePuzzle(size, { random: seededRandom(size * 100 + sample) });
      const edges = new Uint8Array(puzzle.geom.totalEdges);
      for (let edge = 0; edge < edges.length; edge++) {
        if (edge % 5 === 0) edges[edge] = puzzle.solution[edge] ? 1 : 2;
      }
      const hint = engine.findLogicalHint(puzzle.geom, puzzle.clues, edges);
      assert.notEqual(hint.kind, "conflict", `${size}x${size} sample ${sample}`);
      if (hint.kind === "hint") {
        for (const target of hint.targetEdges) {
          assert.equal(target.value === 1 ? 1 : 0, puzzle.solution[target.edge]);
        }
      }
    }
  }
});

test("independent solver agrees on unsolvable, ambiguous and unique 5x5 puzzles", () => {
  const geom = engine.createGeometry(5);
  const solution = rectangleSolution(geom, 0, 0, 1, 2);
  const cases = [
    { clues: Array(25).fill(0), status: "none", found: 0 },
    { clues: Array(25).fill(null), status: "multiple", found: 2 },
    { clues: Array.from(engine.getClues(geom, solution)), status: "unique", found: 1 }
  ];
  for (const item of cases) {
    const gameResult = engine.countSolutions(geom, item.clues, { maxNodes: 50000 });
    const referenceResult = reference.countSolutions(5, item.clues, { maxMs: 5000 });
    assert.equal(gameResult.aborted, false, item.status);
    assert.equal(gameResult.found, item.found, item.status);
    assert.equal(referenceResult.status, item.status);
  }
});

test("generated puzzles for all supported sizes match the independent solver", () => {
  for (const size of [5, 7, 10]) {
    const puzzle = engine.generatePuzzle(size, {
      random: seededRandom(42 + size),
      maxAttempts: 16
    });
    const result = engine.countSolutions(puzzle.geom, puzzle.clues, {
      limit: 2,
      maxNodes: 20000,
      preferred: puzzle.solution
    });
    assert.equal(result.aborted, false, `${size}x${size} solver aborted`);
    assert.equal(result.found, 1, `${size}x${size} puzzle was not unique`);
    assert.equal(engine.createsSingleLoop(puzzle.geom, puzzle.solution, puzzle.clues), true);
    assert.equal(puzzle.clueCount, puzzle.clues.filter(clue => clue !== null).length);
      const independent = reference.countSolutions(size, Array.from(puzzle.clues), { maxMs: 10000 });
      const expected = Array.from(puzzle.geom.edgeMeta)
        .filter((edge, index) => puzzle.solution[index] === 1)
        .map(edge => `${edge.isH ? "H" : "V"}:${edge.r}:${edge.c}`)
        .sort();
      assert.equal(independent.status, "unique", `${size}x${size} independent verification`);
      assert.deepEqual(independent.solution.slice().sort(), expected, `${size}x${size} solution`);
  }
});

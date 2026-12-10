"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { countSolutions } = require("./reference-solver.cjs");

function enumerateSmallLoops() {
  const size = 2;
  const edges = [];
  for (let r = 0; r <= size; r++) {
    for (let c = 0; c < size; c++) edges.push({ u: r * 3 + c, v: r * 3 + c + 1, name: `H:${r}:${c}` });
  }
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size; c++) edges.push({ u: r * 3 + c, v: (r + 1) * 3 + c, name: `V:${r}:${c}` });
  }

  const loops = [];
  for (let mask = 1; mask < 2 ** edges.length; mask++) {
    const adjacent = Array.from({ length: 9 }, () => []);
    const segments = [];
    for (let edge = 0; edge < edges.length; edge++) {
      if (!(mask & (1 << edge))) continue;
      const { u, v, name } = edges[edge];
      adjacent[u].push(v);
      adjacent[v].push(u);
      segments.push(name);
    }
    if (adjacent.some(list => list.length !== 0 && list.length !== 2)) continue;
    const first = adjacent.findIndex(list => list.length);
    const seen = new Set([first]);
    const queue = [first];
    for (let head = 0; head < queue.length; head++) {
      for (const vertex of adjacent[queue[head]]) {
        if (!seen.has(vertex)) {
          seen.add(vertex);
          queue.push(vertex);
        }
      }
    }
    if (adjacent.some((list, vertex) => list.length && !seen.has(vertex))) continue;
    const counts = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const around = [`H:${r}:${c}`, `H:${r + 1}:${c}`, `V:${r}:${c}`, `V:${r}:${c + 1}`];
        counts.push(around.filter(edge => segments.includes(edge)).length);
      }
    }
    loops.push({ counts, segments });
  }
  return loops;
}

test("reference solver matches exhaustive edge enumeration for every 2x2 clue combination", () => {
  const loops = enumerateSmallLoops();
  const clues = [null, 0, 1, 2, 3, 4];
  for (const a of clues) for (const b of clues) for (const c of clues) for (const d of clues) {
    const puzzle = [a, b, c, d];
    const matching = loops.filter(loop => puzzle.every((clue, index) => clue === null || clue === loop.counts[index]));
    const expected = matching.length === 0 ? "none" : matching.length === 1 ? "unique" : "multiple";
    const result = countSolutions(2, puzzle);
    assert.equal(result.status, expected, `clues ${JSON.stringify(puzzle)}`);
    if (expected === "unique") {
      assert.deepEqual(result.solution.slice().sort(), matching[0].segments.slice().sort(),
        `solution ${JSON.stringify(puzzle)}`);
    }
  }
});

test("reference solver reports an exhausted budget as inconclusive", () => {
  const result = countSolutions(2, [null, null, null, null], { maxNodes: 0 });
  assert.equal(result.status, "inconclusive");
  assert.equal(result.found, 0);
});

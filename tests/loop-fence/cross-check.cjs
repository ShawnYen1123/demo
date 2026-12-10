"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");
const reference = require("./reference-solver.cjs");

function parsePositiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return parsed;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function loadGameEngine() {
  const context = { performance, console };
  context.globalThis = context;
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/assets/games/loop-fence/engine.js"), "utf8"),
    context
  );
  return context.LoopFenceEngine;
}

function run(samples, maxMs) {
  const engine = loadGameEngine();
  let failures = 0;
  for (const size of [5, 7, 10]) {
    let checked = 0;
    let slowest = 0;
    let maxNodes = 0;
    for (let sample = 0; sample < samples; sample++) {
      const seed = size * 100000 + sample;
      let puzzle;
      try {
        puzzle = engine.generatePuzzle(size, { random: seededRandom(seed) });
        const result = reference.countSolutions(size, Array.from(puzzle.clues), { maxMs });
        slowest = Math.max(slowest, result.elapsedMs);
        maxNodes = Math.max(maxNodes, result.nodes);
        const expected = puzzle.geom.edgeMeta
          .filter((edge, index) => puzzle.solution[index] === 1)
          .map(edge => `${edge.isH ? "H" : "V"}:${edge.r}:${edge.c}`)
          .sort();
        const actual = result.solution && result.solution.slice().sort();
        if (result.status !== "unique" || JSON.stringify(expected) !== JSON.stringify(actual)) {
          failures++;
          console.error(JSON.stringify({
            size, seed, clues: Array.from(puzzle.clues),
            expectedSolution: expected, result
          }));
        } else {
          checked++;
        }
      } catch (error) {
        failures++;
        console.error(JSON.stringify({
          size, seed,
          clues: puzzle ? Array.from(puzzle.clues) : null,
          error: error.message
        }));
      }
    }
    console.log(`${size}x${size}: ${checked}/${samples} verified, slowest ${slowest.toFixed(1)} ms, max nodes ${maxNodes}`);
  }
  if (failures) {
    console.error(`${failures} puzzle(s) failed or were inconclusive`);
    process.exitCode = 1;
  }
}

try {
  if (process.argv.length > 4) throw new RangeError("Usage: node cross-check.cjs [samples-per-size] [max-ms-per-puzzle]");
  const samples = parsePositiveInteger(process.argv[2] || "20", "samples-per-size");
  const maxMs = parsePositiveInteger(process.argv[3] || "5000", "max-ms-per-puzzle");
  run(samples, maxMs);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

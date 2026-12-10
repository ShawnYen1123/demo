"use strict";

const { performance } = require("node:perf_hooks");

// Model each cell as inside or outside the loop, rather than assigning edge states.
function countSolutions(size, clues, options = {}) {
  if (!Number.isInteger(size) || size < 1 || !Array.isArray(clues) ||
      clues.length !== size * size ||
      clues.some(clue => clue !== null && (!Number.isInteger(clue) || clue < 0 || clue > 4))) {
    throw new TypeError("Invalid board size or clues");
  }
  const maxNodes = options.maxNodes === undefined ? Infinity : options.maxNodes;
  const maxMs = options.maxMs === undefined ? Infinity : options.maxMs;
  if (typeof maxNodes !== "number" || maxNodes < 0 || Number.isNaN(maxNodes) ||
      typeof maxMs !== "number" || maxMs < 0 || Number.isNaN(maxMs)) {
    throw new RangeError("Invalid search budget");
  }

  const started = performance.now();
  const constraints = [];
  const neighbors = Array.from({ length: size * size }, (_, index) => {
    const r = Math.floor(index / size);
    const c = index % size;
    return [
      r > 0 ? index - size : -1,
      c + 1 < size ? index + 1 : -1,
      r + 1 < size ? index + size : -1,
      c > 0 ? index - 1 : -1
    ];
  });

  function makeConstraint(cells, accepts) {
    const variables = [...new Set(cells.filter(cell => cell >= 0))];
    const allowed = [];
    for (let mask = 0; mask < 2 ** variables.length; mask++) {
      const values = cells.map(cell => cell < 0 ? 0 : (mask >> variables.indexOf(cell)) & 1);
      if (accepts(values)) allowed.push(mask);
    }
    constraints.push({ variables, allowed });
  }

  for (let cell = 0; cell < clues.length; cell++) {
    if (clues[cell] === null) continue;
    makeConstraint([cell, ...neighbors[cell]], values => {
      let edges = 0;
      for (let i = 1; i < values.length; i++) edges += values[0] !== values[i] ? 1 : 0;
      return edges === clues[cell];
    });
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const topLeft = r * size + c;
      makeConstraint([topLeft, topLeft + 1, topLeft + size, topLeft + size + 1],
        values => !(values[0] === values[3] && values[1] === values[2] && values[0] !== values[1]));
    }
  }

  const frequency = new Uint16Array(size * size);
  for (const constraint of constraints) {
    for (const variable of constraint.variables) frequency[variable]++;
  }
  let nodes = 0;
  let aborted = false;
  const solutions = [];

  function connectedPossible(domains, value) {
    const bit = 1 << value;
    const seen = new Uint8Array(domains.length);
    const queue = [];
    if (value === 0) {
      for (let cell = 0; cell < domains.length; cell++) {
        const r = Math.floor(cell / size);
        const c = cell % size;
        if ((r === 0 || c === 0 || r === size - 1 || c === size - 1) && (domains[cell] & bit)) {
          seen[cell] = 1;
          queue.push(cell);
        }
      }
    } else {
      const firstInside = domains.findIndex(domain => domain === bit);
      if (firstInside < 0) return domains.some(domain => domain & bit);
      seen[firstInside] = 1;
      queue.push(firstInside);
    }

    for (let head = 0; head < queue.length; head++) {
      for (const next of neighbors[queue[head]]) {
        if (next >= 0 && !seen[next] && (domains[next] & bit)) {
          seen[next] = 1;
          queue.push(next);
        }
      }
    }
    for (let cell = 0; cell < domains.length; cell++) {
      if (domains[cell] === bit && !seen[cell]) return false;
    }
    return true;
  }

  function propagate(domains) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const constraint of constraints) {
        const support = new Uint8Array(constraint.variables.length);
        let matches = 0;
        for (const pattern of constraint.allowed) {
          let valid = true;
          for (let position = 0; position < constraint.variables.length; position++) {
            const value = (pattern >> position) & 1;
            if (!(domains[constraint.variables[position]] & (1 << value))) {
              valid = false;
              break;
            }
          }
          if (!valid) continue;
          matches++;
          for (let position = 0; position < constraint.variables.length; position++) {
            support[position] |= 1 << ((pattern >> position) & 1);
          }
        }
        if (matches === 0) return false;
        for (let position = 0; position < constraint.variables.length; position++) {
          const variable = constraint.variables[position];
          const reduced = domains[variable] & support[position];
          if (reduced !== domains[variable]) {
            domains[variable] = reduced;
            changed = true;
          }
        }
      }
    }
    return connectedPossible(domains, 1) && connectedPossible(domains, 0);
  }

  function toSegments(domains) {
    const segments = [];
    const inside = (r, c) => r >= 0 && r < size && c >= 0 && c < size &&
      domains[r * size + c] === 2;
    for (let r = 0; r <= size; r++) {
      for (let c = 0; c < size; c++) {
        if (inside(r - 1, c) !== inside(r, c)) segments.push(`H:${r}:${c}`);
      }
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size; c++) {
        if (inside(r, c - 1) !== inside(r, c)) segments.push(`V:${r}:${c}`);
      }
    }
    return segments;
  }

  function search(domains) {
    if (solutions.length >= 2 || aborted) return;
    if (nodes >= maxNodes || performance.now() - started >= maxMs) {
      aborted = true;
      return;
    }
    nodes++;
    const next = domains.slice();
    if (!propagate(next)) return;

    let branch = -1;
    let bestFrequency = -1;
    for (let cell = 0; cell < next.length; cell++) {
      if (next[cell] === 3 && frequency[cell] > bestFrequency) {
        branch = cell;
        bestFrequency = frequency[cell];
      }
    }
    if (branch < 0) {
      solutions.push(toSegments(next));
      return;
    }
    for (const domain of [1, 2]) {
      const child = next.slice();
      child[branch] = domain;
      search(child);
      if (solutions.length >= 2 || aborted) return;
    }
  }

  const domains = new Uint8Array(size * size);
  domains.fill(3);
  search(domains);
  return {
    status: solutions.length >= 2 ? "multiple" : aborted ? "inconclusive" : solutions.length === 1 ? "unique" : "none",
    found: solutions.length,
    solution: solutions[0] || null,
    nodes,
    elapsedMs: performance.now() - started
  };
}

module.exports = { countSolutions };

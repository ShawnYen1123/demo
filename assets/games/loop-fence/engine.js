(function (root) {
  "use strict";

  function createGeometry(size) {
    if (![5, 7, 10].includes(size)) throw new RangeError("Unsupported board size");

    const vertexWidth = size + 1;
    const cellEdges = [];
    const vertEdges = Array.from({ length: vertexWidth * vertexWidth }, () => []);
    const edgeMeta = [];
    const hCount = vertexWidth * size;
    const totalEdges = 2 * size * vertexWidth;

    function addEdge(isH, r, c, u, v, x1, y1, x2, y2) {
      const index = edgeMeta.length;
      edgeMeta.push({
        isH, r, c, u, v, x1, y1, x2, y2,
        mx: (x1 + x2) / 2,
        my: (y1 + y2) / 2
      });
      vertEdges[u].push(index);
      vertEdges[v].push(index);
      return index;
    }

    const horizontal = Array.from({ length: vertexWidth }, (_, r) =>
      Array.from({ length: size }, (_, c) =>
        addEdge(true, r, c, r * vertexWidth + c, r * vertexWidth + c + 1, c, r, c + 1, r)));
    const vertical = Array.from({ length: size }, (_, r) =>
      Array.from({ length: vertexWidth }, (_, c) =>
        addEdge(false, r, c, r * vertexWidth + c, (r + 1) * vertexWidth + c, c, r, c, r + 1)));

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const index = r * size + c;
        cellEdges[index] = [
          horizontal[r][c],
          vertical[r][c + 1],
          horizontal[r + 1][c],
          vertical[r][c]
        ];
      }
    }

    const edgeCellCount = Array(totalEdges).fill(0);
    for (const edges of cellEdges) {
      for (const edge of edges) edgeCellCount[edge]++;
    }

    if (edgeMeta.length !== totalEdges || edgeMeta[hCount].isH) {
      throw new Error("Geometry edge indexing invariant failed");
    }

    for (const edges of cellEdges) Object.freeze(edges);
    for (const edges of vertEdges) Object.freeze(edges);
    for (const meta of edgeMeta) Object.freeze(meta);
    Object.freeze(cellEdges);
    Object.freeze(vertEdges);
    Object.freeze(edgeMeta);
    Object.freeze(edgeCellCount);
    return Object.freeze({ size, hCount, totalEdges, cellEdges, vertEdges, edgeMeta, edgeCellCount });
  }

  function isPinch(inside, size) {
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const a = inside[r * size + c];
        const b = inside[r * size + c + 1];
        const d = inside[(r + 1) * size + c];
        const e = inside[(r + 1) * size + c + 1];
        if (a === e && b === d && a !== b) return true;
      }
    }
    return false;
  }

  function regionConnected(inside, size, wanted) {
    let start = -1;
    let expected = 0;
    for (let i = 0; i < inside.length; i++) {
      if (inside[i] === wanted) {
        expected++;
        if (start < 0) start = i;
      }
    }
    if (expected === 0) return true;

    const seen = new Uint8Array(inside.length);
    const queue = new Int32Array(inside.length);
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let count = 0;
    for (let head = 0; head < tail; head++) {
      const index = queue[head];
      count++;
      const r = Math.floor(index / size);
      const c = index % size;
      const neighbors = [
        r > 0 ? index - size : -1,
        r + 1 < size ? index + size : -1,
        c > 0 ? index - 1 : -1,
        c + 1 < size ? index + 1 : -1
      ];
      for (const next of neighbors) {
        if (next >= 0 && !seen[next] && inside[next] === wanted) {
          seen[next] = 1;
          queue[tail++] = next;
        }
      }
    }
    return count === expected;
  }

  function exteriorConnected(inside, size) {
    const width = size + 2;
    const seen = new Uint8Array(width * width);
    const queue = new Int32Array(width * width);
    let tail = 0;
    queue[tail++] = 0;
    seen[0] = 1;
    let count = 0;

    for (let head = 0; head < tail; head++) {
      const index = queue[head];
      count++;
      const r = Math.floor(index / width);
      const c = index % width;
      const neighbors = [
        r > 0 ? index - width : -1,
        r + 1 < width ? index + width : -1,
        c > 0 ? index - 1 : -1,
        c + 1 < width ? index + 1 : -1
      ];
      for (const next of neighbors) {
        if (next < 0 || seen[next]) continue;
        const nr = Math.floor(next / width);
        const nc = next % width;
        const isInside = nr > 0 && nr <= size && nc > 0 && nc <= size
          ? inside[(nr - 1) * size + (nc - 1)] === 1
          : false;
        if (!isInside) {
          seen[next] = 1;
          queue[tail++] = next;
        }
      }
    }

    const totalOutside = width * width - inside.reduce((sum, value) => sum + value, 0);
    return count === totalOutside;
  }

  function isValidRegion(inside, size) {
    let count = 0;
    for (const value of inside) count += value;
    const ratio = count / inside.length;
    return ratio >= 0.25 && ratio <= 0.65 &&
      !isPinch(inside, size) &&
      regionConnected(inside, size, 1) &&
      exteriorConnected(inside, size);
  }

  function isTopologyValid(inside, size) {
    return !isPinch(inside, size) &&
      regionConnected(inside, size, 1) &&
      exteriorConnected(inside, size);
  }

  function boundaryEdges(geom, inside) {
    const { size, cellEdges } = geom;
    const solution = new Uint8Array(geom.totalEdges);
    for (let r = 0; r <= size; r++) {
      for (let c = 0; c < size; c++) {
        const above = r > 0 ? inside[(r - 1) * size + c] : 0;
        const below = r < size ? inside[r * size + c] : 0;
        if (above !== below) solution[r * size + c] = 1;
      }
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size; c++) {
        const left = c > 0 ? inside[r * size + c - 1] : 0;
        const right = c < size ? inside[r * size + c] : 0;
        if (left !== right) solution[geom.hCount + r * (size + 1) + c] = 1;
      }
    }
    return solution;
  }

  function getClues(geom, solution) {
    return geom.cellEdges.map(edges => edges.reduce((sum, edge) => sum + solution[edge], 0));
  }

  function createsSingleLoop(geom, values, clues) {
    let totalOn = 0;
    const degrees = new Uint8Array(geom.vertEdges.length);
    const adjacency = Array.from({ length: geom.vertEdges.length }, () => []);
    for (let edge = 0; edge < values.length; edge++) {
      if (values[edge] !== 1) continue;
      totalOn++;
      const meta = geom.edgeMeta[edge];
      degrees[meta.u]++;
      degrees[meta.v]++;
      adjacency[meta.u].push(meta.v);
      adjacency[meta.v].push(meta.u);
    }

    if (totalOn < 4) return false;
    for (const degree of degrees) if (degree !== 0 && degree !== 2) return false;

    let start = -1;
    for (let vertex = 0; vertex < degrees.length; vertex++) {
      if (degrees[vertex] > 0) {
        start = vertex;
        break;
      }
    }
    if (start < 0) return false;

    const seen = new Uint8Array(degrees.length);
    const queue = [start];
    seen[start] = 1;
    for (let head = 0; head < queue.length; head++) {
      for (const next of adjacency[queue[head]]) {
        if (!seen[next]) {
          seen[next] = 1;
          queue.push(next);
        }
      }
    }
    let reachedEdges = 0;
    for (let edge = 0; edge < values.length; edge++) {
      if (values[edge] === 1) {
        const meta = geom.edgeMeta[edge];
        if (seen[meta.u] && seen[meta.v]) reachedEdges++;
      }
    }
    if (reachedEdges !== totalOn) return false;

    if (clues) {
      for (let cell = 0; cell < clues.length; cell++) {
        if (clues[cell] === null) continue;
        let count = 0;
        for (const edge of geom.cellEdges[cell]) count += values[edge];
        if (count !== clues[cell]) return false;
      }
    }
    return true;
  }

  function countSolutions(geom, clues, options) {
    const settings = options || {};
    const limit = settings.limit || 2;
    const maxNodes = settings.maxNodes || 100000;
    const preferred = settings.preferred || null;
    const values = new Int8Array(geom.totalEdges);
    values.fill(-1);
    if (settings.initialEdges) {
      if (settings.initialEdges.length !== geom.totalEdges) throw new RangeError("Invalid edge state length");
      for (let edge = 0; edge < values.length; edge++) {
        const value = settings.initialEdges[edge];
        if (value !== 0 && value !== 1 && value !== 2) throw new RangeError("Invalid edge state");
        if (value !== 0) values[edge] = value === 1 ? 1 : 0;
      }
    }
    let nodes = 0;
    let aborted = false;
    const solutions = [];
    const degreeWorkspace = new Uint8Array(geom.vertEdges.length);
    const seenWorkspace = new Uint8Array(geom.vertEdges.length);
    const queueWorkspace = new Int32Array(geom.vertEdges.length);

    function propagate(state) {
      let changed = true;
      while (changed) {
        changed = false;

        for (let cell = 0; cell < clues.length; cell++) {
          const clue = clues[cell];
          if (clue === null) continue;
          let on = 0;
          let unknown = 0;
          for (const edge of geom.cellEdges[cell]) {
            if (state[edge] === 1) on++;
            else if (state[edge] < 0) unknown++;
          }
          if (on > clue || on + unknown < clue) return false;
          const forced = on === clue ? 0 : on + unknown === clue ? 1 : -1;
          if (forced >= 0) {
            for (const edge of geom.cellEdges[cell]) {
              if (state[edge] < 0) {
                state[edge] = forced;
                changed = true;
              }
            }
          }
        }

        for (const edges of geom.vertEdges) {
          let on = 0;
          const unknown = [];
          for (const edge of edges) {
            if (state[edge] === 1) on++;
            else if (state[edge] < 0) unknown.push(edge);
          }
          if (on > 2 || (on === 1 && unknown.length === 0)) return false;

          let forced = -1;
          if (on === 2 || (on === 0 && unknown.length === 1)) forced = 0;
          else if (on === 1 && unknown.length === 1) forced = 1;
          if (forced >= 0) {
            for (const edge of unknown) {
              state[edge] = forced;
              changed = true;
            }
          }
        }

        const closed = findClosedLoop(geom, state);
        if (closed === "invalid") return false;
        if (closed === "closed") {
          for (let edge = 0; edge < state.length; edge++) {
            if (state[edge] < 0) {
              state[edge] = 0;
              changed = true;
            }
          }
        }
      }
      return true;
    }

    function findClosedLoop(board, state) {
      degreeWorkspace.fill(0);
      seenWorkspace.fill(0);
      let totalOn = 0;
      for (let edge = 0; edge < state.length; edge++) {
        if (state[edge] !== 1) continue;
        totalOn++;
        const meta = board.edgeMeta[edge];
        degreeWorkspace[meta.u]++;
        degreeWorkspace[meta.v]++;
      }
      if (totalOn === 0) return "open";

      let componentCount = 0;
      let closedComponentCount = 0;
      for (let vertex = 0; vertex < degreeWorkspace.length; vertex++) {
        if (degreeWorkspace[vertex] === 0 || seenWorkspace[vertex]) continue;
        componentCount++;
        let head = 0;
        let tail = 0;
        queueWorkspace[tail++] = vertex;
        seenWorkspace[vertex] = 1;
        let closed = true;
        while (head < tail) {
          const current = queueWorkspace[head++];
          if (degreeWorkspace[current] !== 2) closed = false;
          for (const edge of board.vertEdges[current]) {
            if (state[edge] !== 1) continue;
            const meta = board.edgeMeta[edge];
            const next = meta.u === current ? meta.v : meta.u;
            if (!seenWorkspace[next]) {
              seenWorkspace[next] = 1;
              queueWorkspace[tail++] = next;
            }
          }
        }
        if (closed) closedComponentCount++;
      }
      if (closedComponentCount === 0) return "open";
      if (closedComponentCount !== 1 || componentCount !== 1) return "invalid";
      for (let cell = 0; cell < clues.length; cell++) {
        if (clues[cell] === null) continue;
        let on = 0;
        let unknown = 0;
        for (const edge of board.cellEdges[cell]) {
          if (state[edge] === 1) on++;
          else if (state[edge] < 0) unknown++;
        }
        if (on > clues[cell] || on + unknown < clues[cell]) return "invalid";
      }
      return "closed";
    }

    function chooseBranch(state) {
      for (let vertex = 0; vertex < geom.vertEdges.length; vertex++) {
        const edges = geom.vertEdges[vertex];
        let on = 0;
        let unknownEdge = -1;
        for (const edge of edges) {
          if (state[edge] === 1) on++;
          else if (state[edge] < 0 && unknownEdge < 0) unknownEdge = edge;
        }
        if (on === 1 && unknownEdge >= 0) return unknownEdge;
      }

      let best = -1;
      let bestScore = -1;
      for (let edge = 0; edge < state.length; edge++) {
        if (state[edge] >= 0) continue;
        const meta = geom.edgeMeta[edge];
        let score = geom.edgeCellCount[edge] * 2;
        const degreeU = geom.vertEdges[meta.u].reduce((sum, item) => sum + (state[item] === 1), 0);
        const degreeV = geom.vertEdges[meta.v].reduce((sum, item) => sum + (state[item] === 1), 0);
        score += (degreeU === 1 ? 8 : 0) + (degreeV === 1 ? 8 : 0);
        score += preferred && preferred[edge] ? 1 : 0;
        if (score > bestScore) {
          best = edge;
          bestScore = score;
        }
      }
      return best;
    }

    function search(state) {
      if (solutions.length >= limit) return;
      if (nodes >= maxNodes) {
        aborted = true;
        return;
      }
      nodes++;
      const next = state.slice();
      if (!propagate(next)) return;

      let branch = chooseBranch(next);
      if (branch < 0) {
        if (createsSingleLoop(geom, next, clues)) solutions.push(next);
        return;
      }

      const first = preferred && preferred[branch] ? 1 : 0;
      for (const value of [first, 1 - first]) {
        const child = next.slice();
        child[branch] = value;
        search(child);
        if (solutions.length >= limit || aborted) return;
      }
    }

    search(values);
    return {
      found: solutions.length,
      aborted,
      nodes,
      solution: solutions[0] ? Uint8Array.from(solutions[0]) : null
    };
  }

  function findLogicalHint(geom, clues, edges) {
    if (edges.length !== geom.totalEdges || clues.length !== geom.cellEdges.length) {
      throw new RangeError("Invalid hint board state");
    }
    const cells = [];
    const vertices = [];
    function count(edgeIndices) {
      let on = 0;
      const unknown = [];
      for (const edge of edgeIndices) {
        if (edges[edge] === 1) on++;
        else if (edges[edge] === 0) unknown.push(edge);
        else if (edges[edge] !== 2) throw new RangeError("Invalid edge state");
      }
      return { on, unknown };
    }

    for (let cell = 0; cell < clues.length; cell++) {
      if (clues[cell] === null) continue;
      const info = count(geom.cellEdges[cell]);
      cells.push({ index: cell, clue: clues[cell], ...info });
      if (info.on > clues[cell] || info.on + info.unknown.length < clues[cell]) {
        return { kind: "conflict", source: "cell", index: cell, clue: clues[cell], ...info };
      }
    }
    for (let vertex = 0; vertex < geom.vertEdges.length; vertex++) {
      const info = count(geom.vertEdges[vertex]);
      vertices.push({ index: vertex, ...info });
      if (info.on > 2 || (info.on === 1 && info.unknown.length === 0)) {
        return { kind: "conflict", source: "vertex", index: vertex, ...info };
      }
    }

    const check = countSolutions(geom, clues, { initialEdges: edges, limit: 1, maxNodes: 2000 });
    if (!check.found) return { kind: check.aborted ? "inconclusive" : "conflict", source: null };

    for (const cell of cells) {
      if (!cell.unknown.length) continue;
      const value = cell.on === cell.clue ? 2 :
        cell.on + cell.unknown.length === cell.clue ? 1 : 0;
      if (!value) continue;
      const targetEdges = cell.unknown.map(edge => ({ edge, value }));
      return {
        kind: "hint",
        source: "cell",
        rule: value === 2 ? "cell-complete" : "cell-required",
        level: 1,
        edge: targetEdges[0].edge,
        value,
        targetEdges,
        ...cell
      };
    }
    for (const vertex of vertices) {
      if (!vertex.unknown.length) continue;
      const value = vertex.on === 2 || (vertex.on === 0 && vertex.unknown.length === 1) ? 2 :
        vertex.on === 1 && vertex.unknown.length === 1 ? 1 : 0;
      if (!value) continue;
      const targetEdges = vertex.unknown.map(edge => ({ edge, value }));
      return {
        kind: "hint",
        source: "vertex",
        rule: value === 2 ? "vertex-complete" : "vertex-required",
        level: 2,
        edge: targetEdges[0].edge,
        value,
        targetEdges,
        ...vertex
      };
    }
    return { kind: "none" };
  }

  function createRegion(size, random) {
    const rand = random || Math.random;
    const cells = size * size;
    const inside = new Uint8Array(cells);
    inside[Math.floor(size / 2) * size + Math.floor(size / 2)] = 1;
    const maxCount = Math.floor(cells * 0.65);

    let count = 1;
    for (let attempt = 0; attempt < cells * 14; attempt++) {
      const index = Math.floor(rand() * cells);
      const nextValue = inside[index] ? 0 : 1;
      const nextCount = count + (nextValue ? 1 : -1);
      if (nextCount < 1 || nextCount > maxCount) continue;
      inside[index] = nextValue;
      if (isTopologyValid(inside, size)) {
        count = nextCount;
      } else {
        inside[index] = 1 - nextValue;
      }
    }
    return isValidRegion(inside, size) ? inside : null;
  }

  function generatePuzzle(size, options) {
    const settings = options || {};
    const random = settings.random || Math.random;
    const targetRemain = settings.targetRemain || Math.ceil(size * size * (size === 5 ? 0.42 : size === 7 ? 0.44 : 0.48));
    const maxAttempts = settings.maxAttempts || 16;
    const budget = settings.nodeBudget || (size <= 5 ? 800 : size <= 7 ? 380 : 100);
    const startedAt = performance.now();

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const inside = createRegion(size, random);
      if (!inside) continue;
      const geom = createGeometry(size);
      const solution = boundaryEdges(geom, inside);
      const clues = getClues(geom, solution);
      const fullCheck = countSolutions(geom, clues, { limit: 2, maxNodes: budget, preferred: solution });
      if (fullCheck.aborted || fullCheck.found !== 1) continue;

      const order = Array.from({ length: clues.length }, (_, index) => index);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      let remaining = clues.length;
      for (const cell of order) {
        if (remaining <= targetRemain) break;
        const clue = clues[cell];
        clues[cell] = null;
        const check = countSolutions(geom, clues, { limit: 2, maxNodes: budget, preferred: solution });
        if (!check.aborted && check.found === 1) remaining--;
        else clues[cell] = clue;
      }

      const finalCheck = countSolutions(geom, clues, {
        limit: 2,
        maxNodes: Math.max(budget * 4, 10000),
        preferred: solution
      });
      if (!finalCheck.aborted && finalCheck.found === 1) {
        return {
          geom,
          size,
          clues,
          solution,
          id: `${Date.now().toString(36)}-${Math.floor(random() * 0x1000000).toString(36)}`,
          clueCount: remaining,
          uniqueNodes: finalCheck.nodes,
          generationMs: performance.now() - startedAt
        };
      }
    }
    throw new Error(`無法在求解預算內證明 ${size}×${size} 題目有唯一解，請重試。`);
  }

  root.LoopFenceEngine = {
    createGeometry,
    isPinch,
    regionConnected,
    exteriorConnected,
    isValidRegion,
    createRegion,
    boundaryEdges,
    getClues,
    createsSingleLoop,
    countSolutions,
    findLogicalHint,
    generatePuzzle
  };
})(globalThis);

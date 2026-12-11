(function () {
  "use strict";

  const GAME_ID = "loop-fence";
  const DEFAULT_THEME_ID = "equation-traffic-light";
  const RUNS_KEY = "loop_fence_runs_v1";
  const OPTIONS_KEY = "loop_fence_options_v1";
  const PAD = 15;
  const BOARD_SPAN = 570;
  const SVG_SIZE = 600;
  const $ = selector => document.querySelector(selector);
  const board = $("#board");
  const statusMessage = $("#statusMessage");
  const toastElement = $("#toast");
  const themeManager = window.LoopFenceThemeManager;
  const engine = window.LoopFenceEngine;
  const themeSelect = $("#themeSelect");

  const state = {
    puzzle: null,
    edges: null,
    autoCross: new Uint8Array(0),
    tool: "line",
    assist: true,
    autoCrossEnabled: true,
    won: false,
    startedAtMs: null,
    startedAtIso: null,
    elapsedSeconds: 0,
    hintsUsed: 0,
    timerId: null,
    undoStack: [],
    gesture: null,
    hintPending: null,
    hoverEdge: null,
    toastTimerId: null
  };

  function showToast(message) {
    toastElement.textContent = message;
    toastElement.classList.add("visible");
    clearTimeout(state.toastTimerId);
    state.toastTimerId = setTimeout(() => toastElement.classList.remove("visible"), 2500);
  }

  function loadOptions() {
    try {
      const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) || "{}");
      state.assist = saved.assist !== false;
      state.autoCrossEnabled = saved.autoCross !== false;
    } catch (error) {
      console.error("Unable to read Loop Fence options", error);
    }
    $("#assistToggle").checked = state.assist;
    $("#autoCrossToggle").checked = state.autoCrossEnabled;
  }

  function saveOptions() {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify({
        assist: state.assist,
        autoCross: state.autoCrossEnabled
      }));
    } catch (error) {
      showToast("設定已套用，但瀏覽器無法儲存設定。");
      console.error("Unable to save Loop Fence options", error);
    }
  }

  function activeAccountId() {
    try {
      return window.ArcadeAccountStore
        ? window.ArcadeAccountStore.getActiveAccountId() || window.ArcadeAccountStore.LOCAL_ACCOUNT_ID
        : "local-player";
    } catch (error) {
      console.error("Unable to read active account", error);
      return "local-player";
    }
  }

  function readRuns() {
    const raw = localStorage.getItem(RUNS_KEY);
    if (!raw) return { schemaVersion: 1, accounts: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.accounts || typeof parsed.accounts !== "object") {
      throw new Error("Stored Loop Fence run history has an invalid shape");
    }
    return parsed;
  }

  function getAccountRuns() {
    try {
      const records = readRuns().accounts[activeAccountId()];
      return Array.isArray(records) ? records : [];
    } catch (error) {
      console.error("Unable to read Loop Fence run history", error);
      showToast("讀取戰績失敗；本機戰績可能已損毀。");
      return [];
    }
  }

  function formatTime(seconds) {
    const safeSeconds = Math.max(0, Math.floor(seconds || 0));
    const minutes = Math.floor(safeSeconds / 60);
    const rest = safeSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }

  function updateTimer() {
    if (state.startedAtMs === null) return;
    state.elapsedSeconds = Math.floor((performance.now() - state.startedAtMs) / 1000);
    $("#timer").textContent = formatTime(state.elapsedSeconds);
  }

  function startTimer() {
    if (state.startedAtMs !== null) return;
    state.startedAtMs = performance.now();
    state.startedAtIso = new Date().toISOString();
    state.timerId = setInterval(updateTimer, 250);
  }

  function stopTimer() {
    if (state.timerId !== null) clearInterval(state.timerId);
    state.timerId = null;
  }

  function applyTheme(themeId) {
    try {
      const theme = themeManager.applyTheme(themeId);
      themeSelect.value = theme.id;
    } catch (error) {
      console.error("Unable to apply Loop Fence theme", error);
      themeSelect.value = document.documentElement.dataset.theme || DEFAULT_THEME_ID;
      showToast(error.message || "無法切換主題。");
    }
  }

  function setupThemes() {
    const themes = themeManager.listThemes();
    themes.sort((a, b) => Number(b.id === DEFAULT_THEME_ID) - Number(a.id === DEFAULT_THEME_ID));
    for (const theme of themes) {
      const option = document.createElement("option");
      option.value = theme.id;
      option.textContent = theme.name;
      themeSelect.append(option);
    }
    const savedTheme = themeManager.getSavedThemeId();
    const selected = themes.some(theme => theme.id === savedTheme)
      ? savedTheme
      : DEFAULT_THEME_ID;
    applyTheme(selected);
    themeSelect.addEventListener("change", () => applyTheme(themeSelect.value));
  }

  function setTool(tool) {
    state.tool = tool;
    $("#lineTool").classList.toggle("selected", tool === "line");
    $("#crossTool").classList.toggle("selected", tool === "cross");
    $("#lineTool").setAttribute("aria-pressed", String(tool === "line"));
    $("#crossTool").setAttribute("aria-pressed", String(tool === "cross"));
    renderBoard();
  }

  function currentCellSize() {
    return BOARD_SPAN / state.puzzle.size;
  }

  function edgePath(edgeIndex) {
    const edge = state.puzzle.geom.edgeMeta[edgeIndex];
    const cell = currentCellSize();
    const x1 = PAD + edge.x1 * cell;
    const y1 = PAD + edge.y1 * cell;
    const x2 = PAD + edge.x2 * cell;
    const y2 = PAD + edge.y2 * cell;
    return `M${x1} ${y1}L${x2} ${y2}`;
  }

  function edgeCrossPath(edgeIndex) {
    const edge = state.puzzle.geom.edgeMeta[edgeIndex];
    const x = PAD + edge.mx * currentCellSize();
    const y = PAD + edge.my * currentCellSize();
    const arm = currentCellSize() * 0.1;
    return `M${x - arm} ${y - arm}L${x + arm} ${y + arm}M${x + arm} ${y - arm}L${x - arm} ${y + arm}`;
  }

  function getLineInfo() {
    const { geom, clues, size } = state.puzzle;
    const degree = new Uint8Array(geom.vertEdges.length);
    const edgeOn = new Uint8Array(geom.totalEdges);
    for (let edge = 0; edge < state.edges.length; edge++) {
      if (state.edges[edge] !== 1) continue;
      edgeOn[edge] = 1;
      const meta = geom.edgeMeta[edge];
      degree[meta.u]++;
      degree[meta.v]++;
    }

    const crosses = new Uint8Array(geom.totalEdges);
    if (state.autoCrossEnabled) {
      for (let cell = 0; cell < clues.length; cell++) {
        if (clues[cell] === null) continue;
        const edges = geom.cellEdges[cell];
        let on = 0;
        for (const edge of edges) on += edgeOn[edge];
        if (on === clues[cell]) {
          for (const edge of edges) if (state.edges[edge] === 0) crosses[edge] = 1;
        }
      }
      for (let vertex = 0; vertex < geom.vertEdges.length; vertex++) {
        if (degree[vertex] === 2) {
          for (const edge of geom.vertEdges[vertex]) {
            if (state.edges[edge] === 0) crosses[edge] = 1;
          }
        }
      }
    }
    state.autoCross = crosses;
    return { degree, edgeOn, crosses, size };
  }

  function renderBoard() {
    if (!state.puzzle) return;
    const { geom, clues, size } = state.puzzle;
    const cell = currentCellSize();
    const info = getLineInfo();
    const guideParts = [];
    for (let i = 0; i <= size; i++) {
      const coordinate = PAD + i * cell;
      guideParts.push(`<path class="grid-guide" d="M${PAD} ${coordinate}H${PAD + BOARD_SPAN}"/>`);
      guideParts.push(`<path class="grid-guide" d="M${coordinate} ${PAD}V${PAD + BOARD_SPAN}"/>`);
    }

    const edgeParts = [];
    for (let edge = 0; edge < state.edges.length; edge++) {
      if (state.edges[edge] === 1) {
        edgeParts.push(`<path class="edge-line${state.won ? " winning" : ""}" d="${edgePath(edge)}"/>`);
      } else if (state.edges[edge] === 2) {
        edgeParts.push(`<path class="cross-mark" d="${edgeCrossPath(edge)}"/>`);
      } else if (info.crosses[edge]) {
        edgeParts.push(`<path class="cross-mark auto" d="${edgeCrossPath(edge)}"/>`);
      }
    }
    if (state.hoverEdge !== null && state.edges[state.hoverEdge] === 0 && !state.gesture) {
      const previewClass = state.tool === "cross" ? "edge-hover cross-preview" : "edge-hover";
      edgeParts.push(`<path class="${previewClass}" d="${state.tool === "cross" ? edgeCrossPath(state.hoverEdge) : edgePath(state.hoverEdge)}"/>`);
    }
    if (state.hintPending && state.hintPending.kind === "hint") {
      for (const target of state.hintPending.targetEdges) {
        edgeParts.push(`<path class="${target.value === 2 ? "cross-mark" : "edge-line"} hint-good" d="${target.value === 2 ? edgeCrossPath(target.edge) : edgePath(target.edge)}"/>`);
      }
    }

    const clueParts = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const index = r * size + c;
        const clue = clues[index];
        if (clue === null) continue;
        let on = 0;
        let blocked = 0;
        for (const edge of geom.cellEdges[index]) {
          if (state.edges[edge] === 1) on++;
          else if (state.edges[edge] === 2) blocked++;
        }
        const isError = state.assist && (on > clue || 4 - blocked < clue);
        const isSatisfied = on === clue;
        const focused = state.hintPending && state.hintPending.source === "cell" && state.hintPending.index === index;
        const focusClass = focused ? (state.hintPending.kind === "conflict" ? " hint-conflict" : " hint-focus") : "";
        const className = `clue-text${isError ? " error" : isSatisfied ? " satisfied" : ""}${focusClass}`;
        const x = PAD + (c + 0.5) * cell;
        const y = PAD + (r + 0.5) * cell;
        clueParts.push(`<text class="${className}" x="${x}" y="${y}">${clue}</text>`);
      }
    }

    const dotParts = [];
    for (let vertex = 0; vertex < geom.vertEdges.length; vertex++) {
      const r = Math.floor(vertex / (size + 1));
      const c = vertex % (size + 1);
      const degree = info.degree[vertex];
      const focused = state.hintPending && state.hintPending.source === "vertex" && state.hintPending.index === vertex;
      const focusClass = focused ? (state.hintPending.kind === "conflict" ? " hint-conflict" : " hint-focus") : "";
      const className = `dot${state.assist && degree > 2 ? " error" : degree ? " active" : ""}${focusClass}`;
      const radius = Math.max(2.4, Math.min(4.2, cell * 0.075)) * (focused ? 1.7 : 1);
      dotParts.push(`<circle class="${className}" cx="${PAD + c * cell}" cy="${PAD + r * cell}" r="${radius}"/>`);
    }
    board.innerHTML =
      `<g aria-hidden="true">${guideParts.join("")}</g>` +
      `<g aria-hidden="true">${edgeParts.join("")}</g>` +
      `<g aria-hidden="true">${clueParts.join("")}</g>` +
      `<g aria-hidden="true">${dotParts.join("")}</g>`;
    board.setAttribute("aria-label", `${size} 乘 ${size} 數迴棋盤`);
    board.dataset.size = String(size);
    $(".board-stage").classList.toggle("hint-visible", Boolean(state.hintPending || (state.gesture && state.gesture.hintMessage)));
    $("#undoButton").disabled = state.undoStack.length === 0 || state.won;
    $("#hintButton").disabled = state.won;
    $("#hintButton").textContent = state.hintPending && state.hintPending.kind === "hint"
      ? "✨ 幫我填入"
      : "💡 提示";
    $("#clearButton").disabled = state.won;
    updatePuzzleStatus();
  }

  function updatePuzzleStatus() {
    const clueCount = state.puzzle.clues.filter(clue => clue !== null).length;
    $("#puzzleInfo").textContent = `${state.puzzle.size}×${state.puzzle.size}・${clueCount} 個線索`;
    statusMessage.textContent = state.won ? "完成！你畫出唯一的封閉迴路。" :
      state.hintPending ? state.hintPending.message :
        state.gesture && state.gesture.hintMessage ? state.gesture.hintMessage : "依數字線索連成單一封閉迴路";
  }

  function generateNewGame(size) {
    stopTimer();
    state.puzzle = null;
    $("#loading").hidden = false;
    statusMessage.textContent = "正在產生並驗證唯一解題目…";
    setTimeout(() => {
      try {
        const puzzle = engine.generatePuzzle(size);
        state.puzzle = puzzle;
        state.edges = new Uint8Array(puzzle.geom.totalEdges);
        state.autoCross = new Uint8Array(puzzle.geom.totalEdges);
        state.won = false;
        state.startedAtMs = null;
        state.startedAtIso = null;
        state.elapsedSeconds = 0;
        state.hintsUsed = 0;
        state.undoStack = [];
        state.gesture = null;
        state.hintPending = null;
        state.hoverEdge = null;
        $("#timer").textContent = "00:00";
        $("#loading").hidden = true;
        updatePuzzleStatus();
        renderBoard();
      } catch (error) {
        console.error("Unable to generate a unique Loop Fence puzzle", error);
        $("#loading").hidden = true;
        statusMessage.textContent = "出題驗證失敗";
        showToast(error.message || "無法產生唯一解題目，請再試一次。");
      }
    }, 0);
  }

  function mapPointer(event) {
    const rect = board.getBoundingClientRect();
    const svgX = (event.clientX - rect.left) * SVG_SIZE / rect.width;
    const svgY = (event.clientY - rect.top) * SVG_SIZE / rect.height;
    const cell = currentCellSize();
    return {
      x: (svgX - PAD) / cell,
      y: (svgY - PAD) / cell
    };
  }

  function gesturePoint(event) {
    const point = mapPointer(event);
    const limit = state.puzzle.size + 0.5;
    return {
      x: Math.max(-0.5, Math.min(limit, point.x)),
      y: Math.max(-0.5, Math.min(limit, point.y))
    };
  }

  function nearestVertex(point) {
    const row = Math.round(point.y);
    const col = Math.round(point.x);
    const dx = point.x - col;
    const dy = point.y - row;
    return {
      row,
      col,
      distance: Math.hypot(dx, dy),
      index: row * (state.puzzle.size + 1) + col
    };
  }

  function distanceToSegment(point, edge) {
    const dx = edge.x2 - edge.x1;
    const dy = edge.y2 - edge.y1;
    const lengthSq = dx * dx + dy * dy;
    const projection = Math.max(0, Math.min(1,
      ((point.x - edge.x1) * dx + (point.y - edge.y1) * dy) / lengthSq));
    return Math.hypot(point.x - (edge.x1 + projection * dx), point.y - (edge.y1 + projection * dy));
  }

  function nearestEdge(point, byMidpoint) {
    let best = -1;
    let bestDistance = Infinity;
    for (let edge = 0; edge < state.puzzle.geom.edgeMeta.length; edge++) {
      const meta = state.puzzle.geom.edgeMeta[edge];
      const distance = byMidpoint
        ? Math.hypot(point.x - meta.mx, point.y - meta.my)
        : distanceToSegment(point, meta);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = edge;
      }
    }
    return { edge: best, distance: bestDistance };
  }

  function edgeBetweenVertices(first, second) {
    for (const edge of state.puzzle.geom.vertEdges[first]) {
      const meta = state.puzzle.geom.edgeMeta[edge];
      if ((meta.u === first && meta.v === second) || (meta.u === second && meta.v === first)) return edge;
    }
    return -1;
  }

  function applyGestureEdge(edge) {
    const gesture = state.gesture;
    if (edge < 0 || gesture.visited.has(edge)) return;
    gesture.visited.add(edge);
    if (gesture.action === null) {
      const oldValue = state.edges[edge];
      gesture.action = gesture.tool === "cross"
        ? (oldValue === 2 ? 0 : 2)
        : (oldValue === 1 ? 0 : 1);
    }
    if (state.edges[edge] === gesture.action) return;
    state.edges[edge] = gesture.action;
    gesture.changed = true;
    state.hintPending = null;
    startTimer();
    renderBoard();
  }

  function commitGesture() {
    const gesture = state.gesture;
    if (!gesture) return;
    if (gesture.changed) {
      state.undoStack.push(gesture.snapshot);
      if (state.undoStack.length > 80) state.undoStack.shift();
      checkWin();
    }
    state.gesture = null;
    renderBoard();
  }

  function rollbackGesture(event) {
    if (!state.gesture || state.gesture.pointerId !== event.pointerId) return;
    state.edges.set(state.gesture.snapshot);
    state.gesture = null;
    renderBoard();
  }

  function handlePointerDown(event) {
    if (!state.puzzle || state.won || state.gesture || event.isPrimary === false) return;
    const tool = event.pointerType === "mouse" && event.button === 2 ? "cross" : state.tool;
    event.preventDefault();
    board.setPointerCapture(event.pointerId);
    state.gesture = {
      pointerId: event.pointerId,
      tool,
      snapshot: state.edges.slice(),
      action: null,
      visited: new Set(),
      lastDot: null,
      lastPoint: gesturePoint(event),
      hintMessage: state.hintPending ? state.hintPending.message : null,
      changed: false
    };
    const point = state.gesture.lastPoint;
    const dot = nearestVertex(point);
    if (dot.row >= 0 && dot.col >= 0 && dot.row <= state.puzzle.size &&
        dot.col <= state.puzzle.size && dot.distance < 0.24) {
      state.gesture.lastDot = dot.index;
    } else {
      const hit = nearestEdge(point, false);
      if (hit.distance < 0.42) applyGestureEdge(hit.edge);
    }
  }

  function scanGesturePoint(point) {
    const gesture = state.gesture;
    const dot = nearestVertex(point);
    if (dot.row >= 0 && dot.col >= 0 && dot.row <= state.puzzle.size &&
        dot.col <= state.puzzle.size && dot.distance < 0.33) {
      if (gesture.lastDot !== null && gesture.lastDot !== dot.index) {
        const previousRow = Math.floor(gesture.lastDot / (state.puzzle.size + 1));
        const previousCol = gesture.lastDot % (state.puzzle.size + 1);
        if (Math.abs(previousRow - dot.row) + Math.abs(previousCol - dot.col) === 1) {
          applyGestureEdge(edgeBetweenVertices(gesture.lastDot, dot.index));
        }
      }
      gesture.lastDot = dot.index;
    }
    const hit = nearestEdge(point, true);
    if (hit.distance < 0.27) applyGestureEdge(hit.edge);
  }

  function scanGestureTo(point) {
    const start = state.gesture.lastPoint;
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    const steps = Math.ceil(Math.hypot(dx, dy) / 0.2);
    for (let step = 1; step <= steps; step++) {
      scanGesturePoint({ x: start.x + dx * step / steps, y: start.y + dy * step / steps });
    }
    state.gesture.lastPoint = point;
  }

  function handlePointerMove(event) {
    if (!state.puzzle) return;
    if (state.gesture && state.gesture.pointerId === event.pointerId) {
      if (typeof event.getCoalescedEvents === "function") {
        for (const sample of event.getCoalescedEvents()) {
          scanGestureTo(gesturePoint(sample));
        }
      }
      scanGestureTo(gesturePoint(event));
      return;
    }
    if (event.pointerType === "mouse") {
      const point = mapPointer(event);
      const hit = nearestEdge(point, false);
      const next = hit.distance < 0.35 ? hit.edge : null;
      if (next !== state.hoverEdge) {
        state.hoverEdge = next;
        renderBoard();
      }
    }
  }

  function handlePointerUp(event) {
    if (!state.gesture || state.gesture.pointerId !== event.pointerId) return;
    scanGestureTo(gesturePoint(event));
    commitGesture();
    if (board.hasPointerCapture(event.pointerId)) board.releasePointerCapture(event.pointerId);
  }

  function updateStats() {
    const runs = getAccountRuns();
    const durations = runs.map(record => record.elapsedSeconds).filter(value => Number.isFinite(value));
    const best = durations.length ? Math.min(...durations) : null;
    const average = durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : null;
    $("#winsStat").textContent = String(runs.length);
    $("#bestStat").textContent = best === null ? "—" : formatTime(best);
    $("#averageStat").textContent = average === null ? "—" : formatTime(average);
  }

  function saveWinRecord() {
    const accountId = activeAccountId();
    const finishedAt = new Date().toISOString();
    const record = {
      gameId: GAME_ID,
      accountId,
      puzzleId: state.puzzle.id,
      boardSize: state.puzzle.size,
      outcome: "won",
      elapsedSeconds: state.elapsedSeconds,
      hintsUsed: state.hintsUsed || 0,
      startedAt: state.startedAtIso || finishedAt,
      finishedAt
    };

    let localSaved = false;
    try {
      const store = readRuns();
      if (!Array.isArray(store.accounts[accountId])) store.accounts[accountId] = [];
      store.accounts[accountId].push(record);
      localStorage.setItem(RUNS_KEY, JSON.stringify(store));
      localSaved = true;
      if (window.ArcadeGameStore) {
        const accountRuns = store.accounts[accountId];
        const durations = accountRuns.map(run => run.elapsedSeconds);
        window.ArcadeGameStore.saveGameRecord(accountId, GAME_ID, {
          stats: {
            played: accountRuns.length,
            wins: accountRuns.length,
            bestSeconds: Math.min(...durations),
            averageSeconds: Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
          },
          recentRuns: accountRuns.slice(-50),
          lastResult: record
        });
        const saved = window.ArcadeGameStore.getGameRecord(accountId, GAME_ID);
        if (!saved || !saved.data || !saved.data.lastResult ||
            saved.data.lastResult.puzzleId !== record.puzzleId ||
            saved.data.lastResult.finishedAt !== record.finishedAt) {
          throw new Error("Unable to verify the shared game record");
        }
        window.ArcadeGameStore.emitGameEvent(accountId, {
          gameId: GAME_ID,
          event: "puzzle-won",
          data: { boardSize: record.boardSize, elapsedSeconds: record.elapsedSeconds }
        });
      }
      updateStats();
      return true;
    } catch (error) {
      console.error("Unable to persist Loop Fence run", error);
      showToast(localSaved
        ? "本局已完成，本機戰績已儲存，但共用戰績未能更新。"
        : "本局已完成，但戰績未能儲存。請檢查瀏覽器儲存空間。");
      return false;
    }
  }

  function checkWin() {
    if (!engine.createsSingleLoop(state.puzzle.geom, state.edges.map(value => value === 1 ? 1 : 0), state.puzzle.clues)) {
      return false;
    }
    state.won = true;
    updateTimer();
    stopTimer();
    updatePuzzleStatus();
    if (saveWinRecord()) showToast("完成！已確認所有線索與單一封閉迴路。");
    renderBoard();
    return true;
  }

  function undo() {
    if (state.won) return;
    const snapshot = state.undoStack.pop();
    if (!snapshot) return;
    state.edges.set(snapshot);
    state.hintPending = null;
    renderBoard();
  }

  function clearBoard() {
    if (!state.puzzle || state.won) return;
    if (!state.edges.some(value => value !== 0)) return;
    state.undoStack.push(state.edges.slice());
    if (state.undoStack.length > 80) state.undoStack.shift();
    state.edges.fill(0);
    state.hintPending = null;
    renderBoard();
    showToast("棋盤已清空，可使用復原返回。");
  }

  function confirmClearBoard() {
    if (!state.puzzle || state.won) return;
    openModal("確認清空棋盤", [
      "<p>確定要清空目前棋盤上的所有線段與 × 標記嗎？</p>",
      "<div class=\"modal-actions\">",
      "<button id=\"cancelClearButton\" type=\"button\">取消</button>",
      "<button id=\"confirmClearButton\" class=\"danger-button\" type=\"button\">確認清空</button>",
      "</div>"
    ].join(""));
    $("#cancelClearButton").addEventListener("click", closeModal);
    $("#confirmClearButton").addEventListener("click", () => {
      closeModal();
      clearBoard();
    });
    $("#cancelClearButton").focus();
  }

  function useHint() {
    if (!state.puzzle || state.won) return;
    if (state.hintPending) {
      const hint = state.hintPending;
      if (hint.kind === "conflict") return;
      state.undoStack.push(state.edges.slice());
      if (state.undoStack.length > 80) state.undoStack.shift();
      for (const target of hint.targetEdges) state.edges[target.edge] = target.value;
      state.hintPending = null;
      state.hintsUsed = (state.hintsUsed || 0) + 1;
      startTimer();
      renderBoard();
      showToast(`已套用 ${hint.targetEdges.length} 條提示標記，可使用復原返回。`);
      checkWin();
      return;
    }

    let hint = engine.findLogicalHint(state.puzzle.geom, state.puzzle.clues, state.edges);
    if (hint.kind === "none" || hint.kind === "inconclusive") {
      const { solution, uniqueNodes } = state.puzzle;
      const hasVerifiedSolution = Number.isInteger(uniqueNodes) && uniqueNodes > 0 &&
        solution && solution.length === state.edges.length;
      if (hasVerifiedSolution) {
        const contradictsSolution = state.edges.some((mark, edge) =>
          mark !== 0 && (mark === 1) !== Boolean(solution[edge]));
        if (contradictsSolution) {
          hint = { kind: "conflict", source: null };
        } else {
          const edge = state.edges.findIndex(mark => mark === 0);
          if (edge >= 0) {
            const value = solution[edge] ? 1 : 2;
            hint = {
              kind: "hint",
              source: "solution",
              edge,
              value,
              targetEdges: [{ edge, value }]
            };
          }
        }
      }
      if (hint.kind === "none") {
        showToast("目前無法用數字或頂點的基本規則推導下一步。");
        return;
      }
    }
    if (hint.kind === "inconclusive") {
      showToast("目前無法在運算限制內確認盤面是否有解，請稍後再試。");
      return;
    }

    const size = state.puzzle.size;
    let reason;
    if (hint.kind === "conflict" && hint.source === "cell") {
      const location = `第 ${Math.floor(hint.index / size) + 1} 列第 ${hint.index % size + 1} 格`;
      reason = hint.on > hint.clue
        ? `${location}是 ${hint.clue}，但已畫 ${hint.on} 條線，超過數字。`
        : `${location}是 ${hint.clue}，但已畫與未決的邊合計只有 ${hint.on + hint.unknown.length} 條。`;
      hint.message = `${reason} 請修正或復原後再使用提示。`;
      state.hintPending = hint;
      renderBoard();
      return;
    }
    if (hint.kind === "conflict" && hint.source === "vertex") {
      const location = `第 ${Math.floor(hint.index / (size + 1)) + 1} 排第 ${hint.index % (size + 1) + 1} 個頂點`;
      reason = hint.on > 2
        ? `${location}連接 ${hint.on} 條線，形成分岔。`
        : `${location}只有 1 條線且沒有未決邊，形成斷頭。`;
      hint.message = `${reason} 請修正或復原後再使用提示。`;
      state.hintPending = hint;
      renderBoard();
      return;
    }
    if (hint.kind === "conflict") {
      hint.message = "目前線段與數字線索無法同時成立，請修正或復原最近的操作。";
      state.hintPending = hint;
      renderBoard();
      return;
    }

    if (hint.source === "cell") {
      const location = `第 ${Math.floor(hint.index / size) + 1} 列第 ${hint.index % size + 1} 格`;
      reason = hint.value === 2
        ? `${location}是 ${hint.clue}，已有 ${hint.on} 條線；其餘 ${hint.unknown.length} 條未決邊都不能畫。`
        : `${location}是 ${hint.clue}，已有 ${hint.on} 條線，剩下 ${hint.unknown.length} 條未決邊都必須畫線。`;
    } else if (hint.source === "vertex") {
      const location = `第 ${Math.floor(hint.index / (size + 1)) + 1} 排第 ${hint.index % (size + 1) + 1} 個頂點`;
      if (hint.on === 2) {
        reason = `${location}已有 2 條線，不能再畫線，否則會分岔。`;
      } else if (hint.value === 1) {
        reason = `${location}已有 1 條線，只剩 1 邊未決；必須畫線才不會斷頭。`;
      } else {
        reason = `${location}沒有線且只剩 1 邊未決；不能畫線，否則會斷頭。`;
      }
    } else if (hint.source === "solution") {
      reason = hint.value === 1
        ? "進階提示：依這題的唯一解驗證，這一段必須畫線。"
        : "進階提示：依這題的唯一解驗證，這一段不屬於迴路，請標記 ×。";
    } else {
      reason = "目前畫線或 × 的組合無法形成符合所有線索的單一迴路。";
    }
    hint.reason = reason;
    hint.message = `${reason} 相關線段已高亮；再按「幫我填入」即可套用。`;
    state.hintPending = hint;
    renderBoard();
  }

  function openModal(title, html) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = html;
    $("#modalBackdrop").hidden = false;
    $("#modalClose").focus();
  }

  function closeModal() {
    $("#modalBackdrop").hidden = true;
  }

  function showRules() {
    openModal("數迴規則", [
      "<p>在格點上畫出一條連續、封閉且不分岔的圍籬。每個數字表示該格四周有幾段圍籬。</p>",
      "<ul>",
      "<li>點擊邊線即可畫線；切換「打 ×」模式可標記排除線段。</li>",
      "<li>按住並拖曳可連續操作；桌面滑鼠右鍵直接標記 ×。</li>",
      "<li>每個格點只能有 0 或 2 條圍籬相連，最後必須形成單一迴路。</li>",
      "<li>提示會先說明並標示位置，再按一次即可套用；可用復原還原。若盤面衝突，請先修正。</li>",
      "<li>基本規則無法推導時，提示會以本題的唯一解驗證一條線段。</li>",
      "</ul>"
    ].join(""));
  }

  function showStats() {
    const runs = getAccountRuns().slice().reverse();
    $("#modalTitle").textContent = "個人戰績紀錄";
    const body = $("#modalBody");
    body.replaceChildren();
    const summary = document.createElement("p");
    summary.textContent = runs.length
      ? `已完成 ${runs.length} 局；紀錄目前保存在此瀏覽器。`
      : "目前還沒有完成紀錄。完成一局後，戰績會依本機帳號保存。";
    body.append(summary);
    if (runs.length) {
      const list = document.createElement("ul");
      list.className = "run-list";
      for (const record of runs.slice(0, 20)) {
        const row = document.createElement("li");
        const details = document.createElement("span");
        const size = [5, 7, 10].includes(record.boardSize) ? record.boardSize : "—";
        const date = new Date(record.finishedAt);
        details.textContent = `${size}×${size}・${Number.isNaN(date.getTime()) ? "未知日期" : date.toLocaleDateString()}`;
        const duration = document.createElement("strong");
        duration.textContent = formatTime(record.elapsedSeconds);
        row.append(details, duration);
        list.append(row);
      }
      body.append(list);
    }
    $("#modalBackdrop").hidden = false;
    $("#modalClose").focus();
  }

  function setupControls() {
    $("#lineTool").addEventListener("click", () => setTool("line"));
    $("#crossTool").addEventListener("click", () => setTool("cross"));
    $("#undoButton").addEventListener("click", undo);
    $("#hintButton").addEventListener("click", useHint);
    $("#clearButton").addEventListener("click", confirmClearBoard);
    $("#newGameButton").addEventListener("click", () => generateNewGame(Number($("#difficulty").value)));
    $("#difficulty").addEventListener("change", event => generateNewGame(Number(event.target.value)));
    $("#assistToggle").addEventListener("change", event => {
      state.assist = event.target.checked;
      saveOptions();
      renderBoard();
    });
    $("#autoCrossToggle").addEventListener("change", event => {
      state.autoCrossEnabled = event.target.checked;
      saveOptions();
      renderBoard();
    });
    $("#rulesButton").addEventListener("click", showRules);
    $("#statsButton").addEventListener("click", showStats);
    $("#historyButton").addEventListener("click", showStats);
    $("#modalClose").addEventListener("click", closeModal);
    $("#modalBackdrop").addEventListener("click", event => {
      if (event.target === $("#modalBackdrop")) closeModal();
    });
    board.addEventListener("pointerdown", handlePointerDown);
    board.addEventListener("pointermove", handlePointerMove);
    board.addEventListener("pointerup", handlePointerUp);
    board.addEventListener("pointercancel", rollbackGesture);
    board.addEventListener("pointerleave", () => {
      if (!state.gesture && state.hoverEdge !== null) {
        state.hoverEdge = null;
        renderBoard();
      }
    });
    board.addEventListener("contextmenu", event => event.preventDefault());
    document.addEventListener("keydown", event => {
      if (!$("#modalBackdrop").hidden) {
        if (event.key === "Escape") closeModal();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey ||
          event.target.matches("input, select, textarea, button, [contenteditable='true']")) return;
      const key = event.key.toLowerCase();
      if (event.code === "Space") {
        event.preventDefault();
        setTool(state.tool === "line" ? "cross" : "line");
      } else if (key === "z") {
        event.preventDefault();
        undo();
      } else if (key === "h") {
        useHint();
      } else if (key === "r") {
        confirmClearBoard();
      } else if (key === "n") {
        generateNewGame(Number($("#difficulty").value));
      } else if (event.key === "Escape") {
        closeModal();
      }
    });
  }

  function initialize() {
    loadOptions();
    setupThemes();
    setupControls();
    updateStats();
    generateNewGame(Number($("#difficulty").value));
  }

  initialize();
})();

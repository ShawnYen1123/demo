"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const gameDir = path.join(__dirname, "../../src/assets/games/loop-fence");
const engineSource = fs.readFileSync(path.join(gameDir, "engine.js"), "utf8");
const appSource = fs.readFileSync(path.join(gameDir, "app.js"), "utf8");

function createGame(options = {}) {
  let now = 0;
  let timerId = 0;
  const timers = new Map();
  const elements = new Map();
  const storage = new Map();
  const performance = { now: () => now };

  function makeElement() {
    const listeners = {};
    const classes = new Set();
    return {
      listeners,
      dataset: {},
      style: { setProperty() {} },
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name),
        toggle(name, enabled) {
          if (enabled === undefined ? !classes.has(name) : enabled) classes.add(name);
          else classes.delete(name);
        }
      },
      value: "",
      textContent: "",
      innerHTML: "",
      hidden: false,
      disabled: false,
      checked: false,
      addEventListener(name, callback) { listeners[name] = callback; },
      setAttribute() {},
      append() {},
      focus() {},
      matches() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 600 }; },
      setPointerCapture() {},
      hasPointerCapture() { return false; },
      click() { if (!this.disabled && listeners.click) listeners.click({ target: this }); }
    };
  }

  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, makeElement());
    return elements.get(selector);
  }

  const document = {
    documentElement: { dataset: { theme: "equation-traffic-light" } },
    querySelector: element,
    createElement: makeElement,
    addEventListener() {}
  };
  element("#difficulty").value = "5";

  const engineContext = { performance, console };
  engineContext.globalThis = engineContext;
  vm.runInNewContext(engineSource, engineContext);
  const engine = engineContext.LoopFenceEngine;
  const geom = engine.createGeometry(5);
  const inside = new Uint8Array(25);
  inside[12] = 1;
  const solution = engine.boundaryEdges(geom, inside);
  const clues = Array(25).fill(null);
  if (!options.noClues) clues[0] = 0;
  const puzzle = options.uniquePuzzle
    ? engine.generatePuzzle(5)
    : { geom, size: 5, clues, solution, id: "test-puzzle" };
  engine.generatePuzzle = () => puzzle;
  if (options.noBasicHint) engine.findLogicalHint = () => ({ kind: "none" });

  const window = {
    LoopFenceEngine: engine,
    LoopFenceThemeManager: {
      listThemes: () => [{ id: "equation-traffic-light", name: "科技風" }],
      getSavedThemeId: () => null,
      applyTheme: id => ({ id })
    },
    ArcadeAccountStore: {
      LOCAL_ACCOUNT_ID: "local-player",
      getActiveAccountId: () => "local-player"
    },
    ArcadeGameStore: options.gameStore || null
  };
  const localStorage = {
    getItem: key => storage.has(key) ? storage.get(key) : null,
    setItem(key, value) {
      if (options.failRuns && key === "loop_fence_runs_v1") throw new Error("storage full");
      storage.set(key, value);
    }
  };
  const context = {
    window, document, localStorage, performance,
    navigator: {},
    console: { error() {} },
    setTimeout(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { return ++timerId; },
    clearInterval() {}
  };
  vm.runInNewContext(appSource, context);

  function advance(ms) {
    const target = now + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].callback();
    }
    now = target;
  }

  advance(0);
  return {
    element, storage, advance, puzzle,
    pointer(name, x, y, button = 0) {
      element("#board").listeners[name]({
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button,
        clientX: 15 + x * 570 / 5,
        clientY: 15 + y * 570 / 5,
        preventDefault() {}
      });
    }
  };
}

function countClass(html, name) {
  return (html.match(new RegExp(`class="${name}(?:\\s|")`, "g")) || []).length;
}

test("fast line and right-click cross drags cover skipped edges and undo together", () => {
  for (const [button, className] of [[0, "edge-line"], [2, "cross-mark"]]) {
    const game = createGame();
    game.element("#autoCrossToggle").checked = false;
    game.element("#autoCrossToggle").listeners.change({ target: game.element("#autoCrossToggle") });
    game.pointer("pointerdown", 0.5, 0, button);
    game.pointer("pointermove", 3.5, 0, button);
    game.pointer("pointerup", 3.5, 0, button);
    assert.equal(countClass(game.element("#board").innerHTML, className), 4);
    game.element("#undoButton").click();
    assert.equal(countClass(game.element("#board").innerHTML, className), 0);
  }
});

test("fast drag can turn at a vertex without skipping edges", () => {
  const game = createGame();
  game.pointer("pointerdown", 0, 0);
  game.pointer("pointermove", 3, 0);
  game.pointer("pointermove", 3, 2);
  game.pointer("pointerup", 3, 2);
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), 5);
});

test("clearing the board requires confirmation and can be cancelled", () => {
  const game = createGame();
  game.pointer("pointerdown", 0.5, 0);
  game.pointer("pointerup", 0.5, 0);
  const initialLines = countClass(game.element("#board").innerHTML, "edge-line");
  assert.equal(initialLines, 1);

  game.element("#clearButton").click();
  assert.equal(game.element("#modalBackdrop").hidden, false);
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), initialLines);
  game.element("#cancelClearButton").click();
  assert.equal(game.element("#modalBackdrop").hidden, true);
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), initialLines);

  game.element("#clearButton").click();
  game.element("#confirmClearButton").click();
  assert.equal(game.element("#modalBackdrop").hidden, true);
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), 0);
});

test("clearing an empty board still asks for confirmation", () => {
  const game = createGame();
  game.element("#clearButton").click();
  assert.equal(game.element("#modalBackdrop").hidden, false);
  game.element("#cancelClearButton").click();
  assert.equal(game.element("#modalBackdrop").hidden, true);
});

test("pointer release processes a final movement without a move event", () => {
  const game = createGame();
  game.pointer("pointerdown", 0.5, 0);
  game.pointer("pointerup", 3.5, 0);
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), 4);
});

test("hint explains and highlights a deduction, then applies the full group with one undo", () => {
  const game = createGame();
  game.element("#autoCrossToggle").checked = false;
  game.element("#autoCrossToggle").listeners.change({ target: game.element("#autoCrossToggle") });
  game.element("#hintButton").click();
  assert.match(game.element("#statusMessage").textContent, /第 1 列第 1 格是 0/);
  assert.match(game.element("#hintButton").textContent, /幫我填入/);
  assert.match(game.element("#board").innerHTML, /clue-text[^"]*hint-focus/);
  assert.match(game.element("#board").innerHTML, /hint-good/);
  assert.equal(countClass(game.element("#board").innerHTML, "cross-mark"), 4);
  game.element("#hintButton").click();
  assert.doesNotMatch(game.element("#board").innerHTML, /hint-good/);
  assert.equal(countClass(game.element("#board").innerHTML, "cross-mark"), 4);
  game.element("#undoButton").click();
  assert.equal(countClass(game.element("#board").innerHTML, "cross-mark"), 0);
  assert.match(game.element("#statusMessage").textContent, /依數字線索/);
});

test("hint reports a conflicting clue instead of applying an inference", () => {
  const game = createGame();
  game.pointer("pointerdown", 0.5, 0);
  game.pointer("pointerup", 0.5, 0);
  game.element("#hintButton").click();
  assert.match(game.element("#statusMessage").textContent, /超過數字/);
  assert.match(game.element("#board").innerHTML, /hint-conflict/);
  game.element("#hintButton").click();
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), 1);
  game.element("#undoButton").click();
  assert.doesNotMatch(game.element("#board").innerHTML, /hint-conflict/);
});

test("the hint layout stays stable during a drag that dismisses it", () => {
  const game = createGame();
  game.element("#hintButton").click();
  const message = game.element("#statusMessage").textContent;
  game.pointer("pointerdown", 1.5, 0);
  assert.equal(game.element("#statusMessage").textContent, message);
  assert.equal(game.element(".board-stage").classList.contains("hint-visible"), true);
  game.pointer("pointerup", 1.5, 0);
  assert.match(game.element("#statusMessage").textContent, /依數字線索/);
  assert.equal(game.element(".board-stage").classList.contains("hint-visible"), false);
});

test("hint does not reveal the stored solution when no basic deduction exists", () => {
  const game = createGame({ noClues: true });
  game.element("#hintButton").click();
  assert.match(game.element("#toast").textContent, /無法用數字或頂點/);
  assert.doesNotMatch(game.element("#board").innerHTML, /hint-good|hint-focus/);
  assert.equal(countClass(game.element("#board").innerHTML, "edge-line"), 0);
});

test("hint uses a verified unique solution when basic deductions stall", () => {
  const game = createGame({ uniquePuzzle: true, noBasicHint: true });
  game.element("#hintButton").click();
  assert.match(game.element("#statusMessage").textContent, /依這題的唯一解驗證/);
  assert.match(game.element("#board").innerHTML, /hint-good/);
  assert.match(game.element("#hintButton").textContent, /幫我填入/);

  game.element("#hintButton").click();
  const expectedMark = game.puzzle.solution[0] ? "edge-line" : "cross-mark";
  assert.equal(countClass(game.element("#board").innerHTML, expectedMark), 1);
});

function finishGame(game) {
  for (const [x, y] of [[2.5, 2], [3, 2.5], [2.5, 3], [2, 2.5]]) {
    game.pointer("pointerdown", x, y);
    game.pointer("pointerup", x, y);
  }
}

test("a local storage failure remains visible after winning", () => {
  const game = createGame({ failRuns: true });
  finishGame(game);
  assert.match(game.element("#statusMessage").textContent, /完成/);
  assert.match(game.element("#toast").textContent, /戰績未能儲存/);
  assert.equal(game.storage.has("loop_fence_runs_v1"), false);
});

test("a silent shared storage failure reports the partial save", () => {
  const game = createGame({
    gameStore: {
      saveGameRecord() {},
      getGameRecord() { return null; },
      emitGameEvent() { throw new Error("event must not be emitted"); }
    }
  });
  finishGame(game);
  assert.equal(game.storage.has("loop_fence_runs_v1"), true);
  assert.match(game.element("#toast").textContent, /本機戰績已儲存，但共用戰績未能更新/);
});

test("successful local and shared saves still show the win message", () => {
  let saved;
  const game = createGame({
    gameStore: {
      saveGameRecord(accountId, gameId, data) { saved = { accountId, gameId, data }; },
      getGameRecord() { return saved; },
      emitGameEvent() {}
    }
  });
  finishGame(game);
  assert.equal(game.storage.has("loop_fence_runs_v1"), true);
  assert.match(game.element("#toast").textContent, /完成！已確認/);
});

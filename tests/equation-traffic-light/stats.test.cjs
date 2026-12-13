"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../../src/assets/games/equation-traffic-light/index.html"), "utf8");
const script = html.match(/<script>\s*(\(\(\) => \{[\s\S]*?)<\/script>/)[1];
const beforeBindings = script.slice(0, script.indexOf('    $("#keyboard").addEventListener'));
const ACCOUNT_STATS_KEY = "etl_stats_by_account_v1";
const LEGACY_STATS_KEY = "etl_stats";
const LOCAL_ACCOUNT_ID = "local";

function createGame(initialStats, options = {}) {
  const storage = new Map();
  if (initialStats) {
    if (options.legacyStats) {
      storage.set(LEGACY_STATS_KEY, JSON.stringify(initialStats));
    } else {
      storage.set(ACCOUNT_STATS_KEY, JSON.stringify({
        schemaVersion: 1,
        accounts: { [LOCAL_ACCOUNT_ID]: { stats: initialStats } }
      }));
    }
  }
  const elements = new Map();
  let savedRecord;
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) {
        elements.set(selector, {
          textContent: "", innerHTML: "", className: "", dataset: {},
          classList: { add() {}, remove() {}, toggle() {} }
        });
      }
      return elements.get(selector);
    },
    querySelectorAll() { return []; }
  };
  const context = {
    document,
    localStorage: {
      getItem: key => storage.get(key) || null,
      setItem(key, value) {
        if (options.failSave) throw new Error("storage full");
        storage.set(key, value);
      }
    },
    window: {
      addEventListener() {},
      ArcadeAccountStore: { getActiveAccountId: () => "local", LOCAL_ACCOUNT_ID: "local" },
      ArcadeGameStore: {
        saveGameRecord(account, game, record) { savedRecord = JSON.parse(JSON.stringify(record)); },
        emitGameEvent() {}
      }
    },
    console: { error() {} }, clearInterval() {}, clearTimeout() {}, setTimeout() {}
  };
  vm.runInNewContext(`${beforeBindings}
    globalThis.game = { state, endGame, renderStats };
  })();`, context);

  function finish(won, seconds, combination = {}, rounds = 1) {
    Object.assign(context.game.state, {
      elapsed: seconds,
      history: Array.from({ length: rounds }, () => ({ guess: "1+2+3=006", status: Array(9).fill("green") })),
      statsContext: { difficulty: "standard", mode: "show", attempts: "6", ...combination }
    });
    context.game.endGame(won);
  }
  return {
    ...context.game, finish, storage, document,
    saved: () => JSON.parse(storage.get(ACCOUNT_STATS_KEY)).accounts[LOCAL_ACCOUNT_ID].stats,
    accountStore: () => JSON.parse(storage.get(ACCOUNT_STATS_KEY)),
    gameRecord: () => savedRecord
  };
}

function bucket(stats, difficulty = "standard", mode = "show", attempts = "6") {
  return stats.byDifficulty[difficulty].byMode[mode].byAttempts[attempts];
}

function createKeyboardHandler() {
  const marker = 'document.addEventListener("keydown",e=>{';
  const start = script.indexOf(marker);
  const bodyStart = start + marker.length;
  const bodyEnd = script.indexOf("\n    });", bodyStart);
  assert.notEqual(start, -1);
  assert.notEqual(bodyEnd, -1);
  let backspaceCalls = 0;
  const handler = new Function(
    "e", "document", "$", "inputKey", "submit", "backspace", "syncBoard", "state",
    script.slice(bodyStart, bodyEnd)
  );
  return (key, target, accountDialogOpen = false) => {
    let defaultPrevented = false;
    handler(
      {
        key, target, ctrlKey: false, metaKey: false, altKey: false,
        preventDefault() { defaultPrevented = true; }
      },
      {
        querySelector(selector) {
          return selector === ".arcade-account-dialog[open]" && accountDialogOpen ? {} : null;
        }
      },
      () => null, () => {}, () => {}, () => { backspaceCalls++; }, () => {}, { cursor: 0 }
    );
    return { defaultPrevented, backspaceCalls };
  };
}

test("does not intercept account text editing while preserving game keyboard controls", () => {
  const handleKey = createKeyboardHandler();
  const textField = { closest: () => ({}) };
  assert.deepEqual(handleKey("Backspace", textField), { defaultPrevented: false, backspaceCalls: 0 });
  assert.deepEqual(handleKey("a", textField), { defaultPrevented: false, backspaceCalls: 0 });
  assert.deepEqual(handleKey("Backspace", { closest: () => null }, true), {
    defaultPrevented: false, backspaceCalls: 0
  });
  assert.deepEqual(handleKey("Backspace", { closest: () => null }), {
    defaultPrevented: true, backspaceCalls: 1
  });
});

test("migrates existing statistics and displays an empty best time", () => {
  const legacy = {
    schemaVersion: 3, played: 5, wins: 3,
    byDifficulty: { standard: { byMode: { show: { byAttempts: {
      "6": { played: 5, wins: 3, dist: { "3": 3 } }
    } } } } }
  };
  const game = createGame(legacy, { legacyStats: true });
  game.renderStats();
  assert.match(game.document.querySelector("#statsBody").innerHTML, /最快 --:--/);
  assert.match(game.document.querySelector("#statsBody").innerHTML, /最少 3 回合/);
  assert.match(game.document.querySelector("#statsBody").innerHTML, /最少 -- 回合/);
  game.finish(false, 20);
  const saved = game.saved();
  assert.equal(saved.schemaVersion, 4);
  assert.equal(game.accountStore().schemaVersion, 1);
  assert.ok(game.accountStore().accounts[LOCAL_ACCOUNT_ID]);
  assert.equal(JSON.parse(game.storage.get(LEGACY_STATS_KEY)).schemaVersion, 3);
  assert.equal(bucket(saved).bestTimeSeconds, null);
  assert.equal(bucket(saved).played, 6);
  assert.equal(bucket(saved).wins, 3);
  assert.equal(bucket(saved).dist["3"], 3);
});

test("keeps each combination's fastest successful time across reloads", () => {
  const game = createGame();
  game.finish(true, 155);
  assert.equal(bucket(game.saved()).bestTimeSeconds, 155);
  assert.match(game.document.querySelector("#endTitle").textContent, /最快時間新紀錄/);
  assert.match(game.document.querySelector("#endTitle").textContent, /最少回合新紀錄/);
  assert.equal(bucket(game.gameRecord().stats).bestTimeSeconds, 155);

  game.finish(true, 180);
  assert.equal(bucket(game.saved()).bestTimeSeconds, 155);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /新紀錄/);
  game.finish(true, 155);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /新紀錄/);
  game.finish(false, 10);
  assert.equal(bucket(game.saved()).bestTimeSeconds, 155);
  game.finish(true, 100, { mode: "strict", attempts: "unlimited" });
  assert.equal(bucket(game.saved(), "standard", "strict", "unlimited").bestTimeSeconds, 100);
  game.finish(true, 0);

  const reloaded = createGame(game.saved());
  reloaded.renderStats();
  assert.match(reloaded.document.querySelector("#statsBody").innerHTML, /最快 00:00/);
  assert.match(reloaded.document.querySelector("#statsBody").innerHTML, /最快 01:40/);
  reloaded.finish(true, 1);
  assert.equal(bucket(reloaded.saved()).bestTimeSeconds, 0);
  assert.equal(bucket(reloaded.saved(), "standard", "strict", "unlimited").bestTimeSeconds, 100);
});

test("compares rounds against historical wins independently of time and combination", () => {
  const legacy = {
    byDifficulty: { standard: { byMode: { show: { byAttempts: {
      "6": { played: 3, wins: 3, dist: { "4": 2, "6": 1 }, bestTimeSeconds: 30 }
    } } } } }
  };
  const game = createGame(legacy);
  game.finish(false, 40, {}, 2);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /新紀錄/);
  game.finish(true, 40, {}, 4);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /新紀錄/);
  game.finish(true, 40, {}, 3);
  assert.match(game.document.querySelector("#endTitle").textContent, /最少回合新紀錄/);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /最快時間新紀錄/);
  game.finish(true, 20, {}, 5);
  assert.match(game.document.querySelector("#endTitle").textContent, /最快時間新紀錄/);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /最少回合新紀錄/);
  game.finish(true, 50, { mode: "strict" }, 5);
  assert.match(game.document.querySelector("#endTitle").textContent, /最少回合新紀錄/);

  const reloaded = createGame(game.saved());
  reloaded.renderStats();
  assert.match(reloaded.document.querySelector("#statsBody").innerHTML, /最少 3 回合/);
  assert.match(reloaded.document.querySelector("#statsBody").innerHTML, /最少 5 回合/);
});

test("warns when a new record cannot be saved", () => {
  const game = createGame(null, { failSave: true });
  game.finish(true, 20);
  assert.match(game.document.querySelector("#toast").textContent, /儲存戰績失敗/);
  assert.doesNotMatch(game.document.querySelector("#endTitle").textContent, /新紀錄/);
});

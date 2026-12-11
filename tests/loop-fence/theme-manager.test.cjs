"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("signal-light theme replaces the retired theme and can be saved and applied", () => {
  const properties = new Map();
  const saved = new Map();
  const meta = { setAttribute: (name, value) => properties.set(`meta:${name}`, value) };
  const root = {
    dataset: {},
    style: { setProperty: (name, value) => properties.set(name, value) }
  };
  const context = {
    document: {
      documentElement: root,
      querySelector: () => meta
    },
    localStorage: {
      getItem: key => saved.get(key) || null,
      setItem: (key, value) => saved.set(key, value)
    }
  };
  context.globalThis = context;
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/assets/games/loop-fence/theme-manager.js"), "utf8"),
    context
  );
  const manager = context.LoopFenceThemeManager;
  const ids = Array.from(manager.listThemes(), theme => theme.id);
  assert.ok(ids.includes("equation-traffic-light"));
  assert.ok(!ids.includes("devils-gold"));
  assert.equal(manager.listThemes().find(theme => theme.id === "equation-traffic-light").name, "科技風");

  manager.applyTheme("equation-traffic-light");
  assert.equal(root.dataset.theme, "equation-traffic-light");
  assert.equal(properties.get("--bg-panel"), "#111622");
  assert.equal(properties.get("meta:content"), "#0b0f17");
  assert.equal(manager.getSavedThemeId(), "equation-traffic-light");
});

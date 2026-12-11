(function (root) {
  "use strict";

  const storageKey = "loop_fence_theme_v1";
  const requiredTokens = [
    "--bg-app", "--bg-panel", "--bg-control", "--bg-control-hover",
    "--border-subtle", "--border-strong", "--text-primary", "--text-muted",
    "--board-bg", "--board-radius", "--board-shadow", "--grid-guide-color",
    "--grid-guide-dash", "--dot-color", "--dot-active-color", "--dot-error-color",
    "--clue-color", "--clue-satisfied-color", "--clue-error-color",
    "--fence-color", "--fence-glow", "--fence-win-color", "--fence-linecap",
    "--cross-color", "--cross-auto-color", "--accent-info", "--accent-warn",
    "--accent-error", "--font-ui", "--font-clue", "--overlay-modal"
  ];

  const themes = new Map();

  function registerTheme(config) {
    if (!config || typeof config.id !== "string" || !config.id ||
        typeof config.name !== "string" || !config.tokens) {
      throw new TypeError("Theme requires an id, name, and token map");
    }
    for (const token of requiredTokens) {
      if (typeof config.tokens[token] !== "string" || !config.tokens[token].trim()) {
        throw new TypeError(`Theme "${config.id}" is missing ${token}`);
      }
    }
    themes.set(config.id, Object.freeze({
      id: config.id,
      name: config.name,
      isDark: Boolean(config.isDark),
      tokens: Object.freeze({ ...config.tokens })
    }));
  }

  function listThemes() {
    return Array.from(themes.values());
  }

  function getSavedThemeId() {
    try {
      return localStorage.getItem(storageKey);
    } catch (error) {
      return null;
    }
  }

  function applyTheme(themeId) {
    const theme = themes.get(themeId);
    if (!theme) throw new RangeError(`Unknown Loop Fence theme: ${themeId}`);

    const rootElement = document.documentElement;
    rootElement.dataset.theme = theme.id;
    for (const [token, value] of Object.entries(theme.tokens)) {
      rootElement.style.setProperty(token, value);
    }

    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor && theme.tokens["--meta-theme-color"]) {
      themeColor.setAttribute("content", theme.tokens["--meta-theme-color"]);
    }

    try {
      localStorage.setItem(storageKey, theme.id);
    } catch (error) {
      throw new Error("主題已切換，但瀏覽器無法儲存偏好設定。");
    }
    return theme;
  }

  registerTheme({
    id: "obsidian-emerald",
    name: "黑曜石翡翠",
    isDark: true,
    tokens: {
      "--bg-app": "radial-gradient(circle at 50% 0%, #14251f 0, #071311 58%)",
      "--bg-panel": "#101c19",
      "--bg-control": "#182622",
      "--bg-control-hover": "#22352e",
      "--border-subtle": "#293d35",
      "--border-strong": "#4a7562",
      "--text-primary": "#e7f2eb",
      "--text-muted": "#9ab2a5",
      "--board-bg": "#0e1b17",
      "--board-radius": "18px",
      "--board-shadow": "0 18px 56px #0008, 0 0 26px #34d39912",
      "--grid-guide-color": "#53736555",
      "--grid-guide-dash": "3 5",
      "--dot-color": "#829b8e",
      "--dot-active-color": "#a7f3d0",
      "--dot-error-color": "#fb7185",
      "--clue-color": "#d7e8dd",
      "--clue-satisfied-color": "#698275",
      "--clue-error-color": "#fb7185",
      "--fence-color": "#34d399",
      "--fence-glow": "drop-shadow(0 0 5px #34d39999)",
      "--fence-win-color": "#facc15",
      "--fence-linecap": "round",
      "--cross-color": "#fb7185",
      "--cross-auto-color": "#638074",
      "--accent-info": "#67e8f9",
      "--accent-warn": "#facc15",
      "--accent-error": "#fb7185",
      "--font-ui": "\"Inter\", \"Noto Sans TC\", \"PingFang TC\", \"Microsoft JhengHei\", system-ui, sans-serif",
      "--font-clue": "Arial, sans-serif",
      "--meta-theme-color": "#071311",
      "--overlay-modal": "#0009"
    }
  });

  registerTheme({
    id: "parchment-ink",
    name: "羊皮紙墨水",
    isDark: false,
    tokens: {
      "--bg-app": "radial-gradient(circle at 50% 0%, #fffdf6 0, #e9dfc9 80%)",
      "--bg-panel": "#faf6eb",
      "--bg-control": "#f1ead9",
      "--bg-control-hover": "#e8dcc2",
      "--border-subtle": "#d6c9ac",
      "--border-strong": "#988363",
      "--text-primary": "#29271f",
      "--text-muted": "#776f5e",
      "--board-bg": "#f6f1e7",
      "--board-radius": "4px",
      "--board-shadow": "0 14px 36px #463c291c",
      "--grid-guide-color": "#786d5945",
      "--grid-guide-dash": "none",
      "--dot-color": "#766d5e",
      "--dot-active-color": "#334155",
      "--dot-error-color": "#c24132",
      "--clue-color": "#1e293b",
      "--clue-satisfied-color": "#879080",
      "--clue-error-color": "#b42318",
      "--fence-color": "#1e293b",
      "--fence-glow": "none",
      "--fence-win-color": "#a16207",
      "--fence-linecap": "square",
      "--cross-color": "#c24132",
      "--cross-auto-color": "#9b8d78",
      "--accent-info": "#166534",
      "--accent-warn": "#a16207",
      "--accent-error": "#b42318",
      "--font-ui": "\"Inter\", \"Noto Sans TC\", \"PingFang TC\", \"Microsoft JhengHei\", system-ui, sans-serif",
      "--font-clue": "Arial, sans-serif",
      "--meta-theme-color": "#f6f1e7",
      "--overlay-modal": "#3e352880"
    }
  });

  registerTheme({
    id: "equation-traffic-light",
    name: "科技風",
    isDark: true,
    tokens: {
      "--bg-app": "#0b0f17",
      "--bg-panel": "#111622",
      "--bg-control": "#1a2234",
      "--bg-control-hover": "#242f46",
      "--border-subtle": "rgba(255, 255, 255, 0.08)",
      "--border-strong": "#10b981",
      "--text-primary": "#f8fafc",
      "--text-muted": "#94a3b8",
      "--board-bg": "#111622",
      "--board-radius": "14px",
      "--board-shadow": "0 8px 24px rgba(0, 0, 0, 0.35)",
      "--grid-guide-color": "rgba(255, 255, 255, 0.1)",
      "--grid-guide-dash": "3 5",
      "--dot-color": "#475569",
      "--dot-active-color": "#cbd5e1",
      "--dot-error-color": "#f87171",
      "--clue-color": "#f8fafc",
      "--clue-satisfied-color": "#94a3b8",
      "--clue-error-color": "#f87171",
      "--fence-color": "#10b981",
      "--fence-glow": "drop-shadow(0 0 6px rgba(16, 185, 129, 0.45))",
      "--fence-win-color": "#facc15",
      "--fence-linecap": "round",
      "--cross-color": "#f87171",
      "--cross-auto-color": "#64748b",
      "--accent-info": "#34d399",
      "--accent-warn": "#facc15",
      "--accent-error": "#f87171",
      "--font-ui": "\"Inter\", \"Noto Sans TC\", \"PingFang TC\", \"Microsoft JhengHei\", system-ui, sans-serif",
      "--font-clue": "Arial, sans-serif",
      "--meta-theme-color": "#0b0f17",
      "--overlay-modal": "#0009"
    }
  });

  root.LoopFenceThemeManager = {
    registerTheme,
    listThemes,
    getSavedThemeId,
    applyTheme
  };
})(globalThis);

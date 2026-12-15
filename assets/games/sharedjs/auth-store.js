window.ArcadeAuth = (() => {
  "use strict";

  const CONFIG = window.ARCADE_SUPABASE_CONFIG || {};
  const ACCOUNT_PATTERN = /^[a-z0-9_]{3,20}$/;
  const USERNAME_MAX_LENGTH = 40;
  const DATA_TABLE = "account_data";
  const SYNC_BASE_KEY = "arcade_sync_base_v1";
  const GUEST_BACKUP_PREFIX = "arcade_guest_import_backup_v1:";
  const DATA_TYPES = ["loop-fence-runs", "game-records", "achievements", "etl-stats"];
  const GUEST_ID = window.ArcadeAccountStore.LOCAL_ACCOUNT_ID;

  class SyncConflictError extends Error {}

  let client = null;
  let currentUser = null;
  let readyPromise = null;
  let syncQueue = Promise.resolve();
  const listeners = new Set();

  function isConfigured() {
    return typeof CONFIG.url === "string" && CONFIG.url.startsWith("https://") &&
      typeof CONFIG.anonKey === "string" && CONFIG.anonKey.length > 0;
  }

  function normalizeAccountId(accountId) {
    const normalized = String(accountId || "").trim().toLowerCase();
    if (!ACCOUNT_PATTERN.test(normalized)) {
      throw new Error("帳號需為 3 至 20 碼英數字或底線。");
    }
    return normalized;
  }

  function toVirtualEmail(accountId) {
    return normalizeAccountId(accountId) + "@shawngame.local";
  }

  function notify() {
    listeners.forEach(listener => listener(getState()));
    window.dispatchEvent(new CustomEvent("arcade-auth-state", { detail: getState() }));
  }

  function getProfile(user) {
    const metadata = user && user.user_metadata ? user.user_metadata : {};
    return {
      id: user.id,
      accountId: metadata.account_id || "",
      displayName: metadata.username || metadata.display_name || metadata.account_id || "玩家",
      type: "authenticated",
      createdAt: user.created_at || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      gameRecords: {}
    };
  }

  function setCurrentUser(user) {
    currentUser = user || null;
    const accountId = currentUser ? currentUser.id : GUEST_ID;
    window.ArcadeAccountStore.setActiveAccountId(accountId);

    if (currentUser) {
      const store = window.ArcadeAccountStore.readAccounts();
      if (!store.accounts || typeof store.accounts !== "object") store.accounts = {};
      store.accounts[accountId] = getProfile(currentUser);
      window.ArcadeAccountStore.writeAccounts(store);
    }
    notify();
  }

  function getState() {
    const active = window.ArcadeAccountStore.getActiveAccount();
    return {
      configured: isConfigured(),
      ready: readyPromise !== null,
      user: currentUser,
      account: active
    };
  }

  function requireClient() {
    if (!client) throw new Error("雲端帳號尚未設定。請先填入 Supabase URL 與 anon key。");
    return client;
  }

  async function initialize() {
    if (!isConfigured()) {
      window.ArcadeAccountStore.setActiveAccountId(GUEST_ID);
      notify();
      return;
    }
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("無法載入 Supabase SDK，請檢查網路連線。");
    }

    client = window.supabase.createClient(CONFIG.url, CONFIG.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });

    client.auth.onAuthStateChange((_event, session) => {
      setCurrentUser(session ? session.user : null);
    });

    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    setCurrentUser(data.session ? data.session.user : null);
    if (data.session) {
      try {
        await hydrateFromCloud(data.session.user.id);
      } catch (error) {
        if (!(error instanceof SyncConflictError)) throw error;
        reportSyncError(error);
      }
    }
  }

  function ready() {
    if (!readyPromise) {
      readyPromise = initialize().catch(error => {
        console.error("Unable to initialize arcade account auth", error);
        window.dispatchEvent(new CustomEvent("arcade-auth-error", {
          detail: { message: "雲端帳號初始化失敗，請檢查 Supabase 設定。" }
        }));
        throw error;
      });
    }
    return readyPromise;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function readGuestData() {
    const readJson = key => {
      try {
        return JSON.parse(localStorage.getItem(key) || "null");
      } catch (error) {
        console.error("Unable to read guest account data", key, error);
        throw new Error("訪客資料格式有誤，無法安全轉移。");
      }
    };
    const loopRunsStore = readJson("loop_fence_runs_v1");
    const gameStore = readJson("atl_game_records_v1");
    const achievementStore = readJson("atl_achievements_v1");
    const accountStats = readAccountCache("etl-stats", GUEST_ID);
    const legacyStats = readJson("etl_stats");
    if (accountStats && legacyStats && !equalPayload(accountStats.stats, legacyStats)) {
      throw new SyncConflictError("找到兩份不同的訪客方程式統計，無法安全匯入；請先備份。");
    }

    return [
      {
        data_type: "loop-fence-runs",
        payload: loopRunsStore && loopRunsStore.accounts &&
          Array.isArray(loopRunsStore.accounts[GUEST_ID]) ? loopRunsStore.accounts[GUEST_ID] : []
      },
      {
        data_type: "game-records",
        payload: gameStore && gameStore.records && gameStore.records[GUEST_ID] &&
          typeof gameStore.records[GUEST_ID] === "object" ? gameStore.records[GUEST_ID] : {}
      },
      {
        data_type: "achievements",
        payload: achievementStore && achievementStore.accounts &&
          achievementStore.accounts[GUEST_ID] &&
          achievementStore.accounts[GUEST_ID].achievements &&
          typeof achievementStore.accounts[GUEST_ID].achievements === "object"
          ? achievementStore.accounts[GUEST_ID].achievements : {}
      },
      {
        data_type: "etl-stats",
        payload: accountStats || (legacyStats
          ? { stats: legacyStats, updatedAt: new Date(0).toISOString() } : null)
      }
    ].filter(item => item.payload !== null);
  }

  function mergeUniqueRuns(existing, incoming) {
    const byId = new Map();
    [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]
      .forEach(run => {
        const key = [run.gameId || "", run.puzzleId || "", run.finishedAt || ""].join("|");
        if (byId.has(key) && !equalPayload(byId.get(key), run)) {
          throw new SyncConflictError("數迴戰績識別碼重複但內容不同；本機及雲端資料均已保留，請先備份。");
        }
        byId.set(key, run);
      });
    if (byId.size > 2000) throw new SyncConflictError("數迴戰績超過同步上限，請先備份資料。");
    return Array.from(byId.values());
  }

  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    }
    return value;
  }

  function equalPayload(left, right) {
    return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
  }

  function mergePayload(dataType, existing, incoming) {
    if (existing === null) return incoming;
    if (incoming === null || equalPayload(existing, incoming)) return existing;
    if (dataType === "loop-fence-runs") return mergeUniqueRuns(existing, incoming);
    if (dataType === "achievements") {
      const merged = { ...existing };
      for (const [id, achievement] of Object.entries(incoming)) {
        if (merged[id] && !equalPayload(merged[id], achievement)) {
          throw new SyncConflictError("成就資料有衝突；本機及雲端資料均已保留，請先備份。");
        }
        merged[id] = achievement;
      }
      return merged;
    }
    if (dataType === "etl-stats" && existing.stats && incoming.stats &&
        equalPayload(existing.stats, incoming.stats)) return existing;
    if (dataType === "game-records") {
      const merged = { ...existing };
      for (const [gameId, record] of Object.entries(incoming)) {
        if (merged[gameId] && !equalPayload(merged[gameId], record)) {
          throw new SyncConflictError("遊戲戰績有衝突，無法安全合併；本機及雲端資料均已保留，請先備份。");
        }
        merged[gameId] = record;
      }
      return merged;
    }
    throw new SyncConflictError("方程式統計有衝突，無法安全合併；本機及雲端資料均已保留，請先備份。");
  }

  function assignOwner(dataType, payload, userId) {
    if (dataType === "loop-fence-runs") {
      return payload.map(run => ({ ...run, accountId: userId }));
    }
    if (dataType !== "game-records") return payload;
    return Object.fromEntries(Object.entries(payload).map(([gameId, record]) => {
      const data = record.data || {};
      return [gameId, {
        ...record,
        accountId: userId,
        data: {
          ...data,
          ...(data.lastResult ? { lastResult: { ...data.lastResult, accountId: userId } } : {}),
          ...(Array.isArray(data.recentRuns)
            ? { recentRuns: data.recentRuns.map(run => ({ ...run, accountId: userId })) }
            : {})
        }
      }];
    }));
  }

  function readAccountCache(dataType, accountId) {
    const keyByType = {
      "loop-fence-runs": "loop_fence_runs_v1",
      "game-records": "atl_game_records_v1",
      achievements: "atl_achievements_v1",
      "etl-stats": "etl_stats_by_account_v1"
    };
    try {
      const store = JSON.parse(localStorage.getItem(keyByType[dataType]) || "null") || {};
      if (dataType === "loop-fence-runs") {
        return store.accounts && store.accounts[accountId] || null;
      }
      if (dataType === "game-records") {
        return store.records && store.records[accountId] || null;
      }
      if (dataType === "etl-stats") {
        return store.accounts && store.accounts[accountId] || null;
      }
      return store.accounts && store.accounts[accountId] &&
        store.accounts[accountId].achievements || null;
    } catch (error) {
      console.error("Unable to read account data cache", dataType, error);
      throw new Error("本機帳號資料格式有誤，請先匯出備份再繼續。");
    }
  }

  function writeAccountCache(dataType, accountId, payload) {
    const keyByType = {
      "loop-fence-runs": "loop_fence_runs_v1",
      "game-records": "atl_game_records_v1",
      achievements: "atl_achievements_v1",
      "etl-stats": "etl_stats_by_account_v1"
    };
    let store;
    try {
      store = JSON.parse(localStorage.getItem(keyByType[dataType]) || "null") || {};
    } catch (error) {
      console.error("Unable to update account data cache", dataType, error);
      throw new Error("本機帳號資料格式有誤，無法寫入同步結果。");
    }
    if (dataType === "loop-fence-runs") {
      store.schemaVersion = 1;
      store.accounts = store.accounts || {};
      store.accounts[accountId] = payload;
    } else if (dataType === "game-records") {
      store.schemaVersion = 1;
      store.records = store.records || {};
      store.records[accountId] = payload;
    } else if (dataType === "etl-stats") {
      store.schemaVersion = 1;
      store.accounts = store.accounts || {};
      store.accounts[accountId] = payload;
    } else {
      store.schemaVersion = 1;
      store.accounts = store.accounts || {};
      store.accounts[accountId] = { achievements: payload };
    }
    localStorage.setItem(keyByType[dataType], JSON.stringify(store));
  }

  function clearGuestData() {
    [
      ["loop_fence_runs_v1", "accounts"],
      ["atl_game_records_v1", "records"],
      ["atl_achievements_v1", "accounts"],
      ["etl_stats_by_account_v1", "accounts"]
    ].forEach(([key, collectionName]) => {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const store = JSON.parse(raw);
      if (store[collectionName]) delete store[collectionName][GUEST_ID];
      localStorage.setItem(key, JSON.stringify(store));
    });
    localStorage.removeItem("etl_stats");
  }

  function backupGuestData(payloads) {
    const hasData = payloads.some(item =>
      Array.isArray(item.payload) ? item.payload.length > 0 : Object.keys(item.payload).length > 0
    );
    if (!hasData) return;
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const id = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const key = GUEST_BACKUP_PREFIX + id;
    if (localStorage.getItem(key) !== null) throw new Error("無法建立唯一的訪客備份，匯入已停止。");
    try {
      localStorage.setItem(key, JSON.stringify({
        createdAt: new Date().toISOString(),
        payloads,
        legacyStats: localStorage.getItem("etl_stats")
      }));
    } catch (error) {
      console.error("Unable to back up guest data", error);
      throw new Error("無法備份訪客資料，匯入已停止；請檢查本機儲存空間。");
    }
  }

  function readSyncBases() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_BASE_KEY) || "{}");
    } catch (error) {
      console.error("Unable to read sync baseline", error);
      throw new Error("同步基準資料格式有誤；本機資料仍保留，請先備份。");
    }
  }

  function resolvePayload(dataType, remote, local, base) {
    if (local === null) return remote;
    if (remote === null || equalPayload(remote, local)) return local;
    if (base !== undefined && equalPayload(remote, base)) return local;
    if (base !== undefined && equalPayload(local, base)) return remote;
    return mergePayload(dataType, remote, local);
  }

  async function reconcile(userId, guestPayloads) {
    const bases = readSyncBases();
    const accountBases = bases[userId] || {};
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!currentUser || currentUser.id !== userId) {
        throw new Error("帳號已變更，同步已停止；本機資料仍保留。");
      }
      const { data, error } = await requireClient()
        .from(DATA_TABLE).select("data_type,payload").eq("user_id", userId);
      if (error) throw error;
      const remote = new Map((data || []).map(row => [row.data_type, row.payload]));
      const guest = new Map((guestPayloads || []).map(item => [item.data_type, item.payload]));
      const snapshots = new Map(DATA_TYPES.map(type => [type, readAccountCache(type, userId)]));
      const rows = DATA_TYPES.map(type => {
        const cloud = remote.has(type) ? remote.get(type) : null;
        const local = snapshots.get(type);
        let payload = resolvePayload(type, cloud, local, accountBases[type]);
        if (guest.has(type)) {
          payload = mergePayload(type, payload, assignOwner(type, guest.get(type), userId));
        }
        return { data_type: type, expected: cloud, payload };
      });
      if (!currentUser || currentUser.id !== userId) {
        throw new Error("帳號已變更，同步已停止；本機資料仍保留。");
      }
      const result = await requireClient().rpc("sync_arcade_account_data", { p_items: rows });
      if (result.error) throw result.error;
      if (result.data === false) continue;
      if (result.data !== true) throw new Error("雲端同步未回傳確認結果；本機資料仍保留。");
      if (!currentUser || currentUser.id !== userId) {
        throw new Error("帳號已變更，同步結果未寫入本機；請重新同步。");
      }
      let localChanged = false;
      let divergentChange = false;
      for (const row of rows) {
        const snapshot = snapshots.get(row.data_type);
        const unchanged = equalPayload(readAccountCache(row.data_type, userId), snapshot);
        if (unchanged) {
          if (row.payload !== null) writeAccountCache(row.data_type, userId, row.payload);
          accountBases[row.data_type] = row.payload;
        } else {
          localChanged = true;
          if (equalPayload(row.payload, snapshot)) accountBases[row.data_type] = row.payload;
          else divergentChange = true;
        }
      }
      bases[userId] = accountBases;
      localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(bases));
      window.dispatchEvent(new CustomEvent("arcade-account-data-updated"));
      if (divergentChange || (guestPayloads && localChanged)) {
        throw new SyncConflictError("同步期間本機資料已變更；本機及雲端資料均已保留，請先備份後重新同步。");
      }
      return;
    }
    throw new Error("雲端資料持續變更，同步已停止；本機資料仍保留，請稍後重試。");
  }

  function enqueueSync(operation) {
    const sync = syncQueue.then(operation);
    syncQueue = sync.catch(() => {});
    return sync;
  }

  async function transferGuestData() {
    await ready();
    if (!currentUser) throw new Error("請先登入帳號，再匯入訪客戰績。");
    const userId = currentUser.id;
    return enqueueSync(async () => {
      const guestPayloads = readGuestData();
      backupGuestData(guestPayloads);
      await reconcile(userId, guestPayloads);
      if (!equalPayload(guestPayloads, readGuestData())) {
        throw new Error("匯入期間訪客資料已變更，原始資料已保留；請再次匯入。");
      }
      clearGuestData();
      return guestPayloads.reduce((sum, item) => {
        const payload = item.payload && item.payload.stats ? item.payload.stats : item.payload;
        return sum + (Array.isArray(payload) ? payload.length :
          payload && typeof payload === "object" ? Object.keys(payload).length : 0);
      }, 0);
    });
  }

  async function hydrateFromCloud(userId) {
    await enqueueSync(() => reconcile(userId, null));
  }

  async function syncCurrentAccountData() {
    await ready();
    if (!currentUser) return;
    const accountId = currentUser.id;
    await enqueueSync(() => reconcile(accountId, null));
  }

  async function register(accountId, password, username) {
    await ready();
    const normalizedAccountId = normalizeAccountId(accountId);
    const trimmedUsername = String(username || "").trim();
    if (!trimmedUsername || trimmedUsername.length > USERNAME_MAX_LENGTH) {
      throw new Error("暱稱需為 1 至 40 個字元。");
    }
    if (typeof password !== "string" || password.length < 6) {
      throw new Error("密碼至少需要 6 個字元。");
    }

    const { data, error } = await requireClient().auth.signUp({
      email: toVirtualEmail(normalizedAccountId),
      password,
      options: { data: { account_id: normalizedAccountId, username: trimmedUsername } }
    });
    if (error) {
      if (/already registered|already exists/i.test(error.message || "")) {
        throw new Error("無法建立帳號，請確認帳號是否已被使用。");
      }
      throw error;
    }
    if (!data.session || !data.user) {
      throw new Error("註冊已送出但尚未登入。請在 Supabase 關閉 Email 確認功能後再試。");
    }
    setCurrentUser(data.user);
    await transferGuestData();
    return data.user;
  }

  async function login(accountId, password) {
    await ready();
    const { data, error } = await requireClient().auth.signInWithPassword({
      email: toVirtualEmail(accountId),
      password
    });
    if (error) throw new Error("帳號或密碼錯誤。");
    setCurrentUser(data.user);
    await hydrateFromCloud(data.user.id);
    await syncCurrentAccountData();
    return data.user;
  }

  async function logout() {
    await ready();
    const { error } = await requireClient().auth.signOut();
    if (error) throw error;
  }

  function reportSyncError(error) {
    console.error("Unable to sync arcade account data", error);
    window.dispatchEvent(new CustomEvent("arcade-cloud-sync-error", {
      detail: { message: error instanceof SyncConflictError
        ? error.message : "雲端同步失敗；本機資料仍保留，請稍後重試。" }
    }));
  }

  return {
    isConfigured,
    normalizeAccountId,
    toVirtualEmail,
    ready,
    subscribe,
    getState,
    register,
    login,
    logout,
    transferGuestData,
    syncCurrentAccountData,
    reportSyncError
  };
})();

window.ArcadeAuth.ready().catch(() => {});

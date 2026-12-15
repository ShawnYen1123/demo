const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");

function createAccountEnvironment(sharedRows = new Map()) {
  const values = new Map();
  const rows = sharedRows;
  let currentSession = null;
  let authListener = () => {};
  let rejectUpsert = false;
  let rejectBackup = false;
  let beforeSync = null;
  const localStorage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem(key, value) {
      if (rejectBackup && key.startsWith("arcade_guest_import_backup_v1:")) throw new Error("storage full");
      values.set(key, String(value));
    },
    removeItem: key => values.delete(key)
  };
  const window = {
    dispatchEvent() {},
    crypto: { getRandomValues: bytes => crypto.randomFillSync(bytes) },
    supabase: {
      createClient() {
        return {
          auth: {
            onAuthStateChange(callback) {
              authListener = callback;
              return { data: { subscription: { unsubscribe() {} } } };
            },
            async getSession() {
              return { data: { session: currentSession }, error: null };
            },
            async signUp({ email, options }) {
              const user = {
                id: "test-user-id",
                email,
                user_metadata: options.data,
                created_at: new Date(0).toISOString()
              };
              currentSession = { user };
              authListener("SIGNED_IN", currentSession);
              return { data: { user, session: currentSession }, error: null };
            },
            async signInWithPassword() {
              const user = currentSession && currentSession.user || {
                id: "test-user-id",
                user_metadata: { account_id: "player_01", username: "玩家" }
              };
              currentSession = { user };
              authListener("SIGNED_IN", currentSession);
              return { data: { user, session: currentSession }, error: null };
            },
            async signOut() {
              currentSession = null;
              authListener("SIGNED_OUT", null);
              return { error: null };
            }
          },
          from(table) {
            return {
              select() {
                return {
                  async eq(_column, userId) {
                    return { data: rows.get(`${table}:${userId}`) || [], error: null };
                  }
                };
              }
            };
          },
          async rpc(name, { p_items }) {
            assert.equal(name, "sync_arcade_account_data");
            if (rejectUpsert) return { error: new Error("sync failed") };
            if (beforeSync) {
              const hook = beforeSync;
              beforeSync = null;
              await hook();
            }
            const key = `account_data:${currentSession.user.id}`;
            const stored = rows.get(key) || [];
            for (const item of p_items) {
              const remote = stored.find(row => row.data_type === item.data_type);
              if (JSON.stringify(remote ? remote.payload : null) !== JSON.stringify(item.expected)) {
                return { data: false, error: null };
              }
            }
            for (const item of p_items) {
              const index = stored.findIndex(row => row.data_type === item.data_type);
              if (item.payload === null) continue;
              const row = { data_type: item.data_type, payload: JSON.parse(JSON.stringify(item.payload)) };
              if (index < 0) stored.push(row);
              else stored[index] = row;
            }
            rows.set(key, stored);
            return { data: true, error: null };
          }
        };
      }
    }
  };
  const context = vm.createContext({
    window,
    localStorage,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options && options.detail; } },
    console
  });
  const load = relativePath => vm.runInContext(
    fs.readFileSync(path.join(root, relativePath), "utf8"),
    context,
    { filename: relativePath }
  );
  load("src/assets/games/sharedjs/account-store.js");
  window.ARCADE_SUPABASE_CONFIG = { url: "https://example.supabase.co", anonKey: "public-test-key" };
  load("src/assets/games/sharedjs/auth-store.js");

  return {
    auth: window.ArcadeAuth,
    localStorage,
    localStorageKeys: () => values.keys(),
    rows,
    async ready() { await window.ArcadeAuth.ready(); },
    setUpsertFailure(value) { rejectUpsert = value; },
    setBackupFailure(value) { rejectBackup = value; },
    beforeNextSync(callback) { beforeSync = callback; }
  };
}

test("normalizes valid account IDs and rejects invalid IDs", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  assert.equal(environment.auth.normalizeAccountId(" Player_01 "), "player_01");
  assert.equal(environment.auth.toVirtualEmail("Player_01"), "player_01@shawngame.local");
  assert.throws(() => environment.auth.normalizeAccountId("ab"), /3 至 20/);
  assert.throws(() => environment.auth.normalizeAccountId("name@example.com"), /3 至 20/);
});

test("registration requires a password of at least six characters", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  await assert.rejects(environment.auth.register("Player_01", "12345", "玩家"), /密碼至少需要 6 個字元/);
  const user = await environment.auth.register("Player_01", "123456", "玩家");
  assert.equal(user.id, "test-user-id");
});

test("registration transfers guest data only after the cloud upsert succeeds", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  environment.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    schemaVersion: 1,
    accounts: {
      "local-player": [{ gameId: "loop-fence", puzzleId: "p1", finishedAt: "2026-01-01T00:00:00Z" }]
    }
  }));
  environment.localStorage.setItem("etl_stats", JSON.stringify({ schemaVersion: 4, played: 4 }));
  await environment.auth.register("Player_01", "correct-horse-battery", "玩家一號");
  assert.equal(environment.localStorage.getItem("loop_fence_runs_v1").includes('"local-player"'), false);
  assert.equal(environment.localStorage.getItem("etl_stats"), null);
  const backups = [...environment.localStorageKeys()].filter(key => key.startsWith("arcade_guest_import_backup_v1:"));
  assert.equal(backups.length, 1);
  assert.equal(JSON.parse(environment.localStorage.getItem(backups[0])).legacyStats.includes('"played":4'), true);
  const cloudRows = environment.rows.get("account_data:test-user-id");
  assert.equal(cloudRows.find(row => row.data_type === "loop-fence-runs").payload.length, 1);
  assert.equal(cloudRows.find(row => row.data_type === "etl-stats").payload.stats.played, 4);
});

test("conflicting guest statistics remain available locally and in the cloud", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  await environment.auth.register("Player_04", "correct-horse-battery", "玩家");
  environment.localStorage.setItem("etl_stats_by_account_v1", JSON.stringify({
    accounts: { "test-user-id": { stats: { played: 9 }, updatedAt: "2026-01-02" } }
  }));
  await environment.auth.syncCurrentAccountData();
  environment.localStorage.setItem("etl_stats", JSON.stringify({ played: 5 }));
  await assert.rejects(environment.auth.transferGuestData(), /方程式統計有衝突/);
  assert.equal(JSON.parse(environment.localStorage.getItem("etl_stats")).played, 5);
  assert.equal(environment.rows.get("account_data:test-user-id")
    .find(row => row.data_type === "etl-stats").payload.stats.played, 9);
});

test("a failed backup prevents guest import and preserves the original data", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  await environment.auth.register("Player_08", "correct-horse-battery", "玩家");
  environment.localStorage.setItem("etl_stats", JSON.stringify({ played: 5 }));
  environment.setBackupFailure(true);
  await assert.rejects(environment.auth.transferGuestData(), /無法備份訪客資料/);
  assert.equal(JSON.parse(environment.localStorage.getItem("etl_stats")).played, 5);
  assert.equal(environment.rows.get("account_data:test-user-id")
    .some(row => row.data_type === "etl-stats"), false);
});

test("guest data changed while an import is in progress is not cleared", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  await environment.auth.register("Player_09", "correct-horse-battery", "玩家");
  environment.localStorage.setItem("etl_stats", JSON.stringify({ played: 5 }));
  environment.beforeNextSync(() => {
    environment.localStorage.setItem("etl_stats", JSON.stringify({ played: 6 }));
  });
  await assert.rejects(environment.auth.transferGuestData(), /匯入期間訪客資料已變更/);
  assert.equal(JSON.parse(environment.localStorage.getItem("etl_stats")).played, 6);
  assert.equal(environment.rows.get("account_data:test-user-id")
    .find(row => row.data_type === "etl-stats").payload.stats.played, 5);
});

test("two devices merge distinct runs instead of overwriting newer cloud data", async () => {
  const sharedRows = new Map();
  const first = createAccountEnvironment(sharedRows);
  const second = createAccountEnvironment(sharedRows);
  await first.ready();
  await second.ready();
  await first.auth.register("Player_05", "correct-horse-battery", "玩家");
  await second.auth.login("Player_05", "correct-horse-battery");
  const run = puzzleId => ({ gameId: "loop-fence", puzzleId, finishedAt: "2026-01-01T00:00:00Z" });
  first.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    accounts: { "test-user-id": [run("first")] }
  }));
  second.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    accounts: { "test-user-id": [run("second")] }
  }));
  await first.auth.syncCurrentAccountData();
  await second.auth.syncCurrentAccountData();
  const runs = sharedRows.get("account_data:test-user-id")
    .find(row => row.data_type === "loop-fence-runs").payload;
  assert.deepEqual(runs.map(item => item.puzzleId), ["first", "second"]);
});

test("compare-and-swap retries when another device changes the cloud during sync", async () => {
  const sharedRows = new Map();
  const first = createAccountEnvironment(sharedRows);
  const second = createAccountEnvironment(sharedRows);
  await first.ready();
  await second.ready();
  await first.auth.register("Player_06", "correct-horse-battery", "玩家");
  await second.auth.login("Player_06", "correct-horse-battery");
  const run = puzzleId => ({ gameId: "loop-fence", puzzleId, finishedAt: "2026-01-01T00:00:00Z" });
  first.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    accounts: { "test-user-id": [run("first")] }
  }));
  second.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    accounts: { "test-user-id": [run("second")] }
  }));
  first.beforeNextSync(() => second.auth.syncCurrentAccountData());
  await first.auth.syncCurrentAccountData();
  const runs = sharedRows.get("account_data:test-user-id")
    .find(row => row.data_type === "loop-fence-runs").payload;
  assert.deepEqual(runs.map(item => item.puzzleId), ["second", "first"]);
});

test("local edits made during an in-flight sync are retained for the next sync", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  await environment.auth.register("Player_10", "correct-horse-battery", "玩家");
  const setStats = played => environment.localStorage.setItem(
    "etl_stats_by_account_v1",
    JSON.stringify({ accounts: { "test-user-id": { stats: { played }, updatedAt: "2026-01-01" } } })
  );
  setStats(1);
  environment.beforeNextSync(() => setStats(2));
  await environment.auth.syncCurrentAccountData();
  assert.equal(JSON.parse(environment.localStorage.getItem("etl_stats_by_account_v1"))
    .accounts["test-user-id"].stats.played, 2);
  await environment.auth.syncCurrentAccountData();
  assert.equal(environment.rows.get("account_data:test-user-id")
    .find(row => row.data_type === "etl-stats").payload.stats.played, 2);
});

test("in-flight edits do not discard remote additions merged by the same sync", async () => {
  const sharedRows = new Map();
  const first = createAccountEnvironment(sharedRows);
  const second = createAccountEnvironment(sharedRows);
  await first.ready();
  await second.ready();
  await first.auth.register("Player_11", "correct-horse-battery", "玩家");
  await second.auth.login("Player_11", "correct-horse-battery");
  const run = puzzleId => ({ gameId: "loop-fence", puzzleId, finishedAt: "2026-01-01T00:00:00Z" });
  const setRuns = (environment, ids) => environment.localStorage.setItem(
    "loop_fence_runs_v1",
    JSON.stringify({ accounts: { "test-user-id": ids.map(run) } })
  );
  setRuns(first, ["first"]);
  await first.auth.syncCurrentAccountData();
  setRuns(second, ["second"]);
  second.beforeNextSync(() => setRuns(second, ["second", "third"]));
  await assert.rejects(second.auth.syncCurrentAccountData(), /同步期間本機資料已變更/);
  await second.auth.syncCurrentAccountData();
  const runs = sharedRows.get("account_data:test-user-id")
    .find(row => row.data_type === "loop-fence-runs").payload;
  assert.deepEqual(runs.map(item => item.puzzleId), ["first", "second", "third"]);
});

test("concurrent changes to aggregate statistics surface a conflict without overwriting either side", async () => {
  const sharedRows = new Map();
  const first = createAccountEnvironment(sharedRows);
  const second = createAccountEnvironment(sharedRows);
  await first.ready();
  await second.ready();
  await first.auth.register("Player_07", "correct-horse-battery", "玩家");
  await second.auth.login("Player_07", "correct-horse-battery");
  const setStats = (environment, played) => environment.localStorage.setItem(
    "etl_stats_by_account_v1",
    JSON.stringify({ accounts: { "test-user-id": { stats: { played }, updatedAt: "2026-01-01" } } })
  );
  setStats(first, 9);
  setStats(second, 5);
  await first.auth.syncCurrentAccountData();
  await assert.rejects(second.auth.syncCurrentAccountData(), /方程式統計有衝突/);
  assert.equal(sharedRows.get("account_data:test-user-id")
    .find(row => row.data_type === "etl-stats").payload.stats.played, 9);
  assert.equal(JSON.parse(second.localStorage.getItem("etl_stats_by_account_v1"))
    .accounts["test-user-id"].stats.played, 5);
});

test("manual guest transfer merges existing cloud runs instead of overwriting them", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  environment.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    schemaVersion: 1,
    accounts: {
      "local-player": [{ gameId: "loop-fence", puzzleId: "first", finishedAt: "2026-01-01T00:00:00Z" }]
    }
  }));
  await environment.auth.register("Player_03", "correct-horse-battery", "玩家三號");
  environment.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    schemaVersion: 1,
    accounts: {
      "local-player": [{ gameId: "loop-fence", puzzleId: "second", finishedAt: "2026-01-02T00:00:00Z" }]
    }
  }));
  await environment.auth.transferGuestData();
  const cloudRows = environment.rows.get("account_data:test-user-id");
  assert.deepEqual(
    JSON.parse(JSON.stringify(cloudRows.find(row => row.data_type === "loop-fence-runs").payload.map(run => run.puzzleId))),
    ["first", "second"]
  );
});

test("failed guest migration preserves the original guest record", async () => {
  const environment = createAccountEnvironment();
  await environment.ready();
  environment.localStorage.setItem("loop_fence_runs_v1", JSON.stringify({
    schemaVersion: 1,
    accounts: {
      "local-player": [{ gameId: "loop-fence", puzzleId: "p2", finishedAt: "2026-01-02T00:00:00Z" }]
    }
  }));
  environment.setUpsertFailure(true);
  await assert.rejects(
    environment.auth.register("Player_02", "correct-horse-battery", "玩家二號"),
    /sync failed/
  );
  assert.equal(
    JSON.parse(environment.localStorage.getItem("loop_fence_runs_v1")).accounts["local-player"].length,
    1
  );
});

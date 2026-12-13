window.ArcadeGameStore = (() => {
const GAME_RECORDS_STORAGE_KEY = "atl_game_records_v1";

function readStore() {
  try {
    const raw = localStorage.getItem(GAME_RECORDS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") return parsed;
  } catch (_) {}

  return {
    schemaVersion: 1,
    records: {}
  };
}

function writeStore(store) {
  try {
    localStorage.setItem(GAME_RECORDS_STORAGE_KEY, JSON.stringify(store));
  } catch (_) {}
}

function getGameRecord(accountId, gameId) {
  const store = readStore();
  return store.records[accountId]?.[gameId] || null;
}

function saveGameRecord(accountId, gameId, data) {
  const store = readStore();
  if (!store.records[accountId]) store.records[accountId] = {};

  store.records[accountId][gameId] = {
    schemaVersion: 1,
    gameId,
    accountId,
    data,
    updatedAt: new Date().toISOString()
  };

  writeStore(store);
  if (window.ArcadeAuth) {
    window.ArcadeAuth.syncCurrentAccountData()
      .catch(error => window.ArcadeAuth.reportSyncError(error));
  }
  return store.records[accountId][gameId];
}

function emitGameEvent(accountId, event) {
  window.dispatchEvent(new CustomEvent("arcade-game-event", {
    detail: {
      accountId,
      gameId: event.gameId,
      event: event.event,
      data: event.data || {},
      occurredAt: new Date().toISOString()
    }
  }));
}
return { GAME_RECORDS_STORAGE_KEY, getGameRecord, saveGameRecord, emitGameEvent };
})();

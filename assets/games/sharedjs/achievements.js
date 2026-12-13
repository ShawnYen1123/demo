window.ArcadeAchievements = (() => {
const ACHIEVEMENTS_STORAGE_KEY = "atl_achievements_v1";

const achievements = [
  {
    id: "first-etl-win",
    gameId: "equation-traffic-light",
    title: "首次破解",
    description: "在方程式訊號燈中首次破解成功"
  },
  {
    id: "first-battleship-win",
    gameId: "battleship",
    title: "首場勝利",
    description: "在海戰棋中首次擊沉敵方艦隊"
  }
];

function readUnlocked() {
  try {
    const raw = localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") return parsed;
  } catch (_) {}

  return {
    schemaVersion: 1,
    accounts: {}
  };
}

function writeUnlocked(store) {
  try {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(store));
  } catch (_) {}
}

function getAchievementDefinitions() {
  return achievements.map(item => ({ ...item }));
}

function getUnlockedAchievements(accountId) {
  return readUnlocked().accounts[accountId]?.achievements || {};
}

function unlockAchievement(accountId, achievementId) {
  const store = readUnlocked();
  if (!store.accounts[accountId]) {
    store.accounts[accountId] = { achievements: {} };
  }

  if (!store.accounts[accountId].achievements[achievementId]) {
    store.accounts[accountId].achievements[achievementId] = {
      unlockedAt: new Date().toISOString()
    };
    writeUnlocked(store);
    if (window.ArcadeAuth) {
      window.ArcadeAuth.syncCurrentAccountData()
        .catch(error => window.ArcadeAuth.reportSyncError(error));
    }
    return true;
  }

  return false;
}

function evaluateGameEvent(detail) {
  if (!detail?.accountId) return;

  if (detail.gameId === "equation-traffic-light" && detail.event === "puzzle-won") {
    unlockAchievement(detail.accountId, "first-etl-win");
  }

  if (detail.gameId === "battleship" && detail.event === "fleet-sunk") {
    unlockAchievement(detail.accountId, "first-battleship-win");
  }
}

window.addEventListener("arcade-game-event", event => {
  evaluateGameEvent(event.detail);
});
return { ACHIEVEMENTS_STORAGE_KEY, getAchievementDefinitions, getUnlockedAchievements, unlockAchievement, evaluateGameEvent };
})();

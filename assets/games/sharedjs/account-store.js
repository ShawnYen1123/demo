window.ArcadeAccountStore = (() => {
const ACCOUNT_STORAGE_KEY = "atl_accounts_v1";
const ACTIVE_ACCOUNT_STORAGE_KEY = "atl_active_account";
const LOCAL_ACCOUNT_ID = "local-player";

function createLocalAccount() {
  const now = new Date().toISOString();
  return {
    id: LOCAL_ACCOUNT_ID,
    displayName: "訪客",
    type: "local",
    createdAt: now,
    updatedAt: now,
    gameRecords: {}
  };
}

function readAccounts() {
  try {
    const raw = localStorage.getItem(ACCOUNT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") return parsed;
  } catch (_) {}

  return {
    schemaVersion: 1,
    accounts: {
      [LOCAL_ACCOUNT_ID]: createLocalAccount()
    }
  };
}

function writeAccounts(store) {
  try {
    localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(store));
  } catch (_) {}
}

function getActiveAccountId() {
  try {
    return localStorage.getItem(ACTIVE_ACCOUNT_STORAGE_KEY) || LOCAL_ACCOUNT_ID;
  } catch (_) {
    return LOCAL_ACCOUNT_ID;
  }
}

function setActiveAccountId(accountId) {
  try {
    localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, accountId);
  } catch (_) {}
}

function getActiveAccount() {
  const store = readAccounts();
  const accountId = getActiveAccountId();
  const account = store.accounts[accountId] || store.accounts[LOCAL_ACCOUNT_ID];

  if (!account) {
    const local = createLocalAccount();
    store.accounts[LOCAL_ACCOUNT_ID] = local;
    writeAccounts(store);
    return local;
  }

  return account;
}
return { ACCOUNT_STORAGE_KEY, ACTIVE_ACCOUNT_STORAGE_KEY, LOCAL_ACCOUNT_ID, createLocalAccount, readAccounts, writeAccounts, getActiveAccountId, setActiveAccountId, getActiveAccount };
})();

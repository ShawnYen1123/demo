(() => {
  "use strict";

  const auth = window.ArcadeAuth;
  const accountStore = window.ArcadeAccountStore;
  const mount = document.querySelector(".header-controls, .header-actions");
  if (!auth || !accountStore || !mount) return;

  let button = mount.querySelector(".arcade-account-button");
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "arcade-account-button";
    button.textContent = "訪客";
    mount.appendChild(button);
  }
  button.setAttribute("aria-label", "帳號與同步設定");

  const dialog = document.createElement("dialog");
  dialog.className = "arcade-account-dialog";
  dialog.innerHTML = `
    <div class="arcade-account-heading">
      <h2>玩家帳號</h2>
      <button type="button" class="arcade-account-close" aria-label="關閉">×</button>
    </div>
    <p class="arcade-account-description"></p>
    <div class="arcade-account-tabs">
      <button type="button" data-mode="login">登入</button>
      <button type="button" data-mode="register">建立帳號</button>
    </div>
    <form class="arcade-account-form">
      <label>帳號 ID<input name="accountId" autocomplete="username" minlength="3" maxlength="20" required></label>
      <label class="arcade-register-only" hidden>顯示暱稱<input name="username" maxlength="40" autocomplete="nickname"></label>
      <label>密碼<input name="password" type="password" minlength="8" autocomplete="current-password" required></label>
      <button class="arcade-account-submit" type="submit">登入</button>
    </form>
    <p class="arcade-account-message" role="status" aria-live="polite"></p>
    <div class="arcade-account-session" hidden>
      <button type="button" class="arcade-transfer-guest">匯入此瀏覽器的訪客戰績</button>
      <button type="button" class="arcade-sync-account">立即同步</button>
      <button type="button" class="arcade-sign-out">登出</button>
    </div>`;
  document.body.appendChild(dialog);

  const form = dialog.querySelector(".arcade-account-form");
  const message = dialog.querySelector(".arcade-account-message");
  const description = dialog.querySelector(".arcade-account-description");
  const registerOnly = dialog.querySelector(".arcade-register-only");
  const submit = dialog.querySelector(".arcade-account-submit");
  const sessionControls = dialog.querySelector(".arcade-account-session");
  let mode = "login";

  function setMessage(text, isError) {
    message.textContent = text || "";
    message.classList.toggle("is-error", Boolean(isError));
  }

  function render(state) {
    const loggedIn = Boolean(state.user);
    button.textContent = loggedIn ? state.account.displayName : "訪客";
    const storageNote = document.querySelector("#accountStorageNote");
    if (storageNote) {
      storageNote.textContent = loggedIn
        ? "戰績會同步至此帳號的雲端資料。"
        : "戰績保存在此瀏覽器的訪客帳號。";
    }
    description.textContent = loggedIn
      ? `已登入：${state.account.displayName}。戰績會同步至你的雲端帳號。`
      : state.configured
        ? "訪客戰績保存在本機；登入後可同步到其他裝置。"
        : "目前是本機訪客模式。管理員填妥 Supabase 設定後即可啟用帳號功能。";
    form.hidden = loggedIn || !state.configured;
    dialog.querySelector(".arcade-account-tabs").hidden = loggedIn || !state.configured;
    sessionControls.hidden = !loggedIn;
    if (loggedIn) {
      setMessage("");
    } else if (!state.configured) {
      setMessage("雲端帳號尚未設定；訪客遊戲仍可正常使用。", false);
    }
    button.setAttribute("aria-label", loggedIn
      ? `目前登入為 ${state.account.displayName}`
      : "訪客帳號；點擊登入或建立帳號");
  }

  function changeMode(nextMode) {
    mode = nextMode;
    registerOnly.hidden = mode !== "register";
    form.elements.username.required = mode === "register";
    form.elements.password.autocomplete = mode === "register" ? "new-password" : "current-password";
    submit.textContent = mode === "register" ? "建立帳號並匯入訪客戰績" : "登入";
    setMessage("");
  }

  button.addEventListener("click", () => {
    auth.ready().catch(() => {});
    render(auth.getState());
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  });
  dialog.querySelector(".arcade-account-close").addEventListener("click", () => {
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  });
  dialog.querySelectorAll("[data-mode]").forEach(tab => {
    tab.addEventListener("click", () => changeMode(tab.dataset.mode));
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    setMessage(mode === "register" ? "正在建立帳號並轉移資料…" : "正在登入…");
    try {
      if (mode === "register") {
        await auth.register(form.elements.accountId.value, form.elements.password.value, form.elements.username.value);
        setMessage("註冊成功，訪客戰績已匯入。");
      } else {
        await auth.login(form.elements.accountId.value, form.elements.password.value);
        setMessage("登入成功，帳號資料已同步。");
      }
      form.reset();
      render(auth.getState());
    } catch (error) {
      setMessage(error.message || "帳號操作失敗，請稍後再試。", true);
    } finally {
      submit.disabled = false;
    }
  });

  dialog.querySelector(".arcade-transfer-guest").addEventListener("click", async () => {
    try {
      const count = await auth.transferGuestData();
      setMessage(`訪客資料匯入完成（${count} 筆資料）。`);
    } catch (error) {
      setMessage(error.message || "訪客資料匯入失敗。", true);
    }
  });

  dialog.querySelector(".arcade-sync-account").addEventListener("click", async () => {
    try {
      await auth.syncCurrentAccountData();
      setMessage("同步完成。");
    } catch (error) {
      auth.reportSyncError(error);
    }
  });

  dialog.querySelector(".arcade-sign-out").addEventListener("click", async () => {
    try {
      await auth.logout();
      render(auth.getState());
      setMessage("已登出，現在使用訪客模式。");
    } catch (error) {
      setMessage(error.message || "登出失敗。", true);
    }
  });

  window.addEventListener("arcade-auth-error", event => setMessage(event.detail.message, true));
  window.addEventListener("arcade-cloud-sync-error", event => setMessage(event.detail.message, true));
  auth.subscribe(render);
  auth.ready().then(() => render(auth.getState())).catch(() => render(auth.getState()));
  changeMode("login");
})();

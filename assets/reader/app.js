const API_BASE_URL = "https://shawnyendemo.onrender.com";
const DATABASE_NAME = "MyEpubReaderDB";
const DATABASE_VERSION = 1;
const BOOK_STORE = "books";
const READER_SETTINGS_KEY = "reader_settings";
const METADATA_TIMEOUT_MS = 10000;
const READER_THEMES = [
  { id: "light", label: "淺色" },
  { id: "dark", label: "深色" },
  { id: "parchment", label: "羊皮紙" }
];

const elements = {
  bookshelfView: document.getElementById("bookshelfView"),
  readerView: document.getElementById("readerView"),
  bookshelfStatus: document.getElementById("bookshelfStatus"),
  readerStatus: document.getElementById("readerStatus"),
  importCloudButton: document.getElementById("importCloudButton"),
  importLocalButton: document.getElementById("importLocalButton"),
  localFileInput: document.getElementById("localFileInput"),
  bookGrid: document.getElementById("bookGrid"),
  bookCount: document.getElementById("bookCount"),
  emptyState: document.getElementById("emptyState"),
  backButton: document.getElementById("backButton"),
  readerBookTitle: document.getElementById("readerBookTitle"),
  readerControls: document.getElementById("readerControls"),
  readerControlsToggle: document.getElementById("readerControlsToggle"),
  previousButton: document.getElementById("previousButton"),
  nextButton: document.getElementById("nextButton"),
  mobilePreviousButton: document.getElementById("mobilePreviousButton"),
  mobileNextButton: document.getElementById("mobileNextButton"),
  mobileChapterPosition: document.getElementById("mobileChapterPosition"),
  tocButton: document.getElementById("tocButton"),
  closeTocButton: document.getElementById("closeTocButton"),
  tocPanel: document.getElementById("tocPanel"),
  tocList: document.getElementById("tocList"),
  fontDecreaseButton: document.getElementById("fontDecreaseButton"),
  fontIncreaseButton: document.getElementById("fontIncreaseButton"),
  lineHeight: document.getElementById("lineHeight"),
  themeButton: document.getElementById("themeButton"),
  viewer: document.getElementById("viewer"),
  txtViewer: document.getElementById("txtViewer")
};

const state = {
  databasePromise: null,
  activeBook: null,
  rendition: null,
  epubLineHeightApplied: false,
  currentBookId: null,
  currentFormat: null,
  txtChapters: [],
  txtHasDetectedChapters: false,
  txtIndex: 0,
  epubToc: [],
  epubChapterIndex: -1,
  txtTimer: null,
  txtRendering: false,
  txtReady: false,
  txtRenderGeneration: 0,
  openGeneration: 0,
  opening: false,
  settings: loadSettings()
};

function setStatus(element, message, kind = "info") {
  element.textContent = message;
  element.dataset.kind = kind;
}

function openDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("此瀏覽器不支援 IndexedDB。"));
  }

  if (!state.databasePromise) {
    state.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(BOOK_STORE)) {
          database.createObjectStore(BOOK_STORE, { keyPath: "id" });
        }
      };

      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };

      request.onerror = () => reject(request.error ?? new Error("無法開啟本機書庫。"));
      request.onblocked = () => reject(new Error("書庫正在由其他分頁更新，請關閉其他閱讀器分頁後重試。"));
    }).catch((error) => {
      state.databasePromise = null;
      throw error;
    });
  }

  return state.databasePromise;
}

async function getAllBooks() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(BOOK_STORE, "readonly");
    const request = transaction.objectStore(BOOK_STORE).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("無法讀取本機書櫃。"));
    transaction.onabort = () => reject(transaction.error ?? new Error("讀取本機書櫃時交易中止。"));
  });
}

async function getBook(id) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(BOOK_STORE, "readonly");
    const request = transaction.objectStore(BOOK_STORE).get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("無法讀取這本書。"));
    transaction.onabort = () => reject(transaction.error ?? new Error("讀取書籍時交易中止。"));
  });
}

async function putBook(book) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(BOOK_STORE, "readwrite");
    transaction.objectStore(BOOK_STORE).put(book);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("無法儲存書籍。"));
    transaction.onabort = () => reject(transaction.error ?? new Error("儲存書籍時交易中止。"));
  });
}

async function deleteBook(id) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(BOOK_STORE, "readwrite");
    transaction.objectStore(BOOK_STORE).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("無法刪除書籍。"));
    transaction.onabort = () => reject(transaction.error ?? new Error("刪除書籍時交易中止。"));
  });
}

function loadSettings() {
  const defaults = { fontSize: 18, lineHeight: null, theme: "light" };

  try {
    const saved = localStorage.getItem(READER_SETTINGS_KEY);
    if (!saved) {
      return defaults;
    }

    const parsed = JSON.parse(saved);
    const fontSize = Number(parsed.fontSize);
    return {
      fontSize: Number.isFinite(fontSize) ? Math.min(36, Math.max(12, fontSize)) : defaults.fontSize,
      lineHeight: [1.4, 1.6, 1.8, 2].includes(Number(parsed.lineHeight)) ? Number(parsed.lineHeight) : defaults.lineHeight,
      theme: READER_THEMES.some((theme) => theme.id === parsed.theme) ? parsed.theme : defaults.theme
    };
  } catch (error) {
    console.warn("無法讀取閱讀偏好設定，將使用預設值。", error);
    return defaults;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(READER_SETTINGS_KEY, JSON.stringify(state.settings));
  } catch (error) {
    console.error("儲存閱讀偏好設定失敗。", error);
    setStatus(elements.readerStatus, "閱讀偏好無法儲存，請檢查瀏覽器儲存空間設定。", "error");
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "大小未知";
  }
  if (bytes < 1024) {
    return `${bytes} bytes`;
  }

  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(1)} ${units[unitIndex]}`;
}

function createBookCard(book) {
  const card = document.createElement("article");
  card.className = "book-card";

  const top = document.createElement("div");
  top.className = "book-card-top";

  const cover = document.createElement("span");
  cover.className = "book-cover";
  cover.setAttribute("aria-hidden", "true");
  cover.textContent = "書";

  const source = document.createElement("span");
  source.className = "source-label";
  source.textContent = book.source === "cloud" ? "雲端" : "本機";
  top.append(cover, source);

  const title = document.createElement("h3");
  title.className = "book-title";
  title.textContent = book.title || book.fileName;

  const fileName = document.createElement("p");
  fileName.className = "book-filename";
  fileName.textContent = book.fileName;

  const size = document.createElement("p");
  size.className = "book-size";
  size.textContent = formatBytes(book.size);

  const actions = document.createElement("div");
  actions.className = "book-actions";

  const readButton = document.createElement("button");
  readButton.className = "button button-primary";
  readButton.type = "button";
  readButton.textContent = "開始閱讀";
  readButton.addEventListener("click", () => openBook(book.id));

  const deleteButton = document.createElement("button");
  deleteButton.className = "button button-danger";
  deleteButton.type = "button";
  deleteButton.textContent = "刪除";
  deleteButton.addEventListener("click", () => removeBook(book));

  actions.append(readButton, deleteButton);
  card.append(top, title, fileName, size, actions);
  return card;
}

async function renderBookshelf() {
  const books = await getAllBooks();
  books.sort((left, right) => right.addedAt - left.addedAt);
  elements.bookGrid.replaceChildren(...books.map(createBookCard));
  elements.bookCount.textContent = `${books.length} 本`;
  elements.emptyState.classList.toggle("hidden", books.length > 0);
}

async function removeBook(book) {
  if (!window.confirm(`確定要從書櫃刪除「${book.title}」嗎？`)) {
    return;
  }

  try {
    await deleteBook(book.id);
    let progressClearFailed = false;
    try {
      localStorage.removeItem(`reader_progress_${book.id}`);
    } catch (error) {
      progressClearFailed = true;
      console.error("刪除閱讀進度失敗。", error);
      setStatus(elements.bookshelfStatus, "書籍已刪除，但閱讀進度無法清除。", "error");
    }
    await renderBookshelf();
    if (!progressClearFailed) {
      setStatus(elements.bookshelfStatus, `已刪除「${book.title}」。`, "success");
    }
  } catch (error) {
    console.error("刪除書籍失敗。", error);
    setStatus(elements.bookshelfStatus, "刪除書籍失敗，請稍後再試。", "error");
  }
}

function getEpubConstructor() {
  if (typeof window.ePub !== "function" || typeof window.JSZip !== "function") {
    throw new Error("EPUB 相依套件載入失敗，請確認網路連線後重新整理頁面。");
  }
  return window.ePub;
}

async function readEpubTitle(blob, fallbackTitle) {
  let parser;
  let timeoutId;
  try {
    const ePub = getEpubConstructor();
    parser = ePub(await blob.arrayBuffer());
    const metadata = await Promise.race([
      parser.loaded.metadata,
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("EPUB 書籍資訊解析逾時。")),
          METADATA_TIMEOUT_MS
        );
      })
    ]);
    return typeof metadata.title === "string" && metadata.title.trim()
      ? metadata.title.trim()
      : fallbackTitle;
  } catch (error) {
    console.warn(`無法解析「${fallbackTitle}」的 EPUB 書名，將使用檔名。`, error);
    return fallbackTitle;
  } finally {
    if (timeoutId) {
      window.clearTimeout(timeoutId);
    }
    if (parser) {
      try {
        await parser.destroy();
      } catch (error) {
        console.warn("釋放 EPUB metadata parser 時發生錯誤。", error);
      }
    }
  }
}

async function importCloudBooks() {
  elements.importCloudButton.disabled = true;
  setStatus(
    elements.bookshelfStatus,
    "正在連線雲端書庫（若伺服器處於休眠喚醒狀態，可能需要 30～60 秒）…"
  );

  try {
    const response = await fetch(`${API_BASE_URL}/api/books`);
    if (!response.ok) {
      throw new Error(`雲端書單讀取失敗（HTTP ${response.status}）。`);
    }

    const cloudBooks = await response.json();
    if (!Array.isArray(cloudBooks)) {
      throw new Error("雲端書庫回傳的資料格式不正確。");
    }
    if (cloudBooks.length === 0) {
      setStatus(elements.bookshelfStatus, "雲端書庫目前沒有可匯入的 EPUB。");
      return;
    }

    const existingBooks = await getAllBooks();
    const existingIds = new Set(existingBooks.map((book) => book.id));
    let added = 0;
    let skipped = 0;
    const failures = [];

    for (let index = 0; index < cloudBooks.length; index += 1) {
      const item = cloudBooks[index];
      if (typeof item.fileName !== "string" || !item.fileName.toLowerCase().endsWith(".epub")) {
        failures.push("無效的雲端書籍檔名");
        continue;
      }

      const id = `cloud_${item.fileName}`;
      if (existingIds.has(id)) {
        skipped += 1;
        setStatus(
          elements.bookshelfStatus,
          `正在檢查雲端書籍 (${index + 1} / ${cloudBooks.length})：${item.fileName}`
        );
        continue;
      }

      setStatus(
        elements.bookshelfStatus,
        `正在匯入 (${index + 1} / ${cloudBooks.length})：${item.fileName}`
      );

      try {
        const fileResponse = await fetch(
          `${API_BASE_URL}/api/books/${encodeURIComponent(item.fileName)}`
        );
        if (!fileResponse.ok) {
          throw new Error(`下載失敗（HTTP ${fileResponse.status}）。`);
        }

        const blob = await fileResponse.blob();
        const fallbackTitle = typeof item.title === "string" && item.title.trim()
          ? item.title.trim()
          : item.fileName.replace(/\.epub$/i, "");
        const title = await readEpubTitle(blob, fallbackTitle);
        await putBook({
          id,
          title,
          fileName: item.fileName,
          source: "cloud",
          size: blob.size,
          blob,
          addedAt: Date.now()
        });
        existingIds.add(id);
        added += 1;
      } catch (error) {
        console.error(`匯入雲端書籍「${item.fileName}」失敗。`, error);
        failures.push(item.fileName);
      }
    }

    await renderBookshelf();
    const summary = `匯入完成！新增 ${added} 本，略過 ${skipped} 本已存在書籍。`;
    if (failures.length > 0) {
      const failedNames = failures.slice(0, 3).join("、");
      const remaining = failures.length > 3 ? `，另有 ${failures.length - 3} 本` : "";
      setStatus(elements.bookshelfStatus, `${summary} ${failedNames}${remaining} 匯入失敗。`, "error");
    } else {
      setStatus(elements.bookshelfStatus, summary, "success");
    }
  } catch (error) {
    console.error("連線雲端書庫失敗。", error);
    setStatus(elements.bookshelfStatus, `無法連線雲端書庫：${error.message}`, "error");
  } finally {
    elements.importCloudButton.disabled = false;
  }
}

async function importLocalBooks(files) {
  elements.importLocalButton.disabled = true;
  let added = 0;
  const failures = [];

  try {
    for (const file of files) {
      try {
        const name = file.name.toLowerCase();
        if (!/\.(epub|txt|json)$/.test(name)) {
          throw new Error("不支援的檔案格式");
        }
        const id = `local_${file.name}`;
        const existing = await getBook(id);
        const fallbackTitle = file.name.replace(/\.(epub|txt|json)$/i, "");
        const format = name.endsWith(".epub") ? "epub" : "txt";
        let title = fallbackTitle;
        if (format === "epub") {
          title = await readEpubTitle(file, fallbackTitle);
        } else {
          let text;
          try {
            text = await TxtTools.decodeUtf8(file);
          } catch (error) {
            throw new Error(name.endsWith(".json")
              ? "JSON 不是有效的 UTF-8"
              : "不是有效的 UTF-8，請先使用 TXT 預處理工具轉碼");
          }
          if (name.endsWith(".json")) {
            const data = TxtTools.parseBookJson(text);
            if (typeof data.title === "string" && data.title.trim()) title = data.title.trim();
          }
        }
        const book = {
          id, title, fileName: file.name, source: "local",
          size: file.size, blob: file, addedAt: Date.now()
        };
        if (format === "txt") book.format = "txt";
        await putBook(book);
        added += 1;
        if (existing) {
          try {
            localStorage.removeItem(`reader_progress_${id}`);
          } catch (error) {
            console.error("清除覆寫書籍的舊進度失敗。", error);
            failures.push(`${file.name}（書籍已覆寫，但舊進度無法清除）`);
          }
        }
      } catch (error) {
        console.error(`本機匯入「${file.name}」失敗。`, error);
        failures.push(`${file.name}（${error.message}）`);
      }
    }

    await renderBookshelf();
    const summary = `本機匯入完成！新增或覆寫 ${added} 本。`;
    if (failures.length > 0) {
      setStatus(elements.bookshelfStatus, `${summary} 注意：${failures.join("、")}`, "error");
    } else {
      setStatus(elements.bookshelfStatus, summary, "success");
    }
  } catch (error) {
    console.error("更新本機書櫃失敗。", error);
    setStatus(elements.bookshelfStatus, `本機匯入失敗：${error.message}`, "error");
  } finally {
    elements.importLocalButton.disabled = false;
    elements.localFileInput.value = "";
  }
}

function applyReaderSettings() {
  const themeIndex = READER_THEMES.findIndex((theme) => theme.id === state.settings.theme);
  const currentTheme = READER_THEMES[themeIndex];
  const nextTheme = READER_THEMES[(themeIndex + 1) % READER_THEMES.length];
  document.documentElement.dataset.theme = state.settings.theme;
  elements.themeButton.textContent = `切換${nextTheme.label}`;
  elements.themeButton.setAttribute("aria-label", `目前為${currentTheme.label}模式，切換至${nextTheme.label}模式`);
  elements.lineHeight.value = state.settings.lineHeight === null ? "" : String(state.settings.lineHeight);
  elements.txtViewer.style.fontSize = `${state.settings.fontSize}px`;
  elements.txtViewer.style.lineHeight = String(state.settings.lineHeight ?? 1.6);

  if (state.rendition) {
    state.rendition.themes.fontSize(`${state.settings.fontSize}px`);
    if (state.settings.lineHeight === null) {
      if (state.epubLineHeightApplied) state.rendition.themes.removeOverride("line-height");
      state.epubLineHeightApplied = false;
    } else {
      state.rendition.themes.override("line-height", String(state.settings.lineHeight));
      state.epubLineHeightApplied = true;
    }
    state.rendition.themes.select(`reader-${state.settings.theme}`);
  }
}

function registerReaderThemes(rendition) {
  rendition.themes.register("reader-light", {
    "body.reader-light": { color: "#20242b !important", background: "#ffffff !important" }
  });
  rendition.themes.register("reader-dark", {
    "body.reader-dark": { color: "#e5e7eb !important", background: "#171a21 !important" },
    "body.reader-dark a": { color: "#9bb7ff !important" }
  });
  rendition.themes.register("reader-parchment", {
    "body.reader-parchment": { color: "#3e3022 !important", background: "#f7eedc !important" },
    "body.reader-parchment a": { color: "#664317 !important" }
  });
}

function buildToc(items, depth = 0) {
  for (const item of items) {
    const button = document.createElement("button");
    button.className = "toc-item";
    button.type = "button";
    button.style.paddingLeft = `${10 + Math.min(depth, 8) * 14}px`;
    button.textContent = item.label || item.href || "未命名章節";
    const spineItem = state.activeBook?.spine.get((item.href || "").split("#")[0]);
    const tocEntry = {
      href: item.href,
      spineIndex: Number.isInteger(spineItem?.index) ? spineItem.index : null,
      button
    };
    if (item.href) state.epubToc.push(tocEntry);
    button.addEventListener("click", async () => {
      try {
        await state.rendition.display(item.href);
        setTocOpen(false);
      } catch (error) {
        console.error("跳轉至章節失敗。", error);
        setStatus(elements.readerStatus, "無法開啟這個章節。", "error");
      }
    });
    elements.tocList.append(button);
    if (Array.isArray(item.subitems) && item.subitems.length > 0) {
      buildToc(item.subitems, depth + 1);
    }
  }
}

function setReaderControlsOpen(isOpen) {
  elements.readerControls.classList.toggle("is-open", isOpen);
  elements.readerControlsToggle.setAttribute("aria-expanded", String(isOpen));
}

function updateMobileNavigation() {
  const isMobile = window.matchMedia("(max-width: 760px)").matches;
  const isTxt = state.currentFormat === "txt";
  const hasEpubToc = state.epubToc.length > 0;
  const index = isTxt ? state.txtIndex : state.epubChapterIndex;
  const count = isTxt ? state.txtChapters.length : state.epubToc.length;
  const canNavigate = isTxt || hasEpubToc;

  elements.mobilePreviousButton.disabled = !canNavigate || index <= 0;
  elements.mobileNextButton.disabled = !canNavigate || index < 0 || index >= count - 1;
  elements.mobileChapterPosition.textContent = index >= 0 && count
    ? (isTxt ? getTxtChapterPosition(index) : `第 ${index + 1} / ${count} 章`)
    : isMobile && state.currentFormat === "epub" && !hasEpubToc ? "沒有章節目錄" : "";
}

function getTxtChapterPosition(index) {
  if (!state.txtHasDetectedChapters) {
    return `第 ${index + 1} / ${state.txtChapters.length} 部分`;
  }
  const chapterIndices = state.txtChapters
    .map((chapter, chapterIndex) => chapter.title === "序 / 前言" ? -1 : chapterIndex)
    .filter((chapterIndex) => chapterIndex >= 0);
  if (state.txtChapters[index].title === "序 / 前言") {
    return `序 / 前言 · 共 ${chapterIndices.length} 章`;
  }
  const chapterNumber = chapterIndices.indexOf(index) + 1;
  return `第 ${chapterNumber} / ${chapterIndices.length} 章`;
}

function updateEpubCurrentChapter(location) {
  if (!state.epubToc.length) {
    state.epubChapterIndex = -1;
    updateMobileNavigation();
    return;
  }
  const href = location?.start?.href;
  const locationIndex = location?.start?.index;
  const normalizedHref = href ? href.split("#")[0] : "";
  let index = state.epubToc.findIndex((entry) => entry.href?.split("#")[0] === normalizedHref);
  if (index < 0 && Number.isInteger(locationIndex)) {
    for (let candidate = 0; candidate < state.epubToc.length; candidate += 1) {
      const spineIndex = state.epubToc[candidate].spineIndex;
      if (Number.isInteger(spineIndex) && spineIndex <= locationIndex) index = candidate;
    }
  }
  state.epubChapterIndex = index;
  state.epubToc.forEach((entry, entryIndex) => {
    entry.button.classList.toggle("active", entryIndex === index);
    if (entryIndex === index) entry.button.setAttribute("aria-current", "location");
    else entry.button.removeAttribute("aria-current");
  });
  updateMobileNavigation();
}

function setTocOpen(isOpen) {
  elements.tocPanel.classList.toggle("hidden", !isOpen);
  elements.tocButton.setAttribute("aria-expanded", String(isOpen));
  if (!isOpen) {
    elements.tocList.style.paddingBottom = "";
    return;
  }
  requestAnimationFrame(() => {
    const activeItem = elements.tocList.querySelector(".toc-item.active");
    if (!activeItem) return;
    elements.tocList.style.paddingBottom = "";
    const isLastItem = activeItem === elements.tocList.querySelector(".toc-item:last-child");
    activeItem.scrollIntoView({ block: isLastItem ? "nearest" : "center" });
  });
}

function saveTxtProgress() {
  if (state.currentFormat !== "txt" || !state.currentBookId || state.txtRendering || !state.txtReady) return;
  const maxScroll = Math.max(0, elements.txtViewer.scrollHeight - elements.txtViewer.clientHeight);
  const scrollPercent = maxScroll ? Math.min(1, Math.max(0, elements.txtViewer.scrollTop / maxScroll)) : 0;
  try {
    localStorage.setItem(`reader_progress_${state.currentBookId}`, JSON.stringify({
      format: "txt", chapterIndex: state.txtIndex, scrollPercent
    }));
  } catch (error) {
    console.error("儲存 TXT 閱讀進度失敗。", error);
    setStatus(elements.readerStatus, "閱讀進度無法儲存，請檢查瀏覽器儲存空間設定。", "error");
  }
}

function scheduleTxtProgress() {
  if (state.currentFormat !== "txt" || state.txtRendering || state.txtTimer) return;
  state.txtTimer = window.setTimeout(() => {
    state.txtTimer = null;
    saveTxtProgress();
  }, 300);
}

function buildTxtToc() {
  elements.tocList.replaceChildren();
  const fragment = document.createDocumentFragment();
  state.txtChapters.forEach((chapter, index) => {
    const button = document.createElement("button");
    button.className = "toc-item";
    button.type = "button";
    button.textContent = chapter.title;
    button.addEventListener("click", () => {
      renderTxtChapter(index);
      setTocOpen(false);
    });
    fragment.append(button);
  });
  elements.tocList.append(fragment);
}

function createTxtNavigation(index) {
  const nav = document.createElement("div");
  nav.className = "txt-navigation";
  const previous = document.createElement("button");
  previous.type = "button";
  previous.className = "button button-secondary";
  previous.textContent = "上一章";
  previous.disabled = index === 0;
  previous.addEventListener("click", () => renderTxtChapter(index - 1));
  const position = document.createElement("span");
  position.textContent = getTxtChapterPosition(index);
  const next = document.createElement("button");
  next.type = "button";
  next.className = "button button-secondary";
  next.textContent = "下一章";
  next.disabled = index === state.txtChapters.length - 1;
  next.addEventListener("click", () => renderTxtChapter(index + 1));
  nav.append(previous, position, next);
  return nav;
}

async function renderTxtChapter(index, percent = 0) {
  if (state.currentFormat !== "txt" || index < 0 || index >= state.txtChapters.length) return;
  if (!state.txtRendering) saveTxtProgress();
  if (state.txtTimer) window.clearTimeout(state.txtTimer);
  state.txtTimer = null;
  const generation = ++state.txtRenderGeneration;
  state.txtRendering = true;
  state.txtIndex = index;
  elements.previousButton.disabled = index === 0;
  elements.nextButton.disabled = index === state.txtChapters.length - 1;
  [...elements.tocList.children].forEach((item, itemIndex) => {
    item.classList.toggle("active", itemIndex === index);
    if (itemIndex === index) item.setAttribute("aria-current", "true");
    else item.removeAttribute("aria-current");
  });
  updateMobileNavigation();
  elements.txtViewer.replaceChildren(createTxtNavigation(index));
  elements.txtViewer.scrollTop = 0;
  const lines = state.txtChapters[index].text.split("\n");
  for (let start = 0; start < lines.length; start += 500) {
    const fragment = document.createDocumentFragment();
    for (const line of lines.slice(start, start + 500)) {
      const paragraph = document.createElement("p");
      paragraph.textContent = line;
      fragment.append(paragraph);
    }
    elements.txtViewer.append(fragment);
    if (start + 500 < lines.length) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (generation !== state.txtRenderGeneration) return;
    }
  }
  elements.txtViewer.append(createTxtNavigation(index));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  if (generation !== state.txtRenderGeneration) return;
  const maxScroll = Math.max(0, elements.txtViewer.scrollHeight - elements.txtViewer.clientHeight);
  elements.txtViewer.scrollTop = percent * maxScroll;
  state.txtRendering = false;
  state.txtReady = true;
  saveTxtProgress();
}

async function openTxtBook(record, generation) {
  let text;
  try {
    text = await TxtTools.decodeUtf8(record.blob);
  } catch (error) {
    throw new Error(record.fileName.toLowerCase().endsWith(".json")
      ? "JSON 不是有效的 UTF-8。"
      : "書籍不是有效的 UTF-8，請先使用 TXT 預處理工具轉碼。");
  }
  if (generation !== state.openGeneration) return;
  if (record.fileName.toLowerCase().endsWith(".json")) {
    text = TxtTools.parseBookJson(text).content;
  }
  const normalizedText = TxtTools.normalize(text);
  state.txtHasDetectedChapters = TxtTools.detectChapters(normalizedText).length > 0;
  state.txtChapters = TxtTools.readingChapters(normalizedText);
  buildTxtToc();
  let progress = null;
  try {
    const saved = localStorage.getItem(`reader_progress_${record.id}`);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.format === "txt" && Number.isInteger(parsed.chapterIndex)
          && parsed.chapterIndex >= 0 && parsed.chapterIndex < state.txtChapters.length
          && Number.isFinite(parsed.scrollPercent) && parsed.scrollPercent >= 0 && parsed.scrollPercent <= 1) {
        progress = parsed;
      }
    }
  } catch (error) {
    console.warn("無法讀取 TXT 閱讀進度。", error);
    setStatus(elements.readerStatus, "無法讀取先前的閱讀進度，將從頭開始。", "error");
  }
  elements.viewer.classList.add("hidden");
  elements.txtViewer.classList.remove("hidden");
  applyReaderSettings();
  await renderTxtChapter(progress ? progress.chapterIndex : 0, progress ? progress.scrollPercent : 0);
}

async function openBook(id) {
  if (state.opening) return;
  state.opening = true;
  const generation = ++state.openGeneration;
  try {
    const record = await getBook(id);
    if (generation !== state.openGeneration) return;
    if (!record) {
      throw new Error("找不到這本書，請重新整理書櫃。");
    }

    await releaseActiveBook();
    if (generation !== state.openGeneration) return;
    state.currentBookId = record.id;
    const lowerName = (record.fileName || "").toLowerCase();
    state.currentFormat = record.format || (lowerName.endsWith(".txt") || lowerName.endsWith(".json") ? "txt" : "epub");
    elements.readerBookTitle.textContent = record.title || record.fileName;
    elements.bookshelfView.classList.add("hidden");
    elements.readerView.classList.remove("hidden");
    setStatus(elements.readerStatus, "正在開啟書籍…");
    const isTxt = state.currentFormat === "txt";
    elements.previousButton.textContent = isTxt ? "上一章" : "上一頁";
    elements.previousButton.setAttribute("aria-label", isTxt ? "上一章" : "上一頁");
    elements.nextButton.textContent = isTxt ? "下一章" : "下一頁";
    elements.nextButton.setAttribute("aria-label", isTxt ? "下一章" : "下一頁");
    elements.previousButton.disabled = false;
    elements.nextButton.disabled = false;
    state.epubToc = [];
    state.epubChapterIndex = -1;
    updateMobileNavigation();
    if (isTxt) {
      await openTxtBook(record, generation);
      if (generation !== state.openGeneration) return;
      if (elements.readerStatus.dataset.kind !== "error") setStatus(elements.readerStatus, "");
      setTocOpen(false);
      return;
    }

    const ePub = getEpubConstructor();
    const buffer = await record.blob.arrayBuffer();
    if (generation !== state.openGeneration) return;
    const book = ePub(buffer);
    state.activeBook = book;
    await book.ready;
    if (generation !== state.openGeneration) return;

    state.rendition = book.renderTo("viewer", {
      width: "100%",
      height: "100%",
      flow: window.matchMedia("(max-width: 760px)").matches ? "scrolled-doc" : "paginated"
    });
    registerReaderThemes(state.rendition);
    applyReaderSettings();

    state.rendition.on("relocated", (location) => {
      updateEpubCurrentChapter(location);
      const cfi = location?.start?.cfi;
      if (!cfi) {
        return;
      }
      try {
        localStorage.setItem(`reader_progress_${record.id}`, cfi);
      } catch (error) {
        console.error("儲存閱讀進度失敗。", error);
        setStatus(elements.readerStatus, "閱讀進度無法儲存，請檢查瀏覽器儲存空間設定。", "error");
      }
    });

    const navigation = await book.loaded.navigation;
    if (generation !== state.openGeneration) return;
    elements.tocList.replaceChildren();
    state.epubToc = [];
    if (Array.isArray(navigation.toc) && navigation.toc.length > 0) {
      buildToc(navigation.toc);
    } else {
      const empty = document.createElement("p");
      empty.className = "toc-empty";
      empty.textContent = "這本書沒有目錄資訊。";
      elements.tocList.append(empty);
    }

    let savedCfi = null;
    try {
      savedCfi = localStorage.getItem(`reader_progress_${record.id}`);
    } catch (error) {
      console.error("讀取閱讀進度失敗。", error);
      setStatus(elements.readerStatus, "無法讀取先前的閱讀進度，將從頭開始。", "error");
    }
    await state.rendition.display(savedCfi && savedCfi.startsWith("epubcfi(") ? savedCfi : undefined);
    if (generation !== state.openGeneration) return;
    updateEpubCurrentChapter(state.rendition.currentLocation());
    if (elements.readerStatus.dataset.kind !== "error") {
      setStatus(elements.readerStatus, "");
    }
    setTocOpen(false);
  } catch (error) {
    if (generation !== state.openGeneration) return;
    console.error("開啟書籍失敗。", error);
    await releaseActiveBook();
    elements.readerView.classList.add("hidden");
    elements.bookshelfView.classList.remove("hidden");
    setStatus(elements.bookshelfStatus, `無法開啟這本書：${error.message}`, "error");
  } finally {
    if (generation === state.openGeneration) state.opening = false;
  }
}

async function releaseActiveBook() {
  saveTxtProgress();
  if (state.txtTimer) window.clearTimeout(state.txtTimer);
  state.txtTimer = null;
  state.txtRenderGeneration += 1;
  state.txtRendering = false;
  state.txtReady = false;
  state.txtChapters = [];
  state.txtHasDetectedChapters = false;
  state.txtIndex = 0;
  state.epubToc = [];
  state.epubChapterIndex = -1;
  const book = state.activeBook;
  state.activeBook = null;
  state.rendition = null;
  state.epubLineHeightApplied = false;
  state.currentBookId = null;
  state.currentFormat = null;
  elements.viewer.replaceChildren();
  elements.viewer.classList.remove("hidden");
  elements.txtViewer.replaceChildren();
  elements.txtViewer.classList.add("hidden");
  elements.tocList.replaceChildren();

  if (book) {
    try {
      await book.destroy();
    } catch (error) {
      console.error("釋放 EPUB 閱讀器資源失敗。", error);
    }
  }
}

async function returnToBookshelf() {
  state.openGeneration += 1;
  state.opening = false;
  await releaseActiveBook();
  elements.readerView.classList.add("hidden");
  elements.bookshelfView.classList.remove("hidden");
  setTocOpen(false);
}

function changeFontSize(amount) {
  state.settings.fontSize = Math.min(36, Math.max(12, state.settings.fontSize + amount));
  saveSettings();
  applyReaderSettings();
}

function toggleTheme() {
  const themeIndex = READER_THEMES.findIndex((theme) => theme.id === state.settings.theme);
  state.settings.theme = READER_THEMES[(themeIndex + 1) % READER_THEMES.length].id;
  saveSettings();
  applyReaderSettings();
}

function changePage(direction) {
  if (state.currentFormat === "txt") {
    renderTxtChapter(state.txtIndex + (direction === "next" ? 1 : -1));
    return;
  }
  if (!state.rendition) {
    return;
  }

  if (window.matchMedia("(max-width: 760px)").matches && state.epubToc.length) {
    const nextIndex = state.epubChapterIndex + (direction === "next" ? 1 : -1);
    const entry = state.epubToc[nextIndex];
    if (!entry) return;
    Promise.resolve(state.rendition.display(entry.href)).catch((error) => {
      console.error("切換 EPUB 章節失敗。", error);
      setStatus(elements.readerStatus, "切換章節失敗，請稍後再試。", "error");
    });
    return;
  }

  const pageChange = direction === "next"
    ? state.rendition.next()
    : state.rendition.prev();
  Promise.resolve(pageChange).catch((error) => {
    console.error("翻頁失敗。", error);
    setStatus(elements.readerStatus, "翻頁失敗，請稍後再試。", "error");
  });
}

function handleKeyboardNavigation(event) {
  if (!state.currentFormat || elements.readerView.classList.contains("hidden")) {
    return;
  }
  if (event.key === "Escape" && elements.readerControls.classList.contains("is-open")) {
    setReaderControlsOpen(false);
    elements.readerControlsToggle.focus();
    return;
  }
  if (event.target instanceof HTMLElement
      && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(event.target.tagName))) {
    return;
  }

  if (event.key === "ArrowLeft") {
    event.preventDefault();
    changePage("previous");
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    changePage("next");
  }
}

async function initialize() {
  elements.importCloudButton.addEventListener("click", importCloudBooks);
  elements.importLocalButton.addEventListener("click", () => elements.localFileInput.click());
  elements.localFileInput.addEventListener("change", () => {
    if (elements.localFileInput.files?.length) {
      importLocalBooks(Array.from(elements.localFileInput.files));
    }
  });
  elements.backButton.addEventListener("click", returnToBookshelf);
  elements.readerControlsToggle.addEventListener("click", () => {
    setReaderControlsOpen(!elements.readerControls.classList.contains("is-open"));
  });
  document.addEventListener("click", (event) => {
    if (event.target instanceof Node
        && !elements.readerControls.contains(event.target)
        && event.target !== elements.readerControlsToggle) {
      setReaderControlsOpen(false);
    }
  });
  elements.previousButton.addEventListener("click", () => changePage("previous"));
  elements.nextButton.addEventListener("click", () => changePage("next"));
  elements.mobilePreviousButton.addEventListener("click", () => changePage("previous"));
  elements.mobileNextButton.addEventListener("click", () => changePage("next"));
  elements.tocButton.addEventListener("click", () => {
    setTocOpen(elements.tocPanel.classList.contains("hidden"));
  });
  elements.closeTocButton.addEventListener("click", () => setTocOpen(false));
  elements.fontDecreaseButton.addEventListener("click", () => changeFontSize(-2));
  elements.fontIncreaseButton.addEventListener("click", () => changeFontSize(2));
  elements.lineHeight.addEventListener("change", () => {
    state.settings.lineHeight = elements.lineHeight.value ? Number(elements.lineHeight.value) : null;
    saveSettings();
    applyReaderSettings();
  });
  elements.themeButton.addEventListener("click", toggleTheme);
  elements.txtViewer.addEventListener("scroll", scheduleTxtProgress);
  window.addEventListener("resize", updateMobileNavigation);
  document.addEventListener("keydown", handleKeyboardNavigation);
  window.addEventListener("pagehide", saveTxtProgress);
  initializePreprocessor();

  try {
    applyReaderSettings();
    await renderBookshelf();
  } catch (error) {
    console.error("初始化本機書櫃失敗。", error);
    setStatus(elements.bookshelfStatus, `無法讀取本機書櫃：${error.message}`, "error");
  }

  if (typeof window.ePub !== "function" || typeof window.JSZip !== "function") {
    setStatus(elements.bookshelfStatus, "EPUB 相依套件載入失敗；TXT 閱讀仍可使用。", "error");
  }
}

initialize();

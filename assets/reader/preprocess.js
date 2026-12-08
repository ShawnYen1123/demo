"use strict";

function initializePreprocessor() {
  const dialog = document.getElementById("preprocessDialog");
  const fileInput = document.getElementById("preprocessFile");
  const encoding = document.getElementById("preprocessEncoding");
  const size = document.getElementById("preprocessSize");
  const customSize = document.getElementById("customSize");
  const customLabel = document.getElementById("customSizeLabel");
  const format = document.getElementById("preprocessFormat");
  const status = document.getElementById("preprocessStatus");
  const preview = document.getElementById("encodingPreview");
  const summary = document.getElementById("preprocessSummary");
  const results = document.getElementById("preprocessResults");
  const save = document.getElementById("saveDirectory");
  let buffer = null;
  let file = null;
  let text = null;
  let chapters = [];
  let parts = [];
  let generation = 0;
  const urls = new Set();

  function revokeUrls() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }

  function resetResults() {
    parts = [];
    results.replaceChildren();
    summary.textContent = "";
    save.classList.add("hidden");
    revokeUrls();
  }

  function showError(message) {
    status.textContent = message;
    status.dataset.kind = "error";
  }

  function formatSize(value) {
    return value >= 1024 * 1024
      ? `${(value / (1024 * 1024)).toFixed(2)} MB`
      : `${(value / 1024).toFixed(2)} KB`;
  }

  function createDownload(part, type) {
    const button = document.createElement("button");
    button.className = "button button-secondary";
    button.type = "button";
    button.textContent = `下載 ${part.title}.${type}`;
    button.addEventListener("click", () => {
      const blob = new Blob([part[type]], {
        type: type === "txt" ? "text/plain;charset=utf-8" : "application/json;charset=utf-8"
      });
      const url = URL.createObjectURL(blob);
      urls.add(url);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${part.title}.${type}`;
      document.body.append(link);
      link.click();
      link.remove();
    });
    return button;
  }

  function updatePreview() {
    resetResults();
    customLabel.classList.toggle("hidden", size.value !== "custom");
    if (text === null) return;
    const megabytes = Number(size.value === "custom" ? customSize.value : size.value);
    if (!Number.isFinite(megabytes) || megabytes < 0.1 || megabytes > 20) {
      showError("目標大小必須介於 0.1 MB 和 20 MB。");
      return;
    }
    const target = Math.floor(megabytes * 1024 * 1024);
    const base = file.name.replace(/\.txt$/i, "");
    parts = TxtTools.pack(text, chapters, base, target, format.value);
    status.dataset.kind = "info";
    status.textContent = "請確認解碼預覽和切分結果。";
    summary.textContent = `選用編碼：${encoding.options[encoding.selectedIndex].text}；原檔 ${formatSize(file.size)}；${TxtTools.count(text).toLocaleString()} 字；偵測 ${chapters.length} 章；預計 ${parts.length} 個分檔。`;
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      const container = document.createElement("section");
      container.className = "preprocess-part";
      const heading = document.createElement("h3");
      const names = format.value === "both"
        ? `${part.title}.txt / ${part.title}.json`
        : `${part.title}.${format.value}`;
      heading.textContent = names + (part.oversized ? " — 超過目標大小" : "");
      if (part.oversized) heading.className = "oversized";
      const detail = document.createElement("p");
      const range = part.titles.length > 1
        ? `${part.titles[0]} ～ ${part.titles[part.titles.length - 1]}`
        : part.titles[0];
      const sizes = [];
      if (format.value !== "json") sizes.push(`TXT ${formatSize(part.txtSize)}`);
      if (format.value !== "txt") sizes.push(`JSON ${formatSize(part.jsonSize)}`);
      const chapterInfo = chapters.length
        ? `${range}（共 ${part.titles.length} 個章節或片段）`
        : "未偵測章節（依換行切分）";
      detail.textContent = `${chapterInfo}；${part.count.toLocaleString()} 字；${sizes.join("、")}`;
      const list = document.createElement("details");
      const label = document.createElement("summary");
      label.textContent = "展開章節明細";
      const items = document.createElement("ul");
      for (const title of part.titles) {
        const item = document.createElement("li");
        item.textContent = title;
        items.append(item);
      }
      list.append(label, items);
      container.append(heading, detail, list);
      if (format.value !== "json") container.append(createDownload(part, "txt"));
      if (format.value !== "txt") container.append(createDownload(part, "json"));
      fragment.append(container);
    }
    results.append(fragment);
    save.classList.toggle("hidden", typeof window.showDirectoryPicker !== "function");
  }

  function decode() {
    resetResults();
    text = null;
    preview.value = "";
    if (!buffer) return;
    let decoded;
    try {
      decoded = new TextDecoder(encoding.value, { fatal: true }).decode(buffer);
    } catch (error) {
      console.error("解碼 TXT 失敗。", error);
      showError("無法以所選編碼解碼，請選擇其他編碼。");
      return;
    }
    text = TxtTools.normalize(decoded);
    chapters = TxtTools.detectChapters(text);
    preview.value = text.slice(0, 3000);
    updatePreview();
  }

  document.getElementById("preprocessButton").addEventListener("click", () => dialog.showModal());
  document.getElementById("closePreprocess").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", revokeUrls);
  fileInput.addEventListener("change", async () => {
    const token = ++generation;
    resetResults();
    buffer = null;
    file = fileInput.files[0] || null;
    text = null;
    preview.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".txt")) {
      showError("請選擇 TXT 檔案。");
      return;
    }
    try {
      status.dataset.kind = "info";
      status.textContent = "正在讀取檔案，較大的檔案可能需要較長時間。";
      const data = await file.arrayBuffer();
      if (token !== generation) return;
      buffer = data;
      encoding.value = "utf-8";
      decode();
    } catch (error) {
      if (token !== generation) return;
      console.error("讀取 TXT 失敗。", error);
      showError("讀取檔案失敗，請重新選擇。");
    }
  });
  encoding.addEventListener("change", decode);
  size.addEventListener("change", updatePreview);
  customSize.addEventListener("input", updatePreview);
  format.addEventListener("change", updatePreview);
  save.addEventListener("click", async () => {
    if (!parts.length || !window.confirm("將寫入所有分檔；資料夾中相同檔名會被覆蓋。是否繼續？")) return;
    const exports = parts.flatMap((part) => {
      const types = format.value === "both" ? ["txt", "json"] : [format.value];
      return types.map((type) => ({ name: `${part.title}.${type}`, content: part[type] }));
    });
    save.disabled = true;
    let written = 0;
    try {
      const directory = await window.showDirectoryPicker();
      for (const item of exports) {
        const handle = await directory.getFileHandle(item.name, { create: true });
        const writable = await handle.createWritable();
        try {
          await writable.write(item.content);
          await writable.close();
        } catch (error) {
          try {
            await writable.abort();
          } catch (abortError) {
            console.error("無法中止未完成的檔案寫入。", abortError);
          }
          throw error;
        }
        written += 1;
      }
      status.dataset.kind = "success";
      status.textContent = `已寫入 ${written} 個檔案。`;
    } catch (error) {
      console.error("批次匯出未完成。", error);
      showError(`批次匯出未完成：已寫入 ${written} / ${exports.length} 個檔案（${error.message}）。`);
    } finally {
      save.disabled = false;
    }
  });
  window.addEventListener("pagehide", revokeUrls);
}

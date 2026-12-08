"use strict";

const TxtTools = (() => {
  const encoder = new TextEncoder();
  const heading = /^(?:【|\[)?第\s*[零〇一二三四五六七八九十百千萬万兩两壹貳贰參叁肆伍陸陆柒捌玖拾佰仟\d０-９]+\s*[章回節节卷部集篇](?:[：:\s　、.\-】\]].*|[^\s。！？!?，,]{1,30})?$|^(?:Chapter|Ch\.?)\s*\d+(?:[：:\s　.\-].*)?$|^(?:序章|序言|楔子|前言|引子|尾聲|尾声|後記|后记|番外)(?:[：:\s　、.\-].*)?$/i;

  function normalize(text) {
    return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  }

  function count(text) {
    let total = 0;
    for (const character of text) total += 1;
    return total;
  }

  function detectChapters(text) {
    const matches = [];
    const lines = /[^\n]*(?:\n|$)/g;
    let match;
    while ((match = lines.exec(text)) && match[0]) {
      const title = match[0].replace(/\n$/, "").trim();
      if (count(title) <= 50 && heading.test(title)) {
        matches.push({ start: match.index, title });
      }
    }
    if (!matches.length) return [];
    const chapters = [];
    if (text.slice(0, matches[0].start).trim()) {
      chapters.push({ title: "序 / 前言", text: text.slice(0, matches[0].start) });
    } else {
      matches[0].start = 0;
    }
    for (let i = 0; i < matches.length; i += 1) {
      chapters.push({
        title: matches[i].title,
        text: text.slice(matches[i].start, i + 1 < matches.length ? matches[i + 1].start : text.length)
      });
    }
    return chapters;
  }

  function linesOf(text) {
    return text.match(/[^\n]*\n|[^\n]+$/g) || [];
  }

  function readingChapters(text) {
    const chapters = detectChapters(text);
    if (chapters.length) return chapters;
    const chunks = [];
    let current = "";
    let currentLength = 0;
    for (const line of linesOf(text)) {
      const lineLength = count(line);
      if (current && currentLength + lineLength > 8000) {
        chunks.push({ title: `第 ${chunks.length + 1} 部分`, text: current });
        current = "";
        currentLength = 0;
      }
      current += line;
      currentLength += lineLength;
    }
    if (current || !chunks.length) chunks.push({ title: `第 ${chunks.length + 1} 部分`, text: current });
    return chunks;
  }

  function output(base, index, width, text, format) {
    const title = `${base}_part${String(index).padStart(width, "0")}`;
    if (format === "json") {
      return JSON.stringify({ fileName: `${title}.txt`, title, format: "txt", content: text });
    }
    return text;
  }

  function bytes(text) {
    return encoder.encode(text).length;
  }

  function pack(text, chapters, base, target, format, width = 2) {
    const parts = [];
    let pieces = [];
    let txtBytes = 0;
    let jsonBytes = 0;
    const usesTxt = format !== "json";
    const usesJson = format !== "txt";

    function sizeWith(piece) {
      const txt = txtBytes + bytes(piece);
      const json = jsonBytes + bytes(JSON.stringify(piece)) - 2;
      const overhead = bytes(output(base, parts.length + 1, width, "", "json"));
      return Math.max(usesTxt ? txt : 0, usesJson ? overhead + json : 0);
    }
    function add(piece, chapter) {
      pieces.push({ text: piece, chapter });
      txtBytes += bytes(piece);
      jsonBytes += bytes(JSON.stringify(piece)) - 2;
    }
    function flush() {
      if (!pieces.length) return;
      const content = pieces.map((piece) => piece.text).join("");
      const titles = [...new Set(pieces.map((piece) => piece.chapter))].map((chapter) => chapter.title);
      parts.push({ content, titles, count: count(content) });
      pieces = [];
      txtBytes = 0;
      jsonBytes = 0;
    }
    const units = chapters.length ? chapters : [{ title: "未偵測章節", text }];
    for (const chapter of units) {
      if (pieces.length && sizeWith(chapter.text) > target) flush();
      if (sizeWith(chapter.text) <= target) {
        add(chapter.text, chapter);
        continue;
      }
      for (const line of linesOf(chapter.text)) {
        if (pieces.length && sizeWith(line) > target) flush();
        add(line, chapter);
      }
      flush();
    }
    flush();
    if (!parts.length) parts.push({ content: "", titles: ["空白檔案"], count: 0 });
    const neededWidth = Math.max(2, String(parts.length).length);
    if (neededWidth > width) return pack(text, chapters, base, target, format, neededWidth);
    return parts.map((part, index) => {
      const title = `${base}_part${String(index + 1).padStart(width, "0")}`;
      const txt = output(base, index + 1, width, part.content, "txt");
      const json = output(base, index + 1, width, part.content, "json");
      const txtSize = bytes(txt);
      const jsonSize = bytes(json);
      return {
        ...part, title, txt, json, txtSize, jsonSize,
        oversized: (usesTxt && txtSize > target) || (usesJson && jsonSize > target)
      };
    });
  }

  async function decodeUtf8(blob) {
    return new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer());
  }

  function parseBookJson(text) {
    let data;
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (error) {
      throw new Error("非有效書籍 JSON 檔案");
    }
    if (!data || typeof data !== "object" || Array.isArray(data)
        || data.format !== "txt" || typeof data.content !== "string") {
      throw new Error("非有效書籍 JSON 檔案");
    }
    return data;
  }

  return { normalize, count, detectChapters, readingChapters, pack, decodeUtf8, parseBookJson };
})();

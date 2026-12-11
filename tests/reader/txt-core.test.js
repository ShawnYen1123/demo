"use strict";

(async () => {
  const tests = [];
  function test(name, fn) { tests.push({ name, fn }); }
  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  test("normalization and chapter boundaries preserve text", () => {
    const text = TxtTools.normalize("\uFEFF簡介\r\n第一章 開始\r<系統>\n第二章 終\n內容");
    const chapters = TxtTools.detectChapters(text);
    assert(chapters.map((chapter) => chapter.title).join("|") === "序 / 前言|第一章 開始|第二章 終", "chapter titles");
    assert(chapters.map((chapter) => chapter.text).join("") === text, "chapter text changed");
    const leading = TxtTools.detectChapters("\n  \n第一章\n內容");
    assert(leading.length === 1 && leading[0].text.startsWith("\n  \n"), "whitespace prefix");
  });

  test("unchaptered reading chunks preserve lines and Unicode", () => {
    const text = "😀\n".repeat(9000);
    const chapters = TxtTools.readingChapters(text);
    assert(chapters.length > 1 && chapters.map((chapter) => chapter.text).join("") === text, "fallback chunks");
    assert(chapters.every((chapter, index) => chapter.title === `第 ${index + 1} 部分`), "fallback chunks are not actual chapters");
    assert(TxtTools.count("😀a") === 2, "Unicode count");
  });

  test("chapter count follows detected Chinese and Arabic chapter headings", () => {
    const text = "序言\n第一章 開始\n內容\n第 2 章：繼續\n內容\n第３章 結束\n";
    const chapters = TxtTools.detectChapters(text);
    assert(chapters.length === 4, "expected preface and three explicit chapters");
    assert(chapters.slice(1).map((chapter) => chapter.title).join("|") === "第一章 開始|第 2 章：繼續|第３章 結束", "chapter headings");
    assert(chapters.map((chapter) => chapter.text).join("") === text, "chapter count changed source content");
  });

  test("chapter packing uses exact TXT and JSON sizes", () => {
    const text = "前言\n" + Array.from({ length: 10 }, (_, i) =>
      `第${i + 1}章 章節\n${"引號\"與反斜線\\".repeat(10)}\n`).join("");
    const chapters = TxtTools.detectChapters(text);
    for (const format of ["txt", "json", "both"]) {
      const parts = TxtTools.pack(text, chapters, "測試", 450, format);
      assert(parts.map((part) => part.content).join("") === text, `${format} round trip`);
      for (const part of parts) {
        assert(part.txtSize === new Blob([part.txt]).size, "TXT size");
        assert(part.jsonSize === new Blob([part.json]).size, "JSON size");
        assert(JSON.parse(part.json).content === part.content, "JSON content");
        assert(!part.oversized, "unexpected oversize");
      }
    }
  });

  test("oversized lines remain intact and report oversize", () => {
    const text = `第一章\n${"字".repeat(200)}\n結尾`;
    const parts = TxtTools.pack(text, TxtTools.detectChapters(text), "書", 150, "both");
    assert(parts.map((part) => part.content).join("") === text, "oversize round trip");
    assert(parts.some((part) => part.oversized && part.content.includes("字".repeat(200))), "oversize warning");
  });

  test("part names use enough digits above 99", () => {
    const text = "abcdefghij\n".repeat(110);
    const parts = TxtTools.pack(text, [], "書", 11, "txt");
    assert(parts.length === 110 && parts[0].title.endsWith("part001") && parts[109].title.endsWith("part110"), "part numbering");
  });

  test("invalid JSON and invalid UTF-8 are rejected", async () => {
    let jsonRejected = false;
    try { TxtTools.parseBookJson('{"format":"txt","content":1}'); } catch (error) { jsonRejected = true; }
    assert(jsonRejected, "invalid JSON book");
    let utf8Rejected = false;
    try { await TxtTools.decodeUtf8(new Blob([new Uint8Array([0xff])])); } catch (error) { utf8Rejected = true; }
    assert(utf8Rejected, "invalid UTF-8");
  });

  const failures = [];
  for (const item of tests) {
    try { await item.fn(); } catch (error) { failures.push(`${item.name}: ${error.message}`); }
  }
  document.getElementById("result").textContent = failures.length
    ? `FAIL\n${failures.join("\n")}`
    : `PASS: ${tests.length} tests`;
})();

// Run after npm run build. Set CHROME_BIN if Chromium is installed elsewhere.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { preview } from "vite";

const browser = process.env.CHROME_BIN ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/chromium", "/usr/bin/google-chrome",
].find(existsSync);

async function waitFor(check) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(50);
  }
  assert.fail(`Timed out waiting for ${check}`);
}

// Use Chromium's native input events so the browser performs default button activation.
async function openDashboard(t, bootstrap) {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.close());
  const prefix = resolve(tmpdir(), "tenggat-test-");
  const profile = await mkdtemp(prefix);
  const child = spawn(browser, [
    "--headless", "--no-first-run", "--disable-background-networking", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  const exited = once(child, "exit");
  let socket;
  t.after(async () => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ id: 0, method: "Browser.close" }));
      socket.close();
    } else if (child.exitCode === null) child.kill();
    await exited;
    assert.ok(resolve(profile).startsWith(prefix));
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  });

  const port = await waitFor(async () => {
    assert.equal(child.exitCode, null, "Chromium exited during startup");
    const info = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    return Number(info.split("\n")[0]);
  });
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find(page => page.type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  let id = 0;
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const requestId = ++id;
      function receive(event) {
        const reply = JSON.parse(event.data);
        if (reply.id !== requestId) return;
        socket.removeEventListener("message", receive);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      }
      socket.addEventListener("message", receive);
      socket.send(JSON.stringify({ id: requestId, method, params }));
    });
  }
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) assert.fail(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async function press(key, windowsVirtualKeyCode, modifiers = 0) {
    const event = { key, windowsVirtualKeyCode, modifiers };
    await send("Input.dispatchKeyEvent", { type: "keyDown", ...event, text: key === "Enter" ? "\r" : "" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false });
  if (bootstrap) {
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${bootstrap.toString()})()` });
  }
  await send("Page.navigate", { url });
  await waitFor(() => evaluate(bootstrap ? '!!document.querySelector("main h1")' : '!!document.querySelector(".mountain")'));
  await evaluate("document.fonts.ready.then(() => true)");
  async function click(selector) {
    const { x, y } = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element.scrollIntoView({ block: "nearest" });
      const rect = element.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }
  return { send, evaluate, press, click };
}

test("dashboard in Chromium", { skip: !browser && "Set CHROME_BIN to run" }, async t => {
  const { send, evaluate, press, click } = await openDashboard(t);

  for (const height of [1080, 1050]) {
    await t.test(`1920x${height} fits the viewport`, async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 1920, height, deviceScaleFactor: 1, mobile: false });
      assert.equal(await evaluate("document.documentElement.scrollHeight"), height);
    });
  }

  for (const method of ["Enter", "click"]) {
    await t.test(`search via ${method} keeps details open and Escape restores focus`, async () => {
      await evaluate(`document.querySelector('[aria-label="Cari tugas"]').focus()`);
      await press("k", 75, 2);
      await waitFor(() => evaluate('document.activeElement.matches(".search input")'));
      await send("Input.insertText", { text: "jaringan" });
      await waitFor(() => evaluate('document.querySelectorAll(".search .result").length === 1'));
      if (method === "Enter") {
        assert.equal(await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
          key: "Enter", bubbles: true, cancelable: true, isComposing: true,
        }))`), true);
        await press("ArrowDown", 40);
        assert.equal(await evaluate('document.activeElement.matches(".result")'), true);
        await press("ArrowUp", 38);
        assert.equal(await evaluate('document.activeElement.matches(".search input")'), true);
        await press("Enter", 13);
      } else {
        await click(".search .result");
      }
      await waitFor(() => evaluate('!document.querySelector(".search")'));
      assert.equal(await evaluate('document.querySelector("dialog[open] .detail h3")?.textContent'),
        "Laporan Jaringan Komputer");
      await press("Escape", 27);
      await waitFor(() => evaluate('!document.querySelector("dialog")'));
      assert.equal(await evaluate("document.activeElement.ariaLabel"), "Cari tugas");
    });
  }

  await t.test("creating a task cannot overwrite duplicate IDs before explicit recovery", async () => {
    const raw = await evaluate(`(() => {
      const tasks = JSON.parse(localStorage.getItem("tenggat.preview.v1"));
      tasks[1].id = tasks[0].id;
      const raw = JSON.stringify(tasks);
      localStorage.setItem("tenggat.preview.v1", raw);
      return raw;
    })()`);
    await send("Page.reload");
    await waitFor(() => evaluate('!!document.querySelector("main [role=alert]")'));
    await click(".header-actions .primary");
    await waitFor(() => evaluate('document.activeElement.matches(".task-form input")'));
    await send("Input.insertText", { text: "Draft" });
    await click(".task-form [type=submit]");
    assert.equal(await evaluate('localStorage.getItem("tenggat.preview.v1")'), raw);
    assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
    await click("dialog [role=alert] button");
    assert.equal(await evaluate('localStorage.getItem("tenggat.preview.v1.backup.1")'), raw);
    assert.equal(await evaluate('document.querySelector(".task-form input").value'), "Draft");

    const repaired = await evaluate('localStorage.getItem("tenggat.preview.v1")');
    assert.equal(new Set(JSON.parse(repaired).map(task => task.id)).size, 3);
    await evaluate(`Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError") }`);
    await click(".task-form [type=submit]");
    await waitFor(() => evaluate('!!document.querySelector("dialog [role=alert]")'));
    assert.equal(await evaluate('localStorage.getItem("tenggat.preview.v1")'), repaired);
    assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
    assert.equal(await evaluate('document.querySelector(".task-form input").value'), "Draft");
  });
});

// This bootstrap runs only in the ephemeral test profile. Exercise the native adapter
// with deterministic IPC delays and errors, independently from the SQLite tests.
function mockDesktop() {
  window.isTauri = true;
  window.calls = [];
  window.__TAURI_INTERNALS__ = {
    invoke(name, args) {
      window.calls.push({ name, args });
      return new Promise((resolve, reject) => {
        window.resolveCall = resolve;
        window.rejectCall = reject;
      });
    },
  };
  localStorage.setItem("tenggat.demo.v1", "  []  ");
  localStorage.setItem("tenggat.demo.v1.backup.1", "original backup");
  localStorage.setItem("tenggat.reducedMotion", "true");
}

const desktopOptions = { skip: !browser && "Set CHROME_BIN to run" };

test("desktop waits for initialization, reads raw legacy data and retries without browser fallback", desktopOptions, async t => {
  const { evaluate, click } = await openDashboard(t, mockDesktop);
  assert.equal(await evaluate('document.querySelector("main [role=status]").textContent'), "Memuat tugas…");
  assert.equal(await evaluate('!!document.querySelector(".mountain")'), false);
  assert.equal(await evaluate('document.querySelector(".header-actions .primary").disabled'), true);
  assert.equal(await evaluate("calls[0].name"), "initialize_database");
  await evaluate('rejectCall({code:"busy",message:"Basis data terkunci."})');
  await waitFor(() => evaluate('!!document.querySelector("main [role=alert] button")'));
  assert.equal(await evaluate('localStorage.getItem("tenggat.preview.v1")'), null);
  await click("main [role=alert] button");
  await waitFor(() => evaluate("calls.length === 2"));
  await evaluate("resolveCall({migrated:false,tasks:[]})");
  await waitFor(() => evaluate("calls.length === 3"));
  assert.deepEqual(await evaluate("calls[2]"), {
    name: "transfer_tasks", args: { source: { kind: "legacy", raw: "  []  " }, confirmation: null },
  });
  await evaluate('resolveCall({kind:"ready",state:{migrated:true,tasks:[]}})');
  await waitFor(() => evaluate('!!document.querySelector(".mountain")'));
  assert.equal(await evaluate('document.querySelectorAll(".task-row").length'), 0);
  assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1")'), "  []  ");
  assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1.backup.1")'), "original backup");
  assert.equal(await evaluate('localStorage.getItem("tenggat.reducedMotion")'), "true");
});

test("desktop prevents duplicate submissions, keeps failed drafts and only acknowledges committed data", desktopOptions, async t => {
  const { evaluate, send, click } = await openDashboard(t, mockDesktop);
  await evaluate("resolveCall({migrated:true,tasks:[]})");
  await waitFor(() => evaluate('!!document.querySelector(".mountain")'));
  assert.equal(await evaluate("calls.length"), 1);
  await click(".header-actions .primary");
  await waitFor(() => evaluate('document.activeElement.matches(".task-form input")'));
  await send("Input.insertText", { text: "Draft offline" });
  await evaluate('document.querySelector("form").requestSubmit();document.querySelector("form").requestSubmit()');
  await waitFor(() => evaluate('document.querySelector(".task-form [type=submit]").disabled'));
  assert.equal(await evaluate("calls.length"), 2);
  assert.equal(await evaluate("calls[1].args.change.kind"), "create");
  assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
  await evaluate('rejectCall({code:"storage",message:"Ruang penyimpanan habis."})');
  await waitFor(() => evaluate('!!document.querySelector("dialog [role=alert]")'));
  assert.equal(await evaluate('document.querySelector(".task-form input").value'), "Draft offline");
  assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
  assert.equal(await evaluate('localStorage.getItem("tenggat.preview.v1")'), null);
  await click(".task-form [type=submit]");
  await waitFor(() => evaluate("calls.length === 3"));
  assert.equal(await evaluate("calls[2].args.change.task.id === calls[1].args.change.task.id"), true);
  await evaluate("resolveCall({task:calls[2].args.change.task,revision:1})");
  await waitFor(() => evaluate('!!document.querySelector(".toast")'));
  assert.equal(await evaluate('document.querySelector(".task-title").textContent'), "Draft offline");
  await evaluate('document.querySelector(".complete").click();document.querySelector(".complete").click()');
  assert.equal(await evaluate("calls.length"), 4);
  assert.equal(await evaluate("calls[3].args.change.revision"), 1);
  await evaluate("resolveCall({task:calls[3].args.change.task,revision:2})");
  await waitFor(() => evaluate('!document.querySelector(".task-title")'));
  assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1")'), "  []  ");
});

test("desktop preview can be cancelled without applying a file import", desktopOptions, async t => {
  const { evaluate, click } = await openDashboard(t, mockDesktop);
  await evaluate("resolveCall({migrated:true,tasks:[]})");
  await waitFor(() => evaluate('!!document.querySelector(".mountain")'));
  await click('[aria-label="Pengaturan"]');
  await waitFor(() => evaluate('!!document.querySelector("[type=file]")'));
  await evaluate(`(() => {
    const picker = document.querySelector("[type=file]");
    const files = new DataTransfer();
    files.items.add(new File(["[]"],"test.json",{type:"application/json"}));
    picker.files = files.files;
    picker.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await waitFor(() => evaluate("calls.length === 2"));
  assert.deepEqual(await evaluate("calls[1].args"), { source: { kind: "file", raw: "[]" }, confirmation: null });
  await evaluate(`resolveCall({kind:"review",token:"cancel",counts:{new:0,identical:0,deleted:0,conflicts:0,
    invalid:0,duplicateTasks:0,duplicateSteps:0,malformed:false},preview:[]})`);
  await waitFor(() => evaluate(`!!document.querySelector('[aria-label="Tinjau impor"]')`));
  await click('[aria-label="Tinjau impor"] .secondary');
  await waitFor(() => evaluate(`!document.querySelector('[aria-label="Tinjau impor"]')`));
  assert.equal(await evaluate("calls.length"), 2);
});

test("denied legacy access keeps desktop writes locked until a successful reread", desktopOptions, async t => {
  const { evaluate, click } = await openDashboard(t, mockDesktop);
  await evaluate(`
    window.readOriginal = Storage.prototype.getItem;
    Storage.prototype.getItem = () => { throw new DOMException("Denied", "SecurityError"); };
    resolveCall({migrated:false,tasks:[]});
  `);
  await waitFor(() => evaluate('!!document.querySelector("main [role=alert]")'));
  assert.equal(await evaluate("calls.length"), 1);
  assert.equal(await evaluate('document.querySelector(".header-actions .primary").disabled'), true);
  await evaluate("Storage.prototype.getItem = readOriginal");
  await click("main [role=alert] button");
  await waitFor(() => evaluate("calls.length === 2"));
  await evaluate("resolveCall({migrated:false,tasks:[]})");
  await waitFor(() => evaluate("calls.length === 3"));
  assert.equal(await evaluate("calls[2].args.source.raw"), "  []  ");
  await evaluate('resolveCall({kind:"ready",state:{migrated:true,tasks:[]}})');
  await waitFor(() => evaluate('!document.querySelector(".header-actions .primary").disabled'));
  assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1")'), "  []  ");
});

test("desktop recovery requires confirmation, preserves original data and retries a failed backup", desktopOptions, async t => {
  const { evaluate, click } = await openDashboard(t, mockDesktop);
  await evaluate(`
    window.fixture = {id:"old",title:"Tugas lama",category:"Kuliah",deadline:1900000000123,done:false,subtasks:[]};
    localStorage.setItem("tenggat.demo.v1",JSON.stringify([fixture,null]));
    resolveCall({migrated:false,tasks:[]});
  `);
  await waitFor(() => evaluate("calls.length === 2"));
  await evaluate(`resolveCall({kind:"review",token:"legacy",counts:{new:1,identical:0,deleted:0,conflicts:0,
    invalid:1,duplicateTasks:0,duplicateSteps:0,malformed:false},preview:[fixture]})`);
  await waitFor(() => evaluate('!!document.querySelector("main details")'));
  assert.equal(await evaluate('document.querySelector("main details li").textContent'), "Tugas lama · Kuliah");
  assert.equal(await evaluate('document.querySelector(".header-actions .primary").disabled'), true);
  assert.equal(await evaluate("calls.length"), 2);
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 3"));
  assert.equal(await evaluate("calls[2].args.confirmation.resolution"), "skip");
  assert.equal(await evaluate("calls[2].args.confirmation.token"), "legacy");
  await evaluate('rejectCall({code:"backup",message:"Cadangan gagal dibuat."})');
  await waitFor(() => evaluate('!!document.querySelector("main [role=alert]")'));
  assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 4"));
  await evaluate('resolveCall({kind:"ready",state:{migrated:true,tasks:[{task:fixture,revision:1}]}})');
  await waitFor(() => evaluate('!!document.querySelector(".task-title")'));
  assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1") === JSON.stringify([fixture,null])'), true);
  assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1.backup.1")'), "original backup");
});

test("a stale file review keeps the original JSON and requires fresh consent after retry", desktopOptions, async t => {
  const { evaluate, click } = await openDashboard(t, mockDesktop);
  await evaluate("resolveCall({migrated:true,tasks:[]})");
  await waitFor(() => evaluate('!!document.querySelector(".mountain")'));
  await click('[aria-label="Pengaturan"]');
  await waitFor(() => evaluate('!!document.querySelector("[type=file]")'));
  const raw = await evaluate(`(() => {
    const task = { title:"Versi A", id:"a", category:"Proyek", done:false, deadline:1234, subtasks:[] };
    window.records = [task, {...task, title:"Versi B", id:"b"}];
    const raw = "  " + JSON.stringify(records) + "\\r\\n";
    const picker = document.querySelector("[type=file]");
    const files = new DataTransfer();
    files.items.add(new File([raw], "uji.json", {type:"application/json"}));
    picker.files = files.files;
    picker.dispatchEvent(new Event("change",{bubbles:true}));
    return raw;
  })()`);
  await waitFor(() => evaluate("calls.length === 2"));
  await evaluate(`window.counts = {new:0,identical:1,deleted:0,conflicts:1,
    invalid:0,duplicateTasks:0,duplicateSteps:0,malformed:false};
    resolveCall({kind:"review",token:"first",counts,preview:[records[0]]})`);
  await waitFor(() => evaluate(`!!document.querySelector('[aria-label="Tinjau impor"] .secondary')`));
  await click('[aria-label="Tinjau impor"] .secondary');
  await waitFor(() => evaluate("calls.length === 3"));
  const source = { kind:"file", raw };
  assert.deepEqual(await evaluate("calls[2].args"), { source, confirmation: { token:"first", resolution:"copy" } });
  await evaluate('rejectCall({code:"conflict",message:"Berubah"})');
  const refresh = 'document.querySelector("main fieldset .primary")?.textContent === "Tinjau ulang"';
  await waitFor(() => evaluate(refresh));
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[aria-label="Tinjau impor"] button'),
    button => button.textContent)`), ["Tinjau ulang", "Batal"]);
  assert.equal(await evaluate('document.querySelector(".header-actions .primary").disabled'), true);
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 4"));
  assert.deepEqual(await evaluate("calls[3].args"), { source, confirmation:null });
  await evaluate('rejectCall({code:"busy",message:"Terkunci"})');
  await waitFor(() => evaluate('document.querySelector("main [role=alert]")?.textContent.includes("Terkunci")'));
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 5"));
  assert.deepEqual(await evaluate("calls[4].args"), { source, confirmation:null });
  await evaluate('resolveCall({kind:"review",token:"second",counts,preview:[records[1]]})');
  await waitFor(() => evaluate('document.querySelector("main details li")?.textContent.includes("Versi B")'));
  assert.equal(await evaluate("calls.length"), 5);
  assert.equal(await evaluate('!!document.querySelector("main [role=alert]")'), false);
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 6"));
  assert.deepEqual(await evaluate("calls[5].args"), { source, confirmation:{token:"second",resolution:"skip"} });
  await evaluate('resolveCall({kind:"ready",state:{migrated:true,tasks:[]}})');
  await waitFor(() => evaluate('!!document.querySelector(".toast")'));
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Tinjau impor"]')`), false);
});

test("legacy source changes require a read-only review of the latest bytes", desktopOptions, async t => {
  const { evaluate, click } = await openDashboard(t, mockDesktop);
  await evaluate('resolveCall({migrated:false,tasks:[]})');
  await waitFor(() => evaluate("calls.length === 2"));
  await evaluate(`window.counts = {new:0,identical:0,deleted:0,conflicts:0,
    invalid:0,duplicateTasks:0,duplicateSteps:0,malformed:false};
    resolveCall({kind:"review",token:"before",counts,preview:[]})`);
  await waitFor(() => evaluate('!!document.querySelector("main fieldset .primary")'));
  await evaluate('localStorage.setItem("tenggat.demo.v1", "[]")');
  await click("main fieldset .primary");
  await waitFor(() => evaluate('document.querySelector("main fieldset .primary")?.textContent === "Tinjau ulang"'));
  assert.equal(await evaluate("calls.length"), 2);
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 3"));
  assert.equal(await evaluate("calls[2].name"), "initialize_database");
  await evaluate('resolveCall({migrated:false,tasks:[]})');
  await waitFor(() => evaluate("calls.length === 4"));
  assert.deepEqual(await evaluate("calls[3].args"), {source:{kind:"reviewLegacy",raw:"[]"},confirmation:null});
  await evaluate('resolveCall({kind:"review",token:"after",counts,preview:[]})');
  await waitFor(() => evaluate('document.querySelector("main fieldset .primary")?.textContent === "Cadangkan dan impor"'));
  assert.equal(await evaluate("calls.length"), 4);
  await click("main fieldset .primary");
  await waitFor(() => evaluate("calls.length === 5"));
  assert.deepEqual(await evaluate("calls[4].args"), {
    source:{kind:"legacy",raw:"[]"}, confirmation:{token:"after",resolution:"skip"},
  });
});

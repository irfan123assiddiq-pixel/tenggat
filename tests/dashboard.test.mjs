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
async function openDashboard(t) {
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
  await send("Page.navigate", { url });
  await waitFor(() => evaluate('!!document.querySelector(".mountain")'));
  await evaluate("document.fonts.ready.then(() => true)");
  async function click(selector) {
    const { x, y } = await evaluate(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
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
      const tasks = JSON.parse(localStorage.getItem("tenggat.demo.v1"));
      tasks[1].id = tasks[0].id;
      const raw = JSON.stringify(tasks);
      localStorage.setItem("tenggat.demo.v1", raw);
      return raw;
    })()`);
    await send("Page.reload");
    await waitFor(() => evaluate('!!document.querySelector("main [role=alert]")'));
    await click(".header-actions .primary");
    await waitFor(() => evaluate('document.activeElement.matches(".task-form input")'));
    await send("Input.insertText", { text: "Draft" });
    await click(".task-form [type=submit]");
    assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1")'), raw);
    assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
    await click("dialog [role=alert] button");
    assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1.backup.1")'), raw);
    assert.equal(await evaluate('document.querySelector(".task-form input").value'), "Draft");

    const repaired = await evaluate('localStorage.getItem("tenggat.demo.v1")');
    assert.equal(new Set(JSON.parse(repaired).map(task => task.id)).size, 3);
    await evaluate(`Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError") }`);
    await click(".task-form [type=submit]");
    await waitFor(() => evaluate('!!document.querySelector("dialog [role=alert]")'));
    assert.equal(await evaluate('localStorage.getItem("tenggat.demo.v1")'), repaired);
    assert.equal(await evaluate('!!document.querySelector(".toast")'), false);
    assert.equal(await evaluate('document.querySelector(".task-form input").value'), "Draft");
  });
});

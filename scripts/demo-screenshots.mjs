#!/usr/bin/env node
// scripts/demo-screenshots.mjs — capture the deck's fallback slides + evidence.
//
// Rebuilt 2026-12-04 (the original was an inline script whose file never
// persisted — HANDOFF referenced it, so it is now real). Self-contained: finds
// the puppeteer-cache chrome-headless-shell, drives it over raw CDP (the
// pattern proven all session: Network.setCookie for the session, poll for real
// readiness instead of sleeping, Page.captureScreenshot).
//
// Usage: node scripts/demo-screenshots.mjs [baseUrl] [outDir]
//   baseUrl default http://localhost:3010/aicrm ; outDir default ./screenshots

import { spawn } from "node:child_process";
import { readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const BASE = (process.argv[2] || process.env.DEMO_BASE || "http://localhost:3010/aicrm").replace(/\/$/, "");
const OUT = path.resolve(process.argv[3] || "screenshots");
const EMAIL = process.env.DEMO_EMAIL || "demo@aicrm.com";
const PASSWORD = process.env.DEMO_PASSWORD || "demo-password";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function findShell() {
  const cache = path.join(homedir(), ".cache", "puppeteer", "chrome-headless-shell");
  if (existsSync(cache)) {
    for (const v of readdirSync(cache)) {
      for (const plat of readdirSync(path.join(cache, v))) {
        const exe = path.join(cache, v, plat, "chrome-headless-shell.exe");
        if (existsSync(exe)) return exe;
      }
    }
  }
  return "chrome-headless-shell";
}

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!login.ok) { console.log("demo-screenshots: login failed", login.status); process.exit(1); }
const pair = (login.headers.get("set-cookie") || "").split(";")[0];
const eq = pair.indexOf("=");
const cookieName = pair.slice(0, eq);
const cookieValue = pair.slice(eq + 1);

const PORT = 9333;
const profile = path.join(process.env.TEMP || "/tmp", `shots-${Date.now()}`);
const shell = spawn(findShell(), [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  "--headless",
  "--disable-gpu",
  "--window-size=1600,1000",
  "about:blank",
], { stdio: "ignore" });

let tabs = [];
for (let i = 0; i < 30; i++) {
  await wait(1000);
  try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (tabs.length) break; } catch {}
}
if (!tabs.length) { console.log("demo-screenshots: browser never came up"); shell.kill(); process.exit(1); }

const ws = new WebSocket(tabs[0].webSocketDebuggerUrl);
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = Math.floor(Math.random() * 1e6);
    const on = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.id === id) { ws.removeEventListener("message", on); res(m.result?.result?.value ?? m.result ?? m.error); } };
    ws.addEventListener("message", on);
    ws.send(JSON.stringify({ id, method, params }));
  });
await new Promise((r) => ws.addEventListener("open", r, { once: true }));

const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.data, "base64"));
  console.log("captured:", name);
};
const goto = async (url) => {
  await send("Page.navigate", { url });
  for (let i = 0; i < 24; i++) {
    await wait(2500);
    const ready = await send("Runtime.evaluate", {
      expression: `document.styleSheets.length > 0 && !/Loading/i.test(document.body.innerText)`,
      returnByValue: true,
    });
    if (ready) return;
  }
};

mkdirSync(OUT, { recursive: true });

await goto(`${BASE}/login`);
await shot("01-login");

await send("Network.setCookie", { name: cookieName, value: cookieValue, url: BASE });
await goto(`${BASE}/`);
await shot("02-console");
await goto(`${BASE}/contacts`);
await shot("03-contacts");
await goto(`${BASE}/hypernexus`);
await shot("04-hypernexus-nl");

ws.close();
shell.kill();
console.log("demo-screenshots: OK (4 captures)");
process.exit(0);

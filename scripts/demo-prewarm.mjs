#!/usr/bin/env node
// scripts/demo-prewarm.mjs — the T-60 checklist as ONE command.
//
// WHY: the demo runbook's pre-flight is a list humans can fumble under pressure.
// This runs it end to end and ends in a single verdict: GO or NO-GO. It never
// fixes anything silently — if something is wrong it says exactly what, so the
// failure drill (slides, story) can start early instead of mid-demo.
//
// Usage: node scripts/demo-prewarm.mjs [baseUrl]   (default http://localhost:3010/aicrm)
// Exit code: 0 = GO, 1 = NO-GO (details printed).

const BASE = (process.argv[2] || process.env.DEMO_BASE || "http://localhost:3010/aicrm").replace(/\/$/, "");
const EMAIL = process.env.DEMO_EMAIL || "demo@aicrm.com";
const PASSWORD = process.env.DEMO_PASSWORD || "demo-password";

const checks = [];
const record = (name, ok, detail) => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const j = (r) => r.json();

// 1. server up + healthy
let cookie;
try {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const pair = (r.headers.get("set-cookie") || "").split(";")[0];
  const eq = pair.indexOf("=");
  cookie = pair.slice(0, eq) + "=" + pair.slice(eq + 1);
  record("server up + demo login", r.ok, `${r.status} in ${Date.now() - t0}ms`);
} catch (e) {
  record("server up + demo login", false, `cannot reach ${BASE} (${e.message}) — is it started?`);
  console.log("\nNO-GO: start the server first (see DEMO_RUNBOOK step 1).");
  process.exit(1);
}
const h = { "content-type": "application/json", cookie };

// 2. reset data to known-good (idempotent seeder)
try {
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, ["scripts/seed-demo.mjs", BASE], { encoding: "utf8" });
  const verify = (r.stdout || "").match(/VERIFY: contacts now: (\d+)/);
  record("demo data reset", r.status === 0, verify ? `${verify[1]} contacts` : (r.stdout || "").trim().split("\n").pop());
} catch (e) {
  record("demo data reset", false, e.message);
}

// 3. warm the demo routes as the demo machine will be: AUTHENTICATED. (Logged-out
// visitors are redirected to the login page correctly since the middleware
// basePath fix — guests log in first anyway, so logged-in is the state worth
// warming and measuring.)
for (const [name, path] of [["login page", "/login"], ["contacts page (authed)", "/contacts"], ["console (authed)", "/"]]) {
  try {
    const t0 = Date.now();
    const r = await fetch(`${BASE}${path}`, { headers: path === "/login" ? {} : { cookie } });
    record(`warm ${name}`, r.ok, `${r.status} in ${Date.now() - t0}ms`);
  } catch (e) {
    record(`warm ${name}`, false, e.message);
  }
}

// 4. the beat-3 magic moment (keyless NL command) — the one that must not die on stage
try {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/hypernexus`, {
    method: "POST", headers: h,
    body: JSON.stringify({ command: "create a task to prewarm the demo", useLLM: false }),
  });
  const d = await j(r);
  record("NL command (beat 3)", r.ok && d.success !== false, `${Date.now() - t0}ms | ${d.message || r.status}`);
} catch (e) {
  record("NL command (beat 3)", false, e.message);
}

// 5. numbers agree — the "it's real" tell (UI rows == engine count)
try {
  const ui = await fetch(`${BASE}/api/contacts`, { headers: h }).then(j);
  const sum = await fetch(`${BASE}/api/hypernexus`, {
    method: "POST", headers: h,
    body: JSON.stringify({ command: "summarize my brokerage", useLLM: false }),
  }).then(j);
  const uiCount = (ui.contacts || []).length;
  const m = (sum.message || "").match(/has (\d+) contacts/);
  const engCount = m ? Number(m[1]) : null;
  record("numbers agree (UI == engine)", engCount === uiCount, `UI ${uiCount} vs engine ${engCount}`);
} catch (e) {
  record("numbers agree (UI == engine)", false, e.message);
}

// verdict
const failed = checks.filter((c) => !c.ok);
console.log(`\n${failed.length ? "NO-GO" : "GO"} — ${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) {
  console.log("Fix list:");
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  console.log("If unfixable in 5 minutes: fall back to slides (DEMO_RUNBOOK recovery).");
}
process.exit(failed.length ? 1 : 0);

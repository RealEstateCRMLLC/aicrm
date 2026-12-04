#!/usr/bin/env node
// scripts/seed-demo.mjs — populate the aicrm demo tenant with believable
// brokerage data through the REAL api (not prisma seed: that script predates
// the current schema and is excluded from the build on purpose).
//
// WHY: the Dan Kennedy demo (2026-12-04) shows a lead journey — the pipeline
// must be populated when the walkthrough starts. This script is re-runnable
// (idempotent-ish: it de-dupes by email) so the demo machine can be reset to a
// known-good state before doors open.
//
// Usage: node scripts/seed-demo.mjs [baseUrl]   (default http://localhost:3010/aicrm)

const BASE = (process.argv[2] || process.env.DEMO_BASE || "http://localhost:3010/aicrm").replace(/\/$/, "");
const EMAIL = process.env.DEMO_EMAIL || "demo@aicrm.com";
const PASSWORD = process.env.DEMO_PASSWORD || "demo-password";

// Believable New Jersey brokerage data (names are fictional on purpose —
// nothing here should look seeded at demo distance).
const CONTACTS = [
	{ firstName: "Marianne", lastName: "Deluca", email: "m.deluca@example.com", phone: "(201) 555-0142", source: "Zillow", initialTags: ["seller", "hot"] },
	{ firstName: "Terrence", lastName: "Okafor", email: "t.okafor@example.com", phone: "(973) 555-0188", source: "Open House", initialTags: ["buyer", "warm"] },
	{ firstName: "The", lastName: "Whitfields", email: "whitfields@example.com", phone: "(732) 555-0119", source: "Referral", initialTags: ["buyer", "hot"] },
	{ firstName: "Priya", lastName: "Raghavan", email: "p.raghavan@example.com", phone: "(609) 555-0177", source: "Website", initialTags: ["seller", "warm"] },
	{ firstName: "Dennis", lastName: "Molinaro", email: "d.molinaro@example.com", phone: "(201) 555-0164", source: "Zillow", initialTags: ["buyer"] },
	{ firstName: "Aisha", lastName: "Bennett", email: "a.bennett@example.com", phone: "(856) 555-0133", source: "Instagram", initialTags: ["buyer", "cold"] },
	{ firstName: "Russ", lastName: "Petrocelli", email: "r.petrocelli@example.com", phone: "(908) 555-0151", source: "Referral", initialTags: ["seller", "hot"] },
	{ firstName: "Kayla", lastName: "Fitzgerald", email: "k.fitzgerald@example.com", phone: "(732) 555-0106", source: "Open House", initialTags: ["buyer", "warm"] },
	{ firstName: "Hugo", lastName: "Almeida", email: "h.almeida@example.com", phone: "(973) 555-0192", source: "Website", initialTags: ["seller"] },
	{ firstName: "Sandra", lastName: "Kwon", email: "s.kwon@example.com", phone: "(201) 555-0128", source: "Zillow", initialTags: ["buyer", "hot"] },
];

const TASKS = [
	{ title: "Follow up with Marianne — listing appointment", dueOffsetHours: 2 },
	{ title: "Send Whitfields the Montclair comps", dueOffsetHours: 26 },
	{ title: "Confirm Friday showing — 14 Oak St", dueOffsetHours: 5 },
	{ title: "Review Petrocelli offer terms with broker", dueOffsetHours: 30 },
	{ title: "Call Kwon back — pre-approval question", dueOffsetHours: 1 },
	{ title: "Schedule photographer — Raghavan listing", dueOffsetHours: 50 },
];

// Test-junk emails that accumulated in the demo db from earlier CRUD testing.
// Deleted by EXACT email match only — never fuzzy, so real rows can't be caught.
const JUNK_EMAILS = [
	"t@t.com", "crud@aicrm.test.com", "crud2@aicrm.test.com",
	"newcontact@test.com", "conc0@test.com", "conc1@test.com",
	"conc2@test.com", "conc3@test.com", "conc4@test.com", "edge@test.com",
	"g.patterson@example.com", "beat2.uicheck@example.com",  // 2026-12-03 rehearsal leftovers
];

const j = (r) => r.json();
const log = (...a) => console.log("[seed]", ...a);

async function main() {
	// 1. session: login, register if the demo user does not exist yet
	let res = await fetch(`${BASE}/api/auth/login`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
	});
	if (!res.ok) {
		log("demo user missing, registering…");
		await fetch(`${BASE}/api/auth/register`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: EMAIL, password: PASSWORD, name: "Demo Broker", brokerage: "Excel Legacy Realty Group" }),
		}).then(j).catch(() => ({}));
		res = await fetch(`${BASE}/api/auth/login`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
		});
	}
	if (!res.ok) throw new Error(`login failed: ${res.status} ${await res.text()}`);
	// cookie jar (manual: one set-cookie header is all Next issues here)
	const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
	const auth = { "content-type": "application/json", ...(cookie ? { cookie } : {}) };
	log("authenticated as", EMAIL);

	// 2. purge known test junk (exact-match deletes only)
	const pre = await fetch(`${BASE}/api/contacts`, { headers: auth }).then(j).catch(() => ({}));
	const preRows = pre.contacts || pre || [];
	let purged = 0;
	for (const row of preRows) {
		if (!JUNK_EMAILS.includes(row.email)) continue;
		const d = await fetch(`${BASE}/api/contacts/${row.id}`, { method: "DELETE", headers: auth });
		if (d.ok) purged++; else log("delete failed:", row.email, d.status);
	}
	log(`junk purge: ${purged} removed`);

	// 3. contacts (dedupe by email so re-runs don't multiply rows)
	const existing = await fetch(`${BASE}/api/contacts`, { headers: auth }).then(j).catch(() => ({}));
	const have = new Set((existing.contacts || existing || []).map((c) => c.email).filter(Boolean));
	let created = 0;
	for (const c of CONTACTS) {
		if (have.has(c.email)) continue;
		const r = await fetch(`${BASE}/api/contacts`, { method: "POST", headers: auth, body: JSON.stringify(c) });
		if (r.ok) created++; else log("contact failed:", c.email, r.status, (await r.text()).slice(0, 60));
	}
	log(`contacts: ${created} created (${have.size} pre-existing)`);

	// 4. tasks (relative dues so the pipeline always looks "today-live";
	// dedupe by title so re-runs before the demo don't double the list)
	const preTasks = await fetch(`${BASE}/api/tasks`, { headers: auth }).then(j).catch(() => ({}));
	const haveTitles = new Set((preTasks.tasks || preTasks || []).map((t) => t.title));
	let tCreated = 0;
	for (const t of TASKS) {
		if (haveTitles.has(t.title)) continue;
		const due = new Date(Date.now() + t.dueOffsetHours * 3600e3).toISOString();
		const r = await fetch(`${BASE}/api/tasks`, {
			method: "POST",
			headers: auth,
			body: JSON.stringify({ title: t.title, dueDate: due, status: "pending" }),
		});
		if (r.ok) tCreated++; else log("task failed:", t.title, r.status, (await r.text()).slice(0, 60));
	}
	log(`tasks: ${tCreated} created`);

	// 5. verify
	const check = await fetch(`${BASE}/api/contacts`, { headers: auth }).then(j);
	const rows = check.contacts || check || [];
	log("VERIFY: contacts now:", rows.length);
	log("Demo tenant ready at", BASE);
}

main().catch((e) => { console.error("[seed] FAILED:", e.message); process.exit(1); });

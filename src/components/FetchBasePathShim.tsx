"use client";
// FetchBasePathShim — restores `fetch('/api/...')` under Next's basePath.
//
// WHY THIS EXISTS (found at the 2026-12-04 demo rehearsal, 2 days before doors):
// next.config sets basePath: '/aicrm' (nginx mounts the app there), but Next
// only rewrites Link/router — raw client fetch('/api/...') keeps hitting
// /api/... and 404s. Every client surface (login, contacts, campaigns,
// assistant panel — 20+ call sites) was silently broken behind the mount:
// pages rendered, then showed "Failed to load …".
//
// This patches window.fetch ONCE so the standard fetch('/api/…') developer
// expectation holds again. A per-call apiUrl() refactor is the long-term
// cleanup; this is the demo-safe single-point fix and it also covers
// third-party fetchers (SWR) untouched.
//
// ORDERING: the patch runs at MODULE EVALUATION (bundle load), not in an
// effect — child components' effects fire their fetches before any parent
// effect would run, so a useEffect patch would arrive too late.
//
// Server-side fetch is not touched (Next routes those correctly already).
const BASE_PATH = "/aicrm"; // keep in sync with next.config.js basePath

if (typeof window !== "undefined" && !(window as unknown as { __fetchBasePathShim?: boolean }).__fetchBasePathShim) {
	const orig = window.fetch.bind(window);
	window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		if (typeof input === "string" && input.startsWith("/api/") && !input.startsWith(`${BASE_PATH}/`)) {
			input = BASE_PATH + input;
		}
		return orig(input, init);
	}) as typeof window.fetch;
	(window as unknown as { __fetchBasePathShim?: boolean }).__fetchBasePathShim = true;
}

export default function FetchBasePathShim() {
	// Rendering nothing — the module import is the mechanism. The component
	// exists so the shim is visibly mounted in the layout tree.
	return null;
}

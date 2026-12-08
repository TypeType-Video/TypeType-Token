import { describe, expect, it } from "bun:test";
import type { BotGuardContext } from "../src/botguard-page.ts";
import { BotGuardSessionStore } from "../src/botguard-session-store.ts";
import type { CachedSession } from "../src/video-bound-po-token.ts";
import { FakeBotGuardContext } from "./botguard-context-fixtures.ts";

let built = 0;

function session(expiresAt: number): CachedSession {
	const context = new FakeBotGuardContext({
		execute: async () => "response",
		mint: async (_token, id) => `pot-${id}`,
	});
	return {
		context: context as unknown as BotGuardContext,
		generation: `generation-${++built}`,
		retired: false,
		visitorData: `visitor-${built}`,
		visitorBoundPoToken: "visitor-token",
		integrityToken: "integrity-token",
		expiresAt,
		videoBoundPoTokens: new Map(),
		videoBoundPoTokenRequests: new Map(),
	};
}

describe("BotGuard session store status", () => {
	it("reports the last refresh failure until a refresh succeeds", async () => {
		let failing = true;
		const now = 1_000_000;
		const store = new BotGuardSessionStore({
			build: async () => {
				if (failing) throw new Error("GenerateIT request failed: 403");
				return session(now + 60_000);
			},
			retire: async () => undefined,
			now: () => now,
		});

		await expect(store.get()).rejects.toThrow("403");
		expect(store.status()).toMatchObject({
			generation: null,
			usable: false,
			lastError: "GenerateIT request failed: 403",
		});

		failing = false;
		const current = await store.get();
		expect(store.status()).toEqual({
			generation: current.generation,
			expiresAt: now + 60_000,
			usable: true,
			refreshing: false,
			lastRefreshAt: now,
			lastError: null,
		});
	});
});

describe("BotGuard session store warm-up", () => {
	it("builds once at startup and again only inside the refresh lead", async () => {
		let now = 1_000_000;
		let builds = 0;
		const store = new BotGuardSessionStore({
			build: async () => {
				builds += 1;
				return session(now + 600_000);
			},
			retire: async () => undefined,
			now: () => now,
		});

		const warm = await store.refreshBefore(120_000);
		expect(builds).toBe(1);
		now += 300_000;
		expect(await store.refreshBefore(120_000)).toBe(warm);
		now += 200_000;
		const refreshed = await store.refreshBefore(120_000);

		expect(builds).toBe(2);
		expect(refreshed).not.toBe(warm);
		expect(warm.retired).toBe(true);
	});
});

describe("BotGuard session store candidates", () => {
	function store() {
		const retired: string[] = [];
		const sessions = new BotGuardSessionStore({
			build: async () => session(2_000_000),
			retire: async (s) => {
				retired.push(s.generation);
			},
			now: () => 1_000_000,
		});
		return { sessions, retired };
	}

	it("keeps serving the current session while a candidate waits for its check", async () => {
		const { sessions } = store();
		const current = await sessions.get();

		const candidate = await sessions.nextCandidate();

		expect(await sessions.get()).toBe(current);
		expect(sessions.candidateFor(candidate.generation)).toBe(candidate);
		expect(sessions.candidateFor(current.generation)).toBeNull();
	});

	it("promotes only the candidate it built, and retires the session it replaces", async () => {
		const { sessions, retired } = store();
		const current = await sessions.get();
		const first = await sessions.nextCandidate();
		const second = await sessions.nextCandidate();

		expect(sessions.promote(first.generation)).toBe(false);
		expect(sessions.promote(second.generation)).toBe(true);

		expect(await sessions.get()).toBe(second);
		expect(retired).toEqual([first.generation, current.generation]);
		expect(sessions.candidateFor(second.generation)).toBeNull();
	});
});

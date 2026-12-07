import { type PlaybackTraceContext, playbackTraceEvent } from "./playback-diagnostics.ts";
import type { CachedSession } from "./video-bound-po-token.ts";

const FORCED_REFRESH_COOLDOWN_MS = 30_000;

export type BotGuardSessionStatus = {
	generation: string | null;
	expiresAt: number | null;
	usable: boolean;
	refreshing: boolean;
	lastRefreshAt: number | null;
	lastError: string | null;
};

type BotGuardSessionStoreDependencies = {
	build: (trace?: PlaybackTraceContext) => Promise<CachedSession>;
	retire: (session: CachedSession) => Promise<void>;
	now?: () => number;
	forcedRefreshCooldownMs?: number;
};

export class BotGuardSessionStore {
	private current: CachedSession | null = null;
	private refreshing: Promise<CachedSession> | null = null;
	private candidate: CachedSession | null = null;
	private building: Promise<CachedSession> | null = null;
	private lastRefreshAt: number | null = null;
	private lastError: string | null = null;
	private readonly now: () => number;
	private readonly forcedRefreshCooldownMs: number;

	constructor(private readonly dependencies: BotGuardSessionStoreDependencies) {
		this.now = dependencies.now ?? Date.now;
		this.forcedRefreshCooldownMs =
			dependencies.forcedRefreshCooldownMs ?? FORCED_REFRESH_COOLDOWN_MS;
	}

	async get(forceRefresh = false, trace?: PlaybackTraceContext): Promise<CachedSession> {
		const usable = this.usable();
		if (usable !== null && !forceRefresh) {
			playbackTraceEvent(trace, "session.cache_hit");
			return usable;
		}
		if (this.refreshing !== null) {
			playbackTraceEvent(trace, "session.refresh.singleflight_join");
			return this.refreshing;
		}
		if (usable !== null && this.refreshedRecently()) {
			playbackTraceEvent(trace, "session.refresh.cooldown");
			return usable;
		}
		playbackTraceEvent(trace, forceRefresh ? "session.cache_bypass" : "session.cache_miss");
		return this.refresh(trace);
	}

	async refreshBefore(leadMs: number): Promise<CachedSession> {
		const usable = this.usable();
		if (usable !== null && usable.expiresAt - this.now() > leadMs) return usable;
		if (usable !== null && this.refreshedRecently()) return usable;
		return this.refresh();
	}

	refresh(trace?: PlaybackTraceContext): Promise<CachedSession> {
		if (this.refreshing !== null) return this.refreshing;
		playbackTraceEvent(trace, "session.refresh.start");
		const refresh = this.dependencies
			.build(trace)
			.then((session) => {
				const previous = this.current;
				this.current = session;
				this.lastRefreshAt = this.now();
				this.lastError = null;
				if (previous !== null) this.retire(previous);
				playbackTraceEvent(trace, "session.refresh.end", { outcome: "ok" });
				return session;
			})
			.catch((error: unknown) => {
				this.lastError = error instanceof Error ? error.message : String(error);
				playbackTraceEvent(trace, "session.refresh.end", {
					outcome: "error",
					errorType: error instanceof Error ? error.name : "unknown",
				});
				throw error;
			})
			.finally(() => {
				if (this.refreshing === refresh) this.refreshing = null;
			});
		this.refreshing = refresh;
		return refresh;
	}

	/**
	 * Builds a session that serves no one until promote(): YouTube puts most new identities on hold, so the caller
	 * checks a candidate before it replaces the current session. A new candidate retires the previous one.
	 */
	nextCandidate(): Promise<CachedSession> {
		if (this.building !== null) return this.building;
		const build = this.dependencies
			.build()
			.then((session) => {
				const previous = this.candidate;
				this.candidate = session;
				if (previous !== null) this.retire(previous);
				return session;
			})
			.finally(() => {
				if (this.building === build) this.building = null;
			});
		this.building = build;
		return build;
	}

	candidateFor(generation: string): CachedSession | null {
		const session = this.candidate;
		if (session === null || session.generation !== generation || session.context.isClosed()) {
			return null;
		}
		return this.now() < session.expiresAt ? session : null;
	}

	promote(generation: string): boolean {
		const session = this.candidateFor(generation);
		if (session === null) return false;
		const previous = this.current;
		this.current = session;
		this.candidate = null;
		this.lastRefreshAt = this.now();
		this.lastError = null;
		if (previous !== null) this.retire(previous);
		return true;
	}

	status(): BotGuardSessionStatus {
		return {
			generation: this.current?.generation ?? null,
			expiresAt: this.current?.expiresAt ?? null,
			usable: this.usable() !== null,
			refreshing: this.refreshing !== null,
			lastRefreshAt: this.lastRefreshAt,
			lastError: this.lastError,
		};
	}

	private retire(session: CachedSession): void {
		session.retired = true;
		void this.dependencies.retire(session);
	}

	private refreshedRecently(): boolean {
		return (
			this.lastRefreshAt !== null && this.now() - this.lastRefreshAt < this.forcedRefreshCooldownMs
		);
	}

	private usable(): CachedSession | null {
		const session = this.current;
		if (session === null || session.context.isClosed()) return null;
		return this.now() < session.expiresAt ? session : null;
	}
}

import { describe, expect, it, mock } from "bun:test";
import type { SessionTokenResult } from "../src/token-service.ts";
import { tokenServiceModule } from "./token-service-fixtures.ts";

const fetchSessionPoTokens = mock(
	async (
		videoId: string,
		sessionBinding: string,
		_refreshVideo = false,
	): Promise<SessionTokenResult> => ({
		visitorData: "token-visitor",
		visitorBoundPoToken: "visitor-token",
		videoBoundPoToken: `video-${videoId}`,
		poToken: "visitor-token",
		streamingPot: `video-${videoId}`,
		generation: "generation-1",
		expiresAt: 1_000,
		renewalDue: false,
		sessionBoundPoToken: `session-${sessionBinding}`,
	}),
);

const promoteCandidate = mock((generation: string) => generation === "candidate-2");

mock.module("../src/token-service.ts", () =>
	tokenServiceModule({
		fetchPoToken: mock(async () => ({})),
		fetchSessionPoTokens,
		nextCandidateGeneration: mock(async () => "candidate-2"),
		promoteCandidate,
	}),
);

describe("POST /potoken/session", () => {
	it("returns tokens bound by one internal request", async () => {
		// @ts-expect-error Bun uses the query to isolate this module instance.
		const { handlePoTokenRequest } = await import("../src/po-token-routes.ts?session-route-test");
		const request = new Request("http://localhost:8081/potoken/session", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ videoId: "kids", sessionBinding: "account-visitor" }),
		});
		const response = await handlePoTokenRequest(request, new URL(request.url));

		expect(response?.status).toBe(200);
		expect(await response?.json()).toMatchObject({
			videoBoundPoToken: "video-kids",
			sessionBoundPoToken: "session-account-visitor",
		});
		expect(fetchSessionPoTokens).toHaveBeenCalledWith("kids", "account-visitor", false, undefined);
	});

	it("rejects incomplete and oversized bindings", async () => {
		// @ts-expect-error Bun uses the query to isolate this module instance.
		const { handlePoTokenRequest } = await import("../src/po-token-routes.ts?session-route-test");
		const callsBefore = fetchSessionPoTokens.mock.calls.length;
		const request = new Request("http://localhost:8081/potoken/session", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ videoId: "kids", sessionBinding: "x".repeat(4097) }),
		});
		const response = await handlePoTokenRequest(request, new URL(request.url));

		expect(response?.status).toBe(400);
		expect(fetchSessionPoTokens.mock.calls.length).toBe(callsBefore);
	});
});

describe("candidate sessions", () => {
	async function call(path: string, body?: unknown): Promise<Response | null> {
		// @ts-expect-error Bun uses the query to isolate this module instance.
		const { handlePoTokenRequest } = await import("../src/po-token-routes.ts?session-route-test");
		const request = new Request(`http://localhost:8081${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return handlePoTokenRequest(request, new URL(request.url));
	}

	it("builds a candidate and promotes it by its generation", async () => {
		const built = await call("/potoken/candidate");
		expect(await built?.json()).toEqual({ generation: "candidate-2" });

		const promoted = await call("/potoken/promote", { generation: "candidate-2" });
		expect(promoted?.status).toBe(200);
	});

	it("refuses to promote a session that is not the candidate", async () => {
		expect((await call("/potoken/promote", { generation: "generation-1" }))?.status).toBe(409);
		expect((await call("/potoken/promote", {}))?.status).toBe(400);
	});
});

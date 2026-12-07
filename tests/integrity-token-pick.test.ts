import { describe, expect, it } from "bun:test";
import { fetchShortIntegrityToken } from "../src/integrity-token-pick.ts";

function answers(...sizes: number[]) {
	const calls: number[] = [];
	const fetchToken = async () => {
		const size = sizes[Math.min(calls.length, sizes.length - 1)] ?? 0;
		calls.push(size);
		return {
			integrityToken: Buffer.alloc(size, calls.length).toString("base64url"),
			estimatedTtlSecs: 43200,
		};
	};
	return { calls, fetchToken };
}

const bytes = (token: string | undefined) => Buffer.from(token ?? "", "base64url").length;

describe("fetchShortIntegrityToken", () => {
	it("asks again until the short answer comes and keeps it", async () => {
		const { calls, fetchToken } = answers(67, 67, 67, 65);

		const kept = await fetchShortIntegrityToken("bg", fetchToken);

		expect(bytes(kept.integrityToken)).toBe(65);
		expect(calls).toEqual([67, 67, 67, 65]);
	});

	it("keeps the first answer once a longer one shows it was the short one", async () => {
		const { calls, fetchToken } = answers(64, 66);

		const kept = await fetchShortIntegrityToken("bg", fetchToken);

		expect(bytes(kept.integrityToken)).toBe(64);
		expect(calls).toEqual([64, 66]);
	});

	it("stops at the call limit and keeps the first answer when every size is the same", async () => {
		const { calls, fetchToken } = answers(67);

		const kept = await fetchShortIntegrityToken("bg", fetchToken, 5);

		expect(bytes(kept.integrityToken)).toBe(67);
		expect(calls).toHaveLength(5);
	});

	it("does not ask again when the first answer has no token", async () => {
		const { calls, fetchToken } = answers(0, 65);

		const kept = await fetchShortIntegrityToken("bg", fetchToken);

		expect(kept.integrityToken).toBe("");
		expect(calls).toHaveLength(1);
	});
});

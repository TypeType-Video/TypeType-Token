import { describe, expect, test } from "bun:test";
import { MwebProfileRotation } from "../src/youtube-mweb-profiles.ts";

const profiles = [
	{ name: "a", userAgent: "ua-a" },
	{ name: "b", userAgent: "ua-b" },
	{ name: "c", userAgent: "ua-c" },
];

function rotation() {
	let now = 0;
	const clock = { advance: (ms: number) => (now += ms) };
	return { rotation: new MwebProfileRotation(profiles, () => now), clock };
}

describe("MwebProfileRotation", () => {
	test("starts on the first profile", () => {
		expect(rotation().rotation.current().name).toBe("a");
	});

	test("moves away from a refused profile", () => {
		const { rotation: r } = rotation();
		expect(r.noteRefused().name).not.toBe("a");
	});

	test("counts one refusal per renewal while the server keeps asking", () => {
		const { rotation: r, clock } = rotation();
		const first = r.noteRefused();
		clock.advance(5_000);
		expect(r.noteRefused()).toBe(first);
		expect(r.stats().find((p) => p.name === "a")?.refused).toBeCloseTo(1);
	});

	test("goes back to the profile with the best measured success", () => {
		const { rotation: r, clock } = rotation();
		for (let i = 0; i < 20; i += 1) r.noteServed("ua-a");
		r.noteRefused();
		clock.advance(60_000);
		r.noteServed("ua-b");
		const next = r.noteRefused();
		expect(next.name).toBe("a");
	});

	test("ignores sessions served with an unknown user agent", () => {
		const { rotation: r } = rotation();
		r.noteServed("other");
		expect(r.stats().every((p) => p.served === 0)).toBe(true);
	});
});

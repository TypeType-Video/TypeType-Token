import { describe, expect, it } from "bun:test";
import { evaluateYoutubePlayerScript } from "../src/youtube-player-evaluator.ts";

const counted = globalThis as { playerCompilations?: number };

function player(name: string): string {
	return `globalThis.playerCompilations = (globalThis.playerCompilations ?? 0) + 1;
const exportedVars = { nsigFunction: (value) => "${name}:" + value.toUpperCase() };
function process(n = "", sp = "", s = "") {
  return { n: exportedVars.nsigFunction(n), sig: s ? sp + "=" + s : undefined };
}
`;
}

function call(n: string, sp = "", sig = ""): string {
	return `\nreturn process("${n}", "${sp}", "${sig}");`;
}

describe("YouTube player evaluator", () => {
	it("returns the result produced by the generated player program", () => {
		const result = evaluateYoutubePlayerScript(`
const exportedVars = { nsigFunction: (value) => value.toUpperCase() };
return { n: exportedVars.nsigFunction("current") };
`);

		expect(result).toEqual({ n: "CURRENT" });
	});

	it("compiles a player once for all its values", () => {
		counted.playerCompilations = 0;
		const first = player("first");

		expect(evaluateYoutubePlayerScript(first + call("a"))).toEqual({
			n: "first:A",
			sig: undefined,
		});
		expect(evaluateYoutubePlayerScript(first + call("b", "sig", "xyz"))).toEqual({
			n: "first:B",
			sig: "sig=xyz",
		});
		expect(counted.playerCompilations).toBe(1);

		expect(evaluateYoutubePlayerScript(player("second") + call("a"))).toMatchObject({
			n: "second:A",
		});
		expect(evaluateYoutubePlayerScript(first + call("c"))).toMatchObject({ n: "first:C" });
		expect(counted.playerCompilations).toBe(2);
	});

	it("still answers for values it cannot read on their own", () => {
		expect(evaluateYoutubePlayerScript(player("odd") + call("a\\x41"))).toMatchObject({
			n: "odd:AA",
		});
	});
});

import { Platform, type Types } from "youtubei.js";

type PlayerProcess = (n: string, sp: string, sig: string) => Types.EvalResult;

const PROCESS_CALL = /\nreturn process\((".*", ".*", ".*")\);$/;
const KEPT_PLAYERS = 2;
const compiled = new Map<string, PlayerProcess>();

/**
 * youtubei.js ends the player code with a call that carries the values of one video. Compiling the whole player again
 * for each of them takes 10 ms and grows the process to 2 GB, so the code before that call is compiled once.
 */
export function evaluateYoutubePlayerScript(output: string): Types.EvalResult {
	const call = PROCESS_CALL.exec(output);
	const values = call && processValues(call[1]);
	if (!values) return new Function(output)();
	return playerProcess(output.slice(0, call.index))(...values);
}

function processValues(list: string | undefined): [string, string, string] | null {
	try {
		return JSON.parse(`[${list}]`);
	} catch {
		return null;
	}
}

function playerProcess(code: string): PlayerProcess {
	const known = compiled.get(code);
	if (known) return known;
	const process: PlayerProcess = new Function(`${code}\nreturn process;`)();
	for (const oldest of compiled.keys()) {
		if (compiled.size < KEPT_PLAYERS) break;
		compiled.delete(oldest);
	}
	compiled.set(code, process);
	return process;
}

export function installYoutubePlayerEvaluator(): void {
	Platform.shim.eval = async (data) => evaluateYoutubePlayerScript(data.output);
}

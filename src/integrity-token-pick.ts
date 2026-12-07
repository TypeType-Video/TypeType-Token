import type { IntegrityTokenData } from "bgutils-js/shared-types";
import { fetchIntegrityToken } from "./innertube.ts";

// YouTube answers the same GenerateIT request in two sizes two bytes apart, drawn again on every call; since about
// 2026-12-03 the short one comes about once in ten calls (#471). Only the short one is accepted: a session minted with
// the long one starts on hold and gets "attestation required" two minutes in. So the answer is asked again until the
// two sizes have been seen and the short one is kept. When every answer has the same size the first one is kept and
// the session check decides.
export const MAX_GENERATE_IT_CALLS = 16;

type IntegrityTokenFetch = (botguardResponse: string) => Promise<IntegrityTokenData>;

export async function fetchShortIntegrityToken(
	botguardResponse: string,
	fetchToken: IntegrityTokenFetch = fetchIntegrityToken,
	maxCalls = MAX_GENERATE_IT_CALLS,
): Promise<IntegrityTokenData> {
	const first = await fetchToken(botguardResponse);
	const firstSize = tokenBytes(first.integrityToken);
	if (firstSize === 0) {
		return first;
	}
	for (let call = 1; call < maxCalls; call++) {
		const next = await fetchToken(botguardResponse);
		const size = tokenBytes(next.integrityToken);
		if (size !== 0 && size !== firstSize) {
			return size < firstSize ? next : first;
		}
	}
	return first;
}

function tokenBytes(token: string | undefined): number {
	return token ? Buffer.from(token.replace(/-/g, "+").replace(/_/g, "/"), "base64").length : 0;
}

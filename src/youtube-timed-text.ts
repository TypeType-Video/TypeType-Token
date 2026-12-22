export function withPoToken(url: URL, videoBoundPoToken: string): URL {
	const attested = new URL(url);
	attested.searchParams.set("pot", videoBoundPoToken);
	attested.searchParams.set("potc", "1");
	attested.searchParams.set("c", "MWEB");
	return attested;
}

export function needsPoToken(url: URL): boolean {
	return (
		(url.searchParams.get("exp") ?? "").split(",").includes("xpe") && !url.searchParams.has("pot")
	);
}

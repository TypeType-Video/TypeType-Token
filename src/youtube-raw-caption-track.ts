import type { YoutubeSabrClient } from "./youtube-sabr-types.ts";

export type RawCaptionTrack = {
	baseUrl?: string;
	name?: { simpleText?: string; runs?: { text?: string }[] };
	languageCode?: string;
	kind?: string;
	vssId?: string;
};

export type CaptionTrackData = {
	base_url: string;
	name: { toString(): string };
	language_code: string;
	kind?: string;
	vss_id: string;
};

export function toRawCaptionTrack(
	track: CaptionTrackData,
	client: YoutubeSabrClient,
): RawCaptionTrack {
	return {
		baseUrl: new URL(
			track.base_url,
			client === "WEB" ? "https://www.youtube.com" : "https://m.youtube.com",
		).toString(),
		name: { simpleText: track.name.toString() },
		languageCode: track.language_code,
		...(track.kind ? { kind: track.kind } : {}),
		vssId: track.vss_id,
	};
}

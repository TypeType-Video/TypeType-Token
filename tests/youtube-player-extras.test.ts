import { expect, test } from "bun:test";
import { YTNodes } from "youtubei.js";
import { readPlayerExtras } from "../src/youtube-player-extras.ts";

const SPEC =
	"https://i.ytimg.com/sb/abc/storyboard3_L$L/$N.jpg?sqp=x|48#27#100#10#10#0#default#rs$A|160#90#317#5#5#2000#M$M#rs$B";

test("captions and seek bar images come with the session", () => {
	const extras = readPlayerExtras(
		{
			captions: {
				caption_tracks: [
					{
						base_url: "/api/timedtext?v=abc&lang=en",
						name: { toString: () => "English" },
						vss_id: "a.en",
						language_code: "en",
						kind: "asr",
					},
				],
			} as unknown as YTNodes.PlayerCaptionsTracklist,
			storyboards: new YTNodes.PlayerStoryboardSpec({ spec: SPEC }),
		},
		"MWEB",
		"pot",
	);
	expect(extras.captions).toEqual([
		{
			baseUrl: "https://m.youtube.com/api/timedtext?v=abc&lang=en",
			name: { simpleText: "English" },
			languageCode: "en",
			kind: "asr",
			vssId: "a.en",
		},
	]);
	expect(extras.storyboards[1]).toEqual({
		templateUrl: "https://i.ytimg.com/sb/abc/storyboard3_L1/M$M.jpg?sqp=x&sigh=rs%24B",
		width: 160,
		height: 90,
		count: 317,
		columns: 5,
		rows: 5,
		intervalMs: 2000,
	});
});

test("a video without captions or images gives empty lists", () => {
	expect(readPlayerExtras({}, "MWEB", "pot")).toEqual({ captions: [], storyboards: [] });
});

test("a caption address YouTube would answer empty is signed", () => {
	const track = {
		base_url: "/api/timedtext?v=abc&exp=xpe&lang=en",
		name: { toString: () => "English" },
		vss_id: ".en",
		language_code: "en",
	};
	const captions = { caption_tracks: [track] } as unknown as YTNodes.PlayerCaptionsTracklist;
	expect(readPlayerExtras({ captions }, "MWEB", "p=t").captions[0]?.baseUrl).toBe(
		"https://m.youtube.com/api/timedtext?v=abc&exp=xpe&lang=en&pot=p%3Dt&potc=1&c=MWEB",
	);
});

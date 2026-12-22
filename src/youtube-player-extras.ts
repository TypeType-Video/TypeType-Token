import type { IPlayerResponse } from "youtubei.js";
import { type RawCaptionTrack, toRawCaptionTrack } from "./youtube-raw-caption-track.ts";
import type { YoutubeSabrClient, YoutubeSabrStoryboard } from "./youtube-sabr-types.ts";

type PlayerExtras = {
	captions: RawCaptionTrack[];
	storyboards: YoutubeSabrStoryboard[];
};

// The playable answer already carries the captions and the seek bar images. The server cannot always get them itself:
// YouTube asks its own anonymous player request to sign in for most videos.
export function readPlayerExtras(
	response: Pick<IPlayerResponse, "captions" | "storyboards">,
	client: YoutubeSabrClient,
): PlayerExtras {
	const boards =
		response.storyboards && "boards" in response.storyboards ? response.storyboards.boards : [];
	return {
		captions: (response.captions?.caption_tracks ?? []).map((track) =>
			toRawCaptionTrack(track, client),
		),
		storyboards: boards.map((board) => ({
			templateUrl: board.template_url,
			width: board.thumbnail_width,
			height: board.thumbnail_height,
			count: board.thumbnail_count,
			columns: board.columns,
			rows: board.rows,
			intervalMs: board.interval,
		})),
	};
}

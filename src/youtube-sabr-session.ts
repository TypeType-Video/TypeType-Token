import { buildSabrFormat } from "googlevideo/utils";
import { type IPlayerResponse, YTNodes } from "youtubei.js";
import { KeyedSingleFlight } from "./keyed-single-flight.ts";
import { type PlaybackTraceContext, playbackTraceEvent } from "./playback-diagnostics.ts";
import { fetchCandidatePoToken, fetchPoToken, getOrRefreshSession } from "./token-service.ts";
import { findYoutubeChannelAvatarUrl } from "./youtube-channel-avatar.ts";
import {
	cacheYoutubeChannelAvatar,
	getCachedYoutubeChannelAvatar,
} from "./youtube-channel-avatar-cache.ts";
import { decipherHlsManifestUrl } from "./youtube-hls-manifest-url.ts";
import { isIdentityRefusal, youtubeIdentityBudget } from "./youtube-identity-budget.ts";
import {
	getYoutubeInnertube,
	isRejectedAnonymousSession,
	type YoutubeInnertube,
} from "./youtube-innertube-session.ts";
import { withYoutubeClientVersion } from "./youtube-mweb-config.ts";
import { readPlayerExtras } from "./youtube-player-extras.ts";
import { toYoutubeSabrAdaptiveFormat } from "./youtube-sabr-adaptive-format.ts";
import { youtubeSabrIdentityRefresher } from "./youtube-sabr-identity-refresher.ts";
import { createYoutubeSabrPerformance } from "./youtube-sabr-performance.ts";
import { buildYoutubeSabrPlayerRequest } from "./youtube-sabr-player-request.ts";
import type { YoutubeSabrClient, YoutubeSabrSession } from "./youtube-sabr-types.ts";

const sessionRequests = new KeyedSingleFlight<string, YoutubeSabrSession>();
const channelAvatarRequests = new KeyedSingleFlight<string, string>();

export async function fetchYoutubeSabrSession(
	videoId: string,
	client: YoutubeSabrClient = "MWEB",
	reloadPlaybackParamsToken?: string,
	isolated = false,
	trace?: PlaybackTraceContext,
	candidate?: string,
): Promise<YoutubeSabrSession> {
	if (reloadPlaybackParamsToken || isolated || candidate) {
		playbackTraceEvent(trace, "sabr.session.mode", { mode: "isolated" });
		return loadYoutubeSabrSession(videoId, client, reloadPlaybackParamsToken, trace, candidate);
	}
	playbackTraceEvent(trace, "sabr.session.mode", { mode: "singleflight" });
	return sessionRequests.run(`${client}:${videoId}`, () =>
		loadYoutubeSabrSession(videoId, client, undefined, trace),
	);
}

async function loadYoutubeSabrSession(
	videoId: string,
	client: YoutubeSabrClient,
	reloadPlaybackParamsToken?: string,
	trace?: PlaybackTraceContext,
	candidate?: string,
): Promise<YoutubeSabrSession> {
	const perf = createYoutubeSabrPerformance(videoId, client, trace);
	try {
		let tokens = await perf.measure("poToken", () =>
			candidate
				? fetchCandidatePoToken(videoId, candidate, trace)
				: fetchPoToken(videoId, false, false, trace),
		);

		let innertube = await perf.measure("innertube", () =>
			getYoutubeInnertube(client, tokens.visitorData),
		);

		let videoInfo = await perf.measure("player", () =>
			fetchYoutubeResponses(
				videoId,
				innertube,
				tokens.visitorBoundPoToken,
				reloadPlaybackParamsToken,
			),
		);
		notePlayerCall(tokens.visitorData);
		const playability = videoInfo.playability_status;
		const usedUp =
			isIdentityRefusal(playability?.status, playability?.reason) &&
			youtubeIdentityBudget.noteRefusal(tokens.visitorData, videoId);
		const rejected = usedUp || isRejectedAnonymousSession(playability?.status, playability?.reason);
		if (rejected && !candidate) {
			if (usedUp) console.log(`[identity] renewing after refusals, videoId=${videoId}`);
			youtubeIdentityBudget.forget(tokens.visitorData);
			const refreshed = await perf.measure("identityRefresh", () =>
				youtubeSabrIdentityRefresher.refresh(videoId, client, tokens.visitorData, innertube, trace),
			);
			tokens = refreshed.tokens;
			innertube = refreshed.session;
			videoInfo = await perf.measure("player", () =>
				fetchYoutubeResponses(
					videoId,
					innertube,
					tokens.visitorBoundPoToken,
					reloadPlaybackParamsToken,
				),
			);
			notePlayerCall(tokens.visitorData);
		}
		if (videoInfo.playability_status?.status !== "OK") {
			throw new Error(
				`YouTube ${client} player response is ${videoInfo.playability_status?.status ?? "missing"}: ${videoInfo.playability_status?.reason ?? "no reason"}`,
			);
		}

		youtubeIdentityBudget.noteSuccess(tokens.visitorData);
		const channelAvatarUrl = getCachedYoutubeChannelAvatar(videoId) ?? "";
		if (!channelAvatarUrl) prefetchYoutubeChannelAvatar(videoId, innertube);
		const session = await perf.measure("sessionBuild", () =>
			buildYoutubeSabrSession(videoId, client, tokens, innertube, videoInfo, channelAvatarUrl),
		);
		perf.complete();
		return session;
	} finally {
		perf.log();
	}
}

function notePlayerCall(visitorData: string): void {
	if (!youtubeIdentityBudget.notePlayerCall(visitorData)) return;
	void getOrRefreshSession(true)
		.then((session) => {
			if (session.visitorData === visitorData) return;
			youtubeIdentityBudget.forget(visitorData);
			console.log("[identity] renewed in the background before YouTube's hourly limit");
		})
		.catch(() => undefined);
}

async function fetchYoutubeResponses(
	videoId: string,
	innertube: YoutubeInnertube,
	poToken: string,
	reloadPlaybackParamsToken?: string,
) {
	const endpoint = new YTNodes.NavigationEndpoint({ watchEndpoint: { videoId } });
	return endpoint.call<IPlayerResponse>(innertube.actions, {
		...buildYoutubeSabrPlayerRequest(
			innertube.session.player?.signature_timestamp,
			poToken,
			reloadPlaybackParamsToken,
		),
		parse: true,
	});
}

function prefetchYoutubeChannelAvatar(videoId: string, innertube: YoutubeInnertube): void {
	if (getCachedYoutubeChannelAvatar(videoId)) return;
	void channelAvatarRequests
		.run(videoId, async () => {
			const endpoint = new YTNodes.NavigationEndpoint({ watchNextEndpoint: { videoId } });
			const response = await endpoint.call(innertube.actions, { parse: false });
			const avatarUrl = findYoutubeChannelAvatarUrl(response.data);
			cacheYoutubeChannelAvatar(videoId, avatarUrl);
			return avatarUrl;
		})
		.catch(() => undefined);
}

function youtubeCategory(videoInfo: IPlayerResponse): string {
	const microformat = videoInfo.microformat;
	return microformat instanceof YTNodes.PlayerMicroformat ? (microformat.category ?? "") : "";
}

async function buildYoutubeSabrSession(
	videoId: string,
	client: YoutubeSabrClient,
	tokens: Awaited<ReturnType<typeof fetchPoToken>>,
	innertube: YoutubeInnertube,
	videoInfo: IPlayerResponse,
	channelAvatarUrl: string,
): Promise<YoutubeSabrSession> {
	const rawServerAbrStreamingUrl = videoInfo.streaming_data?.server_abr_streaming_url;
	const decipheredServerAbrStreamingUrl =
		await innertube.session.player?.decipher(rawServerAbrStreamingUrl);
	const serverAbrStreamingUrl = decipheredServerAbrStreamingUrl
		? withYoutubeClientVersion(
				decipheredServerAbrStreamingUrl,
				innertube.session.context.client.clientVersion,
			)
		: undefined;
	const player = innertube.session.player;
	const hlsManifestUrl = await decipherHlsManifestUrl(
		videoInfo.streaming_data?.hls_manifest_url,
		player ? (url) => player.decipher(url) : undefined,
	);
	const videoPlaybackUstreamerConfig =
		videoInfo.player_config?.media_common_config.media_ustreamer_request_config
			?.video_playback_ustreamer_config;

	if (!serverAbrStreamingUrl || !rawServerAbrStreamingUrl) {
		throw new Error("serverAbrStreamingUrl missing from YouTube player response");
	}
	if (!videoPlaybackUstreamerConfig) {
		throw new Error("videoPlaybackUstreamerConfig missing from YouTube player response");
	}

	const formats = (videoInfo.streaming_data?.adaptive_formats ?? [])
		.map((format) => buildSabrFormat(format))
		.filter((format) => format.mimeType?.includes("audio") || format.mimeType?.includes("video"));
	const adaptiveFormats = (videoInfo.streaming_data?.adaptive_formats ?? []).map((format) =>
		toYoutubeSabrAdaptiveFormat(format),
	);
	const details = videoInfo.video_details;
	const metadata = {
		title: details?.title ?? "",
		author: details?.author ?? "",
		channelId: details?.channel_id ?? "",
		channelAvatarUrl,
		description: details?.short_description ?? "",
		durationMs: (details?.duration ?? 0) * 1000,
		viewCount: details?.view_count ?? 0,
		thumbnailUrl: details?.thumbnail[0]?.url ?? "",
		tags: details?.keywords ?? [],
		category: youtubeCategory(videoInfo),
		isLive: details?.is_live ?? false,
		isLiveContent: details?.is_live_content ?? false,
	};

	return {
		videoId,
		client,
		visitorData: tokens.visitorData,
		poToken: tokens.visitorBoundPoToken,
		streamingPot: tokens.streamingPot,
		tokenGeneration: tokens.generation,
		serverAbrStreamingUrl,
		rawServerAbrStreamingUrl,
		hlsManifestUrl,
		videoPlaybackUstreamerConfig,
		durationMs: metadata.durationMs || null,
		title: metadata.title || null,
		metadata,
		formats,
		adaptiveFormats,
		...readPlayerExtras(videoInfo, client, tokens.videoBoundPoToken),
	};
}

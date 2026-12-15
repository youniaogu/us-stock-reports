import { formatLocalDate } from "../config.js";
import type { YouTubeVideo } from "../types.js";
import { inspectVideoPlayabilityAndCaptions } from "./transcript.js";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MEMBERS_TITLE_PATTERNS = [
  /members?\s*only/i,
  /会员专享/,
  /会员节目/,
  /会员版/,
  /仅限会员/,
  /【会员】/,
  /\[会员\]/,
];

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

export async function resolveChannelId(
  channelUrl: string,
  cachedChannelId?: string
): Promise<string> {
  if (cachedChannelId && /^UC[\w-]{20,}$/.test(cachedChannelId)) {
    return cachedChannelId;
  }

  const res = await fetch(channelUrl, {
    headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch channel page (${res.status}): ${channelUrl}`);
  }
  const html = await res.text();
  const match =
    html.match(/"channelId":"(UC[^"]+)"/) ||
    html.match(/channel_id=(UC[^"&]+)/);

  if (!match?.[1]) {
    throw new Error(`Could not resolve channelId from ${channelUrl}`);
  }
  return match[1];
}

export interface DailyFeedResult {
  channelName: string;
  targetDate: string;
  scannedCount: number;
  skippedMembersCount: number;
  videos: YouTubeVideo[];
}

export async function fetchDailyPublicVideos(options: {
  channelUrl: string;
  cachedChannelId?: string;
  targetDate: string; // YYYY-MM-DD
  timezone: string;
}): Promise<DailyFeedResult> {
  const channelId = await resolveChannelId(
    options.channelUrl,
    options.cachedChannelId
  );
  const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
  const res = await fetch(rssUrl, {
    headers: { "User-Agent": BROWSER_UA },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch YouTube RSS (${res.status}): ${rssUrl}`);
  }
  const xml = await res.text();

  const channelName = decodeXmlEntities(
    xml.match(/<feed[\s\S]*?<title>([\s\S]*?)<\/title>/)?.[1]?.trim() ||
      "RhinoFinance"
  );

  const entryMatches = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  let scannedCount = 0;
  let skippedMembersCount = 0;
  const videos: YouTubeVideo[] = [];

  for (const [, entry] of entryMatches) {
    scannedCount += 1;
    const videoId = entry.match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1]?.trim();
    const rawTitle = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim() ?? "";
    const publishedAt =
      entry.match(/<published>(.*?)<\/published>/)?.[1]?.trim() ?? "";
    if (!videoId || !publishedAt) continue;

    const publishedDate = new Date(publishedAt);
    if (Number.isNaN(publishedDate.getTime())) continue;

    const publishedDateLocal = formatLocalDate(publishedDate, options.timezone);

    // Strict rule: ONLY fetch videos published on targetDate (today by default)
    if (publishedDateLocal !== options.targetDate) {
      continue;
    }

    const title = decodeXmlEntities(rawTitle);
    const url = `https://www.youtube.com/watch?v=${videoId}`;

    // Layer 1: Title heuristic check for members-only videos
    if (MEMBERS_TITLE_PATTERNS.some((re) => re.test(title))) {
      skippedMembersCount += 1;
      console.log(`[youtube] Skipped members-only (title): ${title}`);
      continue;
    }

    // Layer 2: Authoritative playability check & caption extraction
    const inspection = await inspectVideoPlayabilityAndCaptions(videoId);
    if (inspection.isMembersOnly) {
      skippedMembersCount += 1;
      console.log(
        `[youtube] Skipped members-only (${inspection.skipReason}): ${title}`
      );
      continue;
    }

    if (inspection.skipReason) {
      console.log(
        `[youtube] Skipped unavailable video (${inspection.skipReason}): ${title}`
      );
      continue;
    }

    videos.push({
      videoId,
      title,
      url,
      publishedAt,
      publishedDateLocal,
      channelName,
      durationSeconds: inspection.durationSeconds,
      description: inspection.description,
      isMembersOnly: false,
      transcript: inspection.transcript,
      transcriptSource: inspection.transcript ? "youtube_captions" : "none",
    });
  }

  return {
    channelName,
    targetDate: options.targetDate,
    scannedCount,
    skippedMembersCount,
    videos,
  };
}

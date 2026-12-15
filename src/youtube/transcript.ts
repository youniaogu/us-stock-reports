const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface VideoInspection {
  isMembersOnly: boolean;
  skipReason?: string;
  durationSeconds?: number;
  description?: string;
  transcript: string | null;
}

interface CaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

interface PlayerResponse {
  playabilityStatus?: {
    status?: string;
    reason?: string;
    errorScreen?: {
      playerLegacyDesktopYpcOfferRenderer?: unknown;
      ypcTrailerRenderer?: unknown;
    };
  };
  videoDetails?: {
    lengthSeconds?: string;
    shortDescription?: string;
    isPrivate?: boolean;
    isLiveContent?: boolean;
  };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: CaptionTrack[];
    };
  };
}

function isMembersReason(reason?: string): boolean {
  if (!reason) return false;
  return /member|sponsors|join this channel|会员|频道会员/i.test(reason);
}

function pickBestCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | undefined {
  if (!tracks.length) return undefined;
  const preferredLangs = ["zh-Hans", "zh-CN", "zh-Hant", "zh-TW", "zh", "en"];
  for (const lang of preferredLangs) {
    const manual = tracks.find(
      (t) => t.languageCode?.toLowerCase() === lang.toLowerCase() && t.kind !== "asr"
    );
    if (manual) return manual;
  }
  for (const lang of preferredLangs) {
    const anyTrack = tracks.find((t) =>
      t.languageCode?.toLowerCase().startsWith(lang.toLowerCase().split("-")[0])
    );
    if (anyTrack) return anyTrack;
  }
  return tracks[0];
}

async function downloadCaptionText(baseUrl: string): Promise<string | null> {
  try {
    const url = baseUrl.includes("fmt=") ? baseUrl : `${baseUrl}&fmt=json3`;
    const res = await fetch(url, { headers: { "User-Agent": BROWSER_UA } });
    if (!res.ok) return null;
    const raw = await res.text();
    if (!raw.trim()) return null;

    const parsed = JSON.parse(raw) as {
      events?: Array<{ segs?: Array<{ utf8?: string }> }>;
    };
    const lines = (parsed.events ?? [])
      .map((ev) => (ev.segs ?? []).map((s) => s.utf8 ?? "").join(""))
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);

    const joined = lines.join("\n").trim();
    return joined.length > 0 ? joined : null;
  } catch {
    return null;
  }
}

export async function inspectVideoPlayabilityAndCaptions(
  videoId: string
): Promise<VideoInspection> {
  // Query InnerTube player endpoint (fast, structured JSON)
  const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14)",
    },
    body: JSON.stringify({
      videoId,
      context: {
        client: {
          clientName: "ANDROID",
          clientVersion: "20.10.38",
          hl: "zh-CN",
          gl: "US",
        },
      },
    }),
  });

  if (!res.ok) {
    return {
      isMembersOnly: false,
      skipReason: `player API HTTP ${res.status}`,
      transcript: null,
    };
  }

  const pr = (await res.json()) as PlayerResponse;
  const status = pr.playabilityStatus?.status ?? "UNKNOWN";
  const reason = pr.playabilityStatus?.reason;

  const hasOfferScreen = Boolean(
    pr.playabilityStatus?.errorScreen?.playerLegacyDesktopYpcOfferRenderer ||
      pr.playabilityStatus?.errorScreen?.ypcTrailerRenderer
  );

  if (status !== "OK") {
    if (isMembersReason(reason) || hasOfferScreen) {
      return {
        isMembersOnly: true,
        skipReason: reason || "members-only video",
        transcript: null,
      };
    }
    return {
      isMembersOnly: false,
      skipReason: `${status}${reason ? `: ${reason}` : ""}`,
      transcript: null,
    };
  }

  if (pr.videoDetails?.isPrivate) {
    return {
      isMembersOnly: true,
      skipReason: "private video",
      transcript: null,
    };
  }

  const durationSeconds = pr.videoDetails?.lengthSeconds
    ? Number(pr.videoDetails.lengthSeconds)
    : undefined;
  const description = pr.videoDetails?.shortDescription;

  const tracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const bestTrack = pickBestCaptionTrack(tracks);
  const transcript = bestTrack?.baseUrl
    ? await downloadCaptionText(bestTrack.baseUrl)
    : null;

  return {
    isMembersOnly: false,
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : undefined,
    description,
    transcript,
  };
}

import type { FutuNewsBundle } from "./news/futu.js";

export type Sentiment = "bullish" | "bearish" | "neutral" | "cautious";

export interface YouTubeVideo {
  videoId: string;
  title: string;
  url: string;
  publishedAt: string; // ISO-8601 UTC
  publishedDateLocal: string; // YYYY-MM-DD in configured timezone
  channelName: string;
  durationSeconds?: number;
  description?: string;
  isMembersOnly: boolean;
  skipReason?: string;
  transcript?: string | null;
  transcriptSource?: "youtube_captions" | "local_whisper" | "none";
}

export interface TickerView {
  ticker: string;
  companyName?: string;
  sentiment: Sentiment;
  thesis: string;
  keyLevels?: string; // e.g., "支撑 $125, 阻力 $142"
  catalysts?: string;
  actionIdea?: string;
}

export interface VideoAnalysis {
  videoId: string;
  title: string;
  url: string;
  publishedAt: string;
  publishedDateLocal: string;
  sourceMode: "captions" | "local_whisper" | "metadata_only";
  marketSummary: string;
  marketSentiment: Sentiment;
  macroPoints: string[];
  tickers: TickerView[];
  riskWarnings: string[];
  keyTakeaways: string[];
  rawNotes?: string;
}

export interface HistoricalTickerView {
  date: string;
  videoId: string;
  videoTitle: string;
  ticker: string;
  sentiment: Sentiment;
  thesis: string;
  keyLevels?: string;
}

export interface IbkrPortfolioSnapshot {
  connected: boolean;
  sourceLabel: string;
  fetchedAt: string;
  rawSummaryText?: string;
  rawPositionsText?: string;
  error?: string;
}

export interface PortfolioAdvice {
  overview: string;
  newsHighlights?: string[];
  positionAlerts: Array<{
    ticker: string;
    relevance: string;
    suggestion: string;
    riskLevel: "high" | "medium" | "low";
  }>;
  generalSuggestions: string[];
}

export interface DailyReport {
  date: string; // YYYY-MM-DD
  generatedAt: string;
  timezone: string;
  channelName: string;
  channelUrl: string;
  videosScanned: number;
  skippedMembersCount: number;
  analyses: VideoAnalysis[];
  historicalComparisons: Record<string, HistoricalTickerView[]>;
  futuNews?: FutuNewsBundle;
  ibkrSnapshot: IbkrPortfolioSnapshot;
  portfolioAdvice?: PortfolioAdvice;
  modelInfo: {
    analysisModel: string;
    whisperModel: string;
  };
}

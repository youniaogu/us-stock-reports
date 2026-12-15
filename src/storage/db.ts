import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  DailyReport,
  HistoricalTickerView,
  Sentiment,
  VideoAnalysis,
} from "../types.js";

export interface ArchivedReportRow {
  date: string;
  generatedAt: string;
  videoCount: number;
  htmlFilename: string;
}

export class AgentDatabase {
  private db: DatabaseSync;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "us-stock-agent.sqlite");
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS videos (
        video_id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        published_at TEXT NOT NULL,
        source_mode TEXT NOT NULL,
        analysis_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ticker_views (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        video_id TEXT NOT NULL,
        video_title TEXT NOT NULL,
        ticker TEXT NOT NULL,
        sentiment TEXT NOT NULL,
        thesis TEXT NOT NULL,
        key_levels TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ticker_views_ticker_date
        ON ticker_views (ticker, date DESC);

      CREATE TABLE IF NOT EXISTS daily_reports (
        date TEXT PRIMARY KEY,
        generated_at TEXT NOT NULL,
        video_count INTEGER NOT NULL,
        html_filename TEXT NOT NULL,
        report_json TEXT NOT NULL
      );
    `);
  }

  saveVideoAnalysis(analysis: VideoAnalysis): void {
    const now = new Date().toISOString();
    const upsertVideo = this.db.prepare(`
      INSERT INTO videos (video_id, date, title, url, published_at, source_mode, analysis_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(video_id) DO UPDATE SET
        title = excluded.title,
        source_mode = excluded.source_mode,
        analysis_json = excluded.analysis_json,
        created_at = excluded.created_at
    `);

    upsertVideo.run(
      analysis.videoId,
      analysis.publishedDateLocal,
      analysis.title,
      analysis.url,
      analysis.publishedAt,
      analysis.sourceMode,
      JSON.stringify(analysis),
      now
    );

    // Replace ticker views for this video so re-runs are idempotent
    this.db
      .prepare(`DELETE FROM ticker_views WHERE video_id = ?`)
      .run(analysis.videoId);

    const insertTicker = this.db.prepare(`
      INSERT INTO ticker_views (date, video_id, video_title, ticker, sentiment, thesis, key_levels, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const tv of analysis.tickers) {
      insertTicker.run(
        analysis.publishedDateLocal,
        analysis.videoId,
        analysis.title,
        tv.ticker,
        tv.sentiment,
        tv.thesis,
        tv.keyLevels ?? null,
        now
      );
    }
  }

  getHistoricalTickerViews(
    tickers: string[],
    beforeDate: string,
    limitPerTicker = 3
  ): Record<string, HistoricalTickerView[]> {
    const result: Record<string, HistoricalTickerView[]> = {};
    const uniqueTickers = [...new Set(tickers.map((t) => t.toUpperCase()))];

    const stmt = this.db.prepare(`
      SELECT date, video_id, video_title, ticker, sentiment, thesis, key_levels
      FROM ticker_views
      WHERE ticker = ? AND date < ?
      ORDER BY date DESC
      LIMIT ?
    `);

    for (const ticker of uniqueTickers) {
      const rows = stmt.all(ticker, beforeDate, limitPerTicker) as Array<{
        date: string;
        video_id: string;
        video_title: string;
        ticker: string;
        sentiment: string;
        thesis: string;
        key_levels: string | null;
      }>;

      if (rows.length > 0) {
        result[ticker] = rows.map((r) => ({
          date: r.date,
          videoId: r.video_id,
          videoTitle: r.video_title,
          ticker: r.ticker,
          sentiment: r.sentiment as Sentiment,
          thesis: r.thesis,
          keyLevels: r.key_levels ?? undefined,
        }));
      }
    }

    return result;
  }

  saveDailyReport(report: DailyReport, htmlFilename: string): void {
    const stmt = this.db.prepare(`
      INSERT INTO daily_reports (date, generated_at, video_count, html_filename, report_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET
        generated_at = excluded.generated_at,
        video_count = excluded.video_count,
        html_filename = excluded.html_filename,
        report_json = excluded.report_json
    `);

    stmt.run(
      report.date,
      report.generatedAt,
      report.analyses.length,
      htmlFilename,
      JSON.stringify(report)
    );
  }

  getDailyReport(date: string): ArchivedReportRow | null {
    const stmt = this.db.prepare(`
      SELECT date, generated_at, video_count, html_filename
      FROM daily_reports
      WHERE date = ?
    `);
    const row = stmt.get(date) as
      | {
          date: string;
          generated_at: string;
          video_count: number;
          html_filename: string;
        }
      | undefined;

    if (!row) return null;
    return {
      date: row.date,
      generatedAt: row.generated_at,
      videoCount: row.video_count,
      htmlFilename: row.html_filename,
    };
  }

  listArchivedReports(limit = 30): ArchivedReportRow[] {
    const stmt = this.db.prepare(`
      SELECT date, generated_at, video_count, html_filename
      FROM daily_reports
      ORDER BY date DESC
      LIMIT ?
    `);
    const rows = stmt.all(limit) as Array<{
      date: string;
      generated_at: string;
      video_count: number;
      html_filename: string;
    }>;

    return rows.map((r) => ({
      date: r.date,
      generatedAt: r.generated_at,
      videoCount: r.video_count,
      htmlFilename: r.html_filename,
    }));
  }

  close(): void {
    this.db.close();
  }
}

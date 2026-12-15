import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { formatLocalDate, loadConfig } from "./config.js";
import { fetchIbkrPortfolio } from "./ibkr/index.js";
import { analyzeVideo, synthesizePortfolioAdvice } from "./llm/analyzer.js";
import { publishReportsToGitHubPages } from "./publish/githubPages.js";
import { writeReportFiles } from "./report/htmlGenerator.js";
import { exportHtmlToPng } from "./report/imageExporter.js";
import { AgentDatabase } from "./storage/db.js";
import type { DailyReport, VideoAnalysis } from "./types.js";
import { fetchDailyPublicVideos } from "./youtube/channel.js";

interface CliFlags {
  date?: string;
  dryRun: boolean;
  openBrowser: boolean;
  force: boolean;
  noPublish: boolean;
}

function parseCliArgs(argv: string[]): CliFlags {
  const flags: CliFlags = {
    dryRun: false,
    openBrowser: false,
    force: false,
    noPublish: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      flags.dryRun = true;
    } else if (arg === "--open") {
      flags.openBrowser = true;
    } else if (arg === "--force" || arg === "-f") {
      flags.force = true;
    } else if (arg === "--no-publish") {
      flags.noPublish = true;
    } else if (arg === "--date" && argv[i + 1]) {
      flags.date = argv[++i];
    } else if (arg.startsWith("--date=")) {
      flags.date = arg.slice("--date=".length);
    }
  }
  return flags;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const flags = parseCliArgs(process.argv.slice(2));
  const targetDate = flags.date ?? formatLocalDate(new Date(), config.timezone);

  console.log("========================================");
  console.log(`US Stock Specialist Agent (${targetDate})`);
  console.log(`Channel : ${config.youtubeChannelUrl}`);
  console.log(`Timezone: ${config.timezone}`);
  console.log(
    `Mode    : ${flags.dryRun ? "DRY-RUN (no LLM calls)" : flags.force ? "LIVE (FORCE RERUN)" : "LIVE"}`
  );
  console.log("========================================");

  const db = new AgentDatabase(config.dataDir);

  try {
    // 0. Check if today's report already exists (avoid duplicate generation unless --force)
    if (!flags.dryRun && !flags.force) {
      const existing = db.getDailyReport(targetDate);
      if (existing && existing.videoCount > 0) {
        const existingHtmlPath = path.join(config.reportsDir, existing.htmlFilename);
        if (fs.existsSync(existingHtmlPath)) {
          console.log(
            `[cache] ${targetDate} 的研报已于 ${new Date(existing.generatedAt).toLocaleString("zh-CN", { timeZone: config.timezone })} 生成（包含 ${existing.videoCount} 条视频），跳过重复执行。`
          );
          console.log(`[report] 已有报告路径: ${existingHtmlPath}`);
          const existingPngPath = existingHtmlPath.replace(/\.html$/i, ".png");
          if (fs.existsSync(existingPngPath)) {
            console.log(`[image] 已有长图路径: ${existingPngPath}`);
          }
          if (config.githubPagesEnabled) {
            console.log(
              `[share] 微信网页链接: ${config.githubPagesBaseUrl}/${existing.htmlFilename}`
            );
            console.log(
              `[share] 微信长图链接: ${config.githubPagesBaseUrl}/${existing.htmlFilename.replace(/\.html$/i, ".png")}`
            );
          }
          console.log(`[tip] 如对结果不满意，可运行 npm run rerun 强制重新生成。`);
          if (flags.openBrowser) {
            execFile("open", [existingHtmlPath]);
          }
          return;
        }
      }
    }

    // 1. Fetch today's public videos only (excluding members-only)
    const feed = await fetchDailyPublicVideos({
      channelUrl: config.youtubeChannelUrl,
      cachedChannelId: config.youtubeChannelId,
      targetDate,
      timezone: config.timezone,
    });

    console.log(
      `[youtube] Scanned ${feed.scannedCount} recent entries -> ${feed.videos.length} public video(s) on ${targetDate} (skipped ${feed.skippedMembersCount} members-only).`
    );

    // 2. Analyze videos (or produce metadata preview in dry-run)
    const analyses: VideoAnalysis[] = [];
    for (const video of feed.videos) {
      if (flags.dryRun) {
        analyses.push({
          videoId: video.videoId,
          title: video.title,
          url: video.url,
          publishedAt: video.publishedAt,
          publishedDateLocal: video.publishedDateLocal,
          sourceMode: "metadata_only",
          marketSummary:
            "【Dry-Run 预览】已成功抓取到当日公开视频。填入 OPENROUTER_API_KEY 后执行 npm start 即可生成完整 AI 深度研报。",
          marketSentiment: "neutral",
          macroPoints: [
            `视频时长：${video.durationSeconds ? Math.round(video.durationSeconds / 60) + " 分钟" : "未知"}`,
            `字幕状态：${video.transcript ? "已获取 YouTube 字幕" : "无 YouTube 字幕（正式运行将通过本机 yt-dlp + Whisper 免费转写文字后交由 DeepSeek 分析）"}`,
          ],
          tickers: [],
          riskWarnings: [],
          keyTakeaways: [],
        });
      } else {
        const analysis = await analyzeVideo(video, config);
        analyses.push(analysis);
        db.saveVideoAnalysis(analysis);
      }
    }

    // 3. Look up historical views from SQLite for cross-day comparison
    const mentionedTickers = analyses.flatMap((a) =>
      a.tickers.map((t) => t.ticker)
    );
    const historicalComparisons = db.getHistoricalTickerViews(
      mentionedTickers,
      targetDate
    );

    // 4. Optional IBKR portfolio snapshot (Flex read-only preferred, MCP fallback) + cross-check advice
    const ibkrSnapshot = await fetchIbkrPortfolio(config);
    const portfolioAdvice =
      !flags.dryRun && ibkrSnapshot.connected
        ? await synthesizePortfolioAdvice({
            analyses,
            historicalComparisons,
            ibkrSnapshot,
            config,
          })
        : undefined;

    // 5. Build & persist daily report + HTML files
    const report: DailyReport = {
      date: targetDate,
      generatedAt: new Date().toISOString(),
      timezone: config.timezone,
      channelName: feed.channelName,
      channelUrl: config.youtubeChannelUrl,
      videosScanned: feed.scannedCount,
      skippedMembersCount: feed.skippedMembersCount,
      analyses,
      historicalComparisons,
      ibkrSnapshot,
      portfolioAdvice,
      modelInfo: {
        analysisModel: config.openrouterAnalysisModel,
        whisperModel: config.whisperModelName,
      },
    };

    const datedFilename = `${targetDate}.html`;
    if (!flags.dryRun) {
      db.saveDailyReport(report, datedFilename);
    }

    const archivedRows = db.listArchivedReports(30);
    const publicReportsDir = path.join(config.dataDir, "public-reports");
    const files = writeReportFiles({
      reportsDir: config.reportsDir,
      publicReportsDir: flags.dryRun ? undefined : publicReportsDir,
      report,
      archivedRows,
    });

    console.log(`[report] Generated HTML report: ${files.datedPath}`);
    console.log(`[report] Latest report symlink/copy: ${files.latestPath}`);
    console.log(`[report] Archive index: ${files.indexPath}`);

    if (!flags.dryRun) {
      try {
        const datedPngPath = path.join(config.reportsDir, `${targetDate}.png`);
        const latestPngPath = path.join(config.reportsDir, "latest.png");
        const img = await exportHtmlToPng({
          htmlPath: files.datedPath,
          outputPath: datedPngPath,
          latestOutputPath: latestPngPath,
        });
        console.log(`[image] Generated Retina PNG: ${img.outputPath}`);

        // Also export public-safe PNG (without private IBKR section) for GitHub Pages
        const publicDatedHtml = path.join(publicReportsDir, `${targetDate}.html`);
        if (fs.existsSync(publicDatedHtml)) {
          await exportHtmlToPng({
            htmlPath: publicDatedHtml,
            outputPath: path.join(publicReportsDir, `${targetDate}.png`),
            latestOutputPath: path.join(publicReportsDir, "latest.png"),
          });
        }
      } catch (err) {
        console.warn(
          `[image] 导出 PNG 图片失败（不影响 HTML 报告）: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (!flags.dryRun && !flags.noPublish && config.githubPagesEnabled) {
      try {
        const pub = publishReportsToGitHubPages({
          config,
          sourceDir: publicReportsDir,
          targetDate,
        });
        if (pub.published) {
          console.log(`[share] 已发布到外网（可直接发微信分享）：`);
          if (pub.datedUrl) console.log(`[share] 当日网页: ${pub.datedUrl}`);
          if (pub.datedImageUrl) console.log(`[share] 当日长图: ${pub.datedImageUrl}`);
          console.log(`[share] 最新网页: ${pub.latestUrl}`);
          console.log(`[share] 最新长图: ${pub.latestImageUrl}`);
          console.log(`[share] 历史归档: ${pub.indexUrl}`);
        }
      } catch (err) {
        console.warn(
          `[share] GitHub Pages 发布失败（不影响本地报告）: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (flags.openBrowser) {
      execFile("open", [files.latestPath]);
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error("[fatal]", err instanceof Error ? err.message : err);
  process.exit(1);
});

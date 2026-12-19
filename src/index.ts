import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { formatLocalDate, loadConfig } from "./config.js";
import { fetchIbkrPortfolio } from "./ibkr/index.js";
import { analyzeVideo, synthesizePortfolioAdvice } from "./llm/analyzer.js";
import { fetchFutuHotNews } from "./news/futu.js";
import { publishReportsToGitHubPages } from "./publish/githubPages.js";
import { writeReportFiles } from "./report/htmlGenerator.js";
import { exportHtmlToPng } from "./report/imageExporter.js";
import {
  sendMacNotification,
  writeAgentStatus,
  type AgentStatusPayload,
} from "./status.js";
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

  const startedAt = new Date().toISOString();
  const scheduleDesc = "每天 12:00（关机/休眠后开机自动补跑）";
  const updateStatus = (
    partial: Partial<AgentStatusPayload> & {
      state: AgentStatusPayload["state"];
      stage: string;
    }
  ) => {
    if (flags.dryRun) return;
    writeAgentStatus(config.reportsDir, {
      date: targetDate,
      startedAt,
      updatedAt: new Date().toISOString(),
      schedule: scheduleDesc,
      ...partial,
    });
  };

  const db = new AgentDatabase(config.dataDir);

  try {
    // 0. Check if today's report already exists (avoid duplicate generation unless --force)
    if (!flags.dryRun && !flags.force) {
      const existing = db.getDailyReport(targetDate);
      if (existing && existing.videoCount > 0) {
        const publicHtmlPath = path.join(
          config.reportsDir,
          "public",
          existing.htmlFilename
        );
        const privateHtmlPath = path.join(
          config.reportsDir,
          "private",
          `${targetDate}-ibkr.html`
        );
        const hubPath = path.join(config.reportsDir, "index.html");
        if (fs.existsSync(publicHtmlPath)) {
          updateStatus({
            state: "skipped_cached",
            stage: `今日（${targetDate}）研报已生成，自动跳过重复运行`,
            finishedAt: existing.generatedAt,
            videoCount: existing.videoCount,
          });
          console.log(
            `[cache] ${targetDate} 的两份研报已于 ${new Date(existing.generatedAt).toLocaleString("zh-CN", { timeZone: config.timezone })} 生成（包含 ${existing.videoCount} 条视频），跳过重复执行。`
          );
          console.log(`[hub]    本地工作台入口: ${hubPath}`);
          console.log(`[public] 报告1（公开解析）: ${publicHtmlPath}`);
          if (fs.existsSync(privateHtmlPath)) {
            console.log(`[private]报告2（IBKR建议）: ${privateHtmlPath}`);
          }
          const publicPngPath = publicHtmlPath.replace(/\.html$/i, ".png");
          if (fs.existsSync(publicPngPath)) {
            console.log(`[image]  公开长图（可发微信）: ${publicPngPath}`);
          }
          if (config.githubPagesEnabled) {
            console.log(
              `[share]  外网公开网页: ${config.githubPagesBaseUrl}/${existing.htmlFilename}`
            );
            console.log(
              `[share]  外网公开长图: ${config.githubPagesBaseUrl}/${existing.htmlFilename.replace(/\.html$/i, ".png")}`
            );
          }
          console.log(`[tip] 如对结果不满意，可运行 npm run rerun 强制重新生成。`);
          if (flags.openBrowser) {
            execFile("open", [fs.existsSync(hubPath) ? hubPath : publicHtmlPath]);
          }
          return;
        }
      }
    }

    updateStatus({
      state: "running",
      stage: "步骤 1/5：正在扫描犀牛哥今日公开视频...",
    });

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
        updateStatus({
          state: "running",
          stage: `步骤 2/5：正在下载音频、本地 Whisper 转写并由 DeepSeek 解析视频...`,
          videoCount: feed.videos.length,
          videoTitle: video.title,
        });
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

    updateStatus({
      state: "running",
      stage: "步骤 3/5：正在拉取 IBKR 持仓与富途热点新闻并做综合诊断...",
      videoCount: feed.videos.length,
      videoTitle: feed.videos[0]?.title,
    });

    // 4. Fetch Futu hot news & 7x24 flashes + IBKR portfolio snapshot in parallel
    const [futuNews, ibkrSnapshot] = await Promise.all([
      fetchFutuHotNews({ maxHeadlines: 18, maxFlashes: 18 }),
      fetchIbkrPortfolio(config),
    ]);

    const portfolioAdvice =
      !flags.dryRun && ibkrSnapshot.connected
        ? await synthesizePortfolioAdvice({
            analyses,
            historicalComparisons,
            futuNews,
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
      futuNews,
      ibkrSnapshot,
      portfolioAdvice,
      modelInfo: {
        analysisModel: config.openrouterAnalysisModel,
        whisperModel: config.whisperModelName,
      },
    };

    const datedFilename = `${targetDate}.html`;
    if (flags.dryRun) {
      console.log(
        `[dry-run] 预览完成（未覆盖本地 latest.html / 长图 / 数据库）。如需正式生成请运行 npm start -- --open`
      );
      return;
    }

    db.saveDailyReport(report, datedFilename);

    const archivedRows = db.listArchivedReports(30);
    const files = writeReportFiles({
      reportsDir: config.reportsDir,
      report,
      archivedRows,
      githubPagesBaseUrl: config.githubPagesEnabled
        ? config.githubPagesBaseUrl
        : undefined,
    });

    console.log(`[hub]    本地工作台入口  : ${files.hubPath}`);
    console.log(`[public] 报告1（公开解析）: ${files.publicDatedPath}`);
    console.log(`[private]报告2（IBKR建议）: ${files.privateDatedPath}`);

    if (!flags.dryRun) {
      updateStatus({
        state: "running",
        stage: "步骤 4/5：正在生成双报告 HTML 与高清长图...",
        videoCount: feed.videos.length,
        videoTitle: feed.videos[0]?.title,
      });
      try {
        // Export Report 1 (Public WeChat-safe PNG)
        const publicPng = await exportHtmlToPng({
          htmlPath: files.publicDatedPath,
          outputPath: path.join(files.publicDir, `${targetDate}.png`),
          latestOutputPath: path.join(files.publicDir, "latest.png"),
        });
        console.log(`[image]  报告1公开长图   : ${publicPng.outputPath}`);

        // Export Report 2 (Private local IBKR advice PNG)
        const privatePng = await exportHtmlToPng({
          htmlPath: files.privateDatedPath,
          outputPath: path.join(files.privateDir, `${targetDate}-ibkr.png`),
          latestOutputPath: path.join(files.privateDir, "latest-ibkr.png"),
        });
        console.log(`[image]  报告2私密长图   : ${privatePng.outputPath}`);
      } catch (err) {
        console.warn(
          `[image] 导出 PNG 图片失败（不影响 HTML 报告）: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (!flags.dryRun && !flags.noPublish && config.githubPagesEnabled) {
      updateStatus({
        state: "running",
        stage: "步骤 5/5：正在推送公开解析与长图到 GitHub Pages...",
        videoCount: feed.videos.length,
        videoTitle: feed.videos[0]?.title,
      });
      try {
        // ONLY publish reports/public/ (never reports/private/)
        const pub = publishReportsToGitHubPages({
          config,
          sourceDir: files.publicDir,
          targetDate,
        });
        if (pub.published) {
          console.log(`[share] 已发布「报告1：公开解析」到外网（可直接发微信分享）：`);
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

    updateStatus({
      state: "success",
      stage:
        feed.videos.length > 0
          ? `今日（${targetDate}）分析已完成（${feed.videos.length} 条视频）`
          : `今日（${targetDate}）扫描完成，暂无公开新视频`,
      finishedAt: new Date().toISOString(),
      videoCount: feed.videos.length,
      videoTitle: feed.videos[0]?.title,
    });

    sendMacNotification(
      "美股投研 Agent 已更新",
      feed.videos.length > 0
        ? `${targetDate} 双报告与长图已生成，打开书签工作台即可查看`
        : `${targetDate} 今日暂无公开新视频`
    );

    if (flags.openBrowser) {
      execFile("open", [files.hubPath]);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateStatus({
      state: "error",
      stage: "运行失败（可查看下方报错详情）",
      finishedAt: new Date().toISOString(),
      errorMessage: msg,
    });
    sendMacNotification("美股投研 Agent 运行失败", msg);
    throw err;
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error("[fatal]", err instanceof Error ? err.message : err);
  process.exit(1);
});

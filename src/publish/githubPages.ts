import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../config.js";

export interface PublishResult {
  published: boolean;
  datedUrl?: string;
  datedImageUrl?: string;
  latestUrl?: string;
  latestImageUrl?: string;
  indexUrl?: string;
  reason?: string;
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function ensurePagesDocsEnabled(repo: string): void {
  try {
    execFileSync(
      "gh",
      [
        "api",
        "-X",
        "PUT",
        `repos/${repo}/pages`,
        "-f",
        "source[branch]=main",
        "-f",
        "source[path]=/docs",
      ],
      { stdio: "ignore" }
    );
  } catch {
    try {
      execFileSync(
        "gh",
        [
          "api",
          "-X",
          "POST",
          `repos/${repo}/pages`,
          "-f",
          "source[branch]=main",
          "-f",
          "source[path]=/docs",
        ],
        { stdio: "ignore" }
      );
    } catch {
      // Already enabled
    }
  }
}

export function publishReportsToGitHubPages(options: {
  config: AppConfig;
  sourceDir: string;
  targetDate?: string;
}): PublishResult {
  const { config, sourceDir, targetDate } = options;
  if (!config.githubPagesEnabled || !config.githubPagesRepo) {
    return { published: false, reason: "GitHub Pages 未启用" };
  }

  if (!fs.existsSync(sourceDir)) {
    return { published: false, reason: `未找到报告目录: ${sourceDir}` };
  }

  const publishableFiles = fs
    .readdirSync(sourceDir)
    .filter((f) => f.endsWith(".html") || f.endsWith(".png"));

  if (publishableFiles.length === 0) {
    return { published: false, reason: "没有可发布的 HTML/PNG 报告文件" };
  }

  const projectDir = process.cwd();
  const docsDir = path.join(projectDir, "docs");
  fs.mkdirSync(docsDir, { recursive: true });

  // Copy ONLY sanitized HTML & PNG files into ./docs (never .env, data/, or private reports/)
  for (const file of publishableFiles) {
    fs.copyFileSync(path.join(sourceDir, file), path.join(docsDir, file));
  }
  fs.writeFileSync(path.join(docsDir, ".nojekyll"), "", "utf-8");

  if (!fs.existsSync(path.join(projectDir, ".git"))) {
    return {
      published: false,
      reason: "当前项目尚未初始化 git 仓库，无法自动推送 docs/。",
    };
  }

  // Only stage docs/ so daily automated publishing never leaks untracked/local files
  runGit(projectDir, ["add", "docs/"]);
  const staged = runGit(projectDir, ["diff", "--cached", "--name-only", "--", "docs/"]);
  if (staged) {
    const commitMsg = targetDate
      ? `chore: publish US stock report & image (${targetDate})`
      : `chore: publish US stock reports & images`;
    runGit(projectDir, ["commit", "-m", commitMsg, "--", "docs/"]);
    runGit(projectDir, ["push", "origin", "main"]);
  }

  ensurePagesDocsEnabled(config.githubPagesRepo);

  const base = config.githubPagesBaseUrl;
  return {
    published: true,
    datedUrl: targetDate ? `${base}/${targetDate}.html` : undefined,
    datedImageUrl: targetDate ? `${base}/${targetDate}.png` : undefined,
    latestUrl: `${base}/latest.html`,
    latestImageUrl: `${base}/latest.png`,
    indexUrl: `${base}/`,
  };
}

// Allow running standalone via `npm run publish`
if (
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("githubPages")
) {
  import("../config.js").then(({ loadConfig }) => {
    const config = loadConfig();
    const publicDir = path.join(config.dataDir, "public-reports");
    const sourceDir =
      fs.existsSync(publicDir) &&
      fs.readdirSync(publicDir).some((f) => f.endsWith(".html"))
        ? publicDir
        : config.reportsDir;

    const result = publishReportsToGitHubPages({ config, sourceDir });
    if (result.published) {
      console.log(`[publish] 已发布 HTML 与长图到 GitHub Pages！`);
      console.log(`[publish] 最新网页（微信可分享）: ${result.latestUrl}`);
      console.log(`[publish] 最新长图（微信可分享）: ${result.latestImageUrl}`);
      console.log(`[publish] 历史归档目录         : ${result.indexUrl}`);
    } else {
      console.error(`[publish] 发布跳过: ${result.reason}`);
      process.exit(1);
    }
  });
}

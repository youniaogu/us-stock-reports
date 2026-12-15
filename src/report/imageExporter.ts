import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const BROWSER_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Arc.app/Contents/MacOS/Arc",
];

function findSystemChrome(): string {
  for (const candidate of BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    "未检测到本机 Chrome/Edge/Brave 浏览器，无法渲染导出图片。"
  );
}

export async function exportHtmlToPng(options: {
  htmlPath: string;
  outputPath: string;
  latestOutputPath?: string;
  width?: number;
  deviceScaleFactor?: number;
}): Promise<{ outputPath: string; latestOutputPath?: string }> {
  if (!fs.existsSync(options.htmlPath)) {
    throw new Error(`未找到源 HTML 文件: ${options.htmlPath}`);
  }

  const executablePath = findSystemChrome();
  const width = options.width ?? 820;
  const deviceScaleFactor = options.deviceScaleFactor ?? 2;

  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor,
    });
    const page = await context.newPage();

    await page.goto(pathToFileURL(options.htmlPath).href, {
      waitUntil: "networkidle",
    });

    // Hide navigation links in exported poster image for clean WeChat sharing
    await page.addStyleTag({
      content: `
        .nav-links { display: none !important; }
        .container { padding-top: 24px !important; padding-bottom: 32px !important; }
      `,
    });

    await page.screenshot({
      path: options.outputPath,
      fullPage: true,
      type: "png",
    });

    if (options.latestOutputPath) {
      fs.copyFileSync(options.outputPath, options.latestOutputPath);
    }

    return {
      outputPath: options.outputPath,
      latestOutputPath: options.latestOutputPath,
    };
  } finally {
    await browser.close();
  }
}

// Standalone CLI: `npm run export-image` or `npm run export-image -- --date 2026-12-15 --open`
if (
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("imageExporter")
) {
  import("../config.js").then(async ({ loadConfig }) => {
    const config = loadConfig();
    const args = process.argv.slice(2);
    let dateArg: string | undefined;
    let shouldOpen = false;

    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--open") {
        shouldOpen = true;
      } else if (args[i] === "--date" && args[i + 1]) {
        dateArg = args[++i];
      } else if (args[i].startsWith("--date=")) {
        dateArg = args[i].slice("--date=".length);
      }
    }

    const htmlPath = dateArg
      ? path.join(config.reportsDir, `${dateArg}.html`)
      : path.join(config.reportsDir, "latest.html");

    const outputPath = dateArg
      ? path.join(config.reportsDir, `${dateArg}.png`)
      : path.join(config.reportsDir, "latest.png");

    const latestOutputPath = dateArg
      ? path.join(config.reportsDir, "latest.png")
      : undefined;

    console.log(`[image] Exporting ${htmlPath} -> ${outputPath} ...`);
    const res = await exportHtmlToPng({
      htmlPath,
      outputPath,
      latestOutputPath,
    });
    console.log(`[image] 导出成功: ${res.outputPath}`);
    if (res.latestOutputPath) {
      console.log(`[image] 最新图片: ${res.latestOutputPath}`);
    }
    if (shouldOpen) {
      execFile("open", [res.outputPath]);
    }
  });
}

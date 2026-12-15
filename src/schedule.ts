import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LABEL = "com.chico.us-stock-agent";
const PLIST_DIR = path.join(os.homedir(), "Library", "LaunchAgents");
const PLIST_PATH = path.join(PLIST_DIR, `${LABEL}.plist`);
const PROJECT_DIR = process.cwd();
const DATA_DIR = path.join(PROJECT_DIR, "data");
const STDOUT_LOG = path.join(DATA_DIR, "schedule.log");
const STDERR_LOG = path.join(DATA_DIR, "schedule-error.log");

function getDomainTarget(): string {
  const uid = process.getuid ? process.getuid() : 501;
  return `gui/${uid}`;
}

function buildPlist(hour = 12, minute = 0): string {
  const nodeBinDir = path.dirname(process.execPath);
  const npmBin = path.join(nodeBinDir, "npm");
  const fullPath = `${nodeBinDir}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${npmBin}</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${PROJECT_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${fullPath}</string>
    <key>HOME</key>
    <string>${os.homedir()}</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${hour}</integer>
    <key>Minute</key>
    <integer>${minute}</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>${STDOUT_LOG}</string>
  <key>StandardErrorPath</key>
  <string>${STDERR_LOG}</string>
  <key>RunAtLoad</key>
  <false/>
</dict>
</plist>
`;
}

function tryBootout(): void {
  try {
    execFileSync("launchctl", ["bootout", `${getDomainTarget()}/${LABEL}`], {
      stdio: "ignore",
    });
  } catch {
    // not loaded yet
  }
}

function install(): void {
  fs.mkdirSync(PLIST_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const plist = buildPlist(12, 0);
  fs.writeFileSync(PLIST_PATH, plist, "utf-8");

  tryBootout();
  execFileSync("launchctl", ["bootstrap", getDomainTarget(), PLIST_PATH], {
    stdio: "inherit",
  });

  console.log(`[schedule] 已安装并启用每日 12:00 定时任务！`);
  console.log(`[schedule] Plist: ${PLIST_PATH}`);
  console.log(`[schedule] 日志 : ${STDOUT_LOG}`);
  console.log(
    `[schedule] 提示 : 当天若已生成过研报会自动跳过；如需强制重跑，执行 npm run rerun`
  );
}

function uninstall(): void {
  tryBootout();
  if (fs.existsSync(PLIST_PATH)) {
    fs.unlinkSync(PLIST_PATH);
  }
  console.log(`[schedule] 已停止并移除每日定时任务（${LABEL}）。`);
}

function status(): void {
  const exists = fs.existsSync(PLIST_PATH);
  console.log(`Plist 文件: ${exists ? PLIST_PATH : "未安装"}`);
  try {
    const out = execFileSync(
      "launchctl",
      ["print", `${getDomainTarget()}/${LABEL}`],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }
    );
    const stateLine =
      out.split("\n").find((l) => l.includes("state ="))?.trim() || "loaded";
    console.log(`launchd 状态: 已加载 (${stateLine})`);
  } catch {
    console.log(`launchd 状态: 未加载`);
  }
}

const cmd = process.argv[2] || "status";
if (cmd === "install") {
  install();
} else if (cmd === "uninstall") {
  uninstall();
} else if (cmd === "status") {
  status();
} else {
  console.error(`未知命令: ${cmd}（支持 install | uninstall | status）`);
  process.exit(1);
}

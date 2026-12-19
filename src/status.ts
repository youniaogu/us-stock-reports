import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type AgentRunState = "running" | "success" | "skipped_cached" | "error";

export interface AgentStatusPayload {
  state: AgentRunState;
  date: string;
  stage: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  videoCount?: number;
  videoTitle?: string;
  errorMessage?: string;
  schedule: string;
}

export function writeAgentStatus(
  reportsDir: string,
  payload: AgentStatusPayload
): void {
  try {
    fs.mkdirSync(reportsDir, { recursive: true });
    const jsPath = path.join(reportsDir, "status.js");
    const jsonPath = path.join(reportsDir, "status.json");
    const serialized = JSON.stringify(payload, null, 2);
    fs.writeFileSync(jsonPath, serialized, "utf-8");
    fs.writeFileSync(
      jsPath,
      `window.__AGENT_STATUS__ = ${serialized};\n`,
      "utf-8"
    );
  } catch {
    // Non-fatal
  }
}

export function sendMacNotification(title: string, message: string): void {
  try {
    const safeTitle = title.replace(/"/g, '\\"');
    const safeMsg = message.replace(/"/g, '\\"').slice(0, 160);
    execFile("osascript", [
      "-e",
      `display notification "${safeMsg}" with title "${safeTitle}"`,
    ]);
  } catch {
    // Ignore if notification fails
  }
}

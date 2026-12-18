import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { AppConfig } from "../config.js";

const execFileAsync = promisify(execFile);

const WHISPER_INITIAL_PROMPT =
  "以下是美股财经频道视野环球财经犀牛哥的简体中文节目，常涉及美联储、标普500、纳斯达克、SPY、QQQ、NVDA、TSLA、AAPL、MSFT、META、AMZN、GOOG、AVGO、AMD、TSM、PLTR、JPM、XLP、XLV等美股标的与财报、支撑位、阻力位分析。";

async function downloadFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const tmpPath = `${destPath}.downloading`;
  const fileStream = fs.createWriteStream(tmpPath);
  const reader = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        fileStream.write(Buffer.from(value));
      }
    }
    await new Promise<void>((resolve, reject) => {
      fileStream.end(() => resolve());
      fileStream.on("error", reject);
    });
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    fileStream.destroy();
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    throw err;
  }
}

export async function ensureWhisperModel(config: AppConfig): Promise<string> {
  const modelsDir = path.join(config.dataDir, "models");
  fs.mkdirSync(modelsDir, { recursive: true });
  const modelPath = path.join(modelsDir, config.whisperModelName);

  if (fs.existsSync(modelPath) && fs.statSync(modelPath).size > 10_000_000) {
    return modelPath;
  }

  const urls = [
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${config.whisperModelName}`,
    `https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/${config.whisperModelName}`,
  ];

  console.log(
    `[whisper] Downloading local Whisper model (${config.whisperModelName}) for first-time use...`
  );

  let lastErr: unknown;
  for (const url of urls) {
    try {
      await downloadFile(url, modelPath);
      console.log(`[whisper] Model ready: ${modelPath}`);
      return modelPath;
    } catch (err) {
      lastErr = err;
      console.warn(
        `[whisper] Download failed from ${url}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  throw new Error(
    `Failed to download Whisper model ${config.whisperModelName}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`
  );
}

async function resolveWhisperBinary(): Promise<string> {
  const candidates = ["whisper-cli", "whisper-cpp", "/opt/homebrew/bin/whisper-cli"];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ["--help"], { timeout: 5000 });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error(
    "未找到本地 whisper-cli，请先运行 `brew install whisper-cpp yt-dlp ffmpeg`。"
  );
}

export async function transcribeYouTubeVideoLocally(options: {
  videoId: string;
  url: string;
  config: AppConfig;
}): Promise<string> {
  const transcriptsDir = path.join(options.config.dataDir, "transcripts");
  const tmpDir = path.join(options.config.dataDir, "tmp");
  fs.mkdirSync(transcriptsDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  const cachedTxtPath = path.join(transcriptsDir, `${options.videoId}.txt`);
  if (fs.existsSync(cachedTxtPath)) {
    const cached = fs.readFileSync(cachedTxtPath, "utf-8").trim();
    if (cached.length > 50) {
      console.log(`[whisper] Using cached local transcript: ${cachedTxtPath}`);
      return cached;
    }
  }

  const whisperBin = await resolveWhisperBinary();
  const modelPath = await ensureWhisperModel(options.config);

  const audioTemplate = path.join(tmpDir, `${options.videoId}.%(ext)s`);
  const wavPath = path.join(tmpDir, `${options.videoId}.wav`);
  const outPrefix = path.join(transcriptsDir, options.videoId);

  let downloadedAudio: string | undefined;

  try {
    const cookieArgs: string[] = [];
    const defaultCookieFile = path.join(options.config.dataDir, "youtube-cookies.txt");
    const explicitCookieFile = options.config.ytdlpCookiesFile;

    if (explicitCookieFile && fs.existsSync(explicitCookieFile)) {
      cookieArgs.push("--cookies", explicitCookieFile);
      console.log(`[yt-dlp] Using cookies file: ${explicitCookieFile}`);
    } else if (fs.existsSync(defaultCookieFile)) {
      cookieArgs.push("--cookies", defaultCookieFile);
      console.log(`[yt-dlp] Using cookies file: ${defaultCookieFile}`);
    } else if (options.config.ytdlpCookiesFromBrowser) {
      cookieArgs.push("--cookies-from-browser", options.config.ytdlpCookiesFromBrowser);
      console.log(
        `[yt-dlp] Using cookies from browser: ${options.config.ytdlpCookiesFromBrowser}`
      );
    }

    console.log(`[yt-dlp] Downloading audio for ${options.videoId}...`);
    await execFileAsync(
      "yt-dlp",
      [
        "--no-playlist",
        ...cookieArgs,
        "-f",
        "bestaudio[ext=m4a]/bestaudio",
        "-o",
        audioTemplate,
        options.url,
      ],
      { maxBuffer: 10 * 1024 * 1024, timeout: 10 * 60 * 1000 }
    );

    const files = fs
      .readdirSync(tmpDir)
      .filter(
        (f) =>
          f.startsWith(`${options.videoId}.`) &&
          !f.endsWith(".wav") &&
          !f.endsWith(".part")
      );
    if (files.length === 0) {
      throw new Error(`yt-dlp did not produce an audio file for ${options.videoId}`);
    }
    downloadedAudio = path.join(tmpDir, files[0]);

    console.log(`[ffmpeg] Converting audio to 16kHz mono WAV...`);
    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", downloadedAudio, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavPath],
      { maxBuffer: 10 * 1024 * 1024, timeout: 5 * 60 * 1000 }
    );

    console.log(
      `[whisper] Transcribing locally with ${options.config.whisperModelName} (Apple Silicon Metal)...`
    );
    await execFileAsync(
      whisperBin,
      [
        "-m",
        modelPath,
        "-f",
        wavPath,
        "-l",
        "zh",
        "-nt",
        "-otxt",
        "-of",
        outPrefix,
        "--prompt",
        WHISPER_INITIAL_PROMPT,
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 15 * 60 * 1000 }
    );

    if (!fs.existsSync(cachedTxtPath)) {
      throw new Error(`whisper-cli did not output ${cachedTxtPath}`);
    }

    const transcript = fs.readFileSync(cachedTxtPath, "utf-8").trim();
    console.log(
      `[whisper] Local transcription complete (${transcript.length} chars).`
    );
    return transcript;
  } finally {
    if (downloadedAudio && fs.existsSync(downloadedAudio)) {
      fs.unlinkSync(downloadedAudio);
    }
    if (fs.existsSync(wavPath)) {
      fs.unlinkSync(wavPath);
    }
  }
}

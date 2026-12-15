export interface FutuNewsItem {
  id: string;
  kind: "headline" | "flash";
  title: string;
  content?: string;
  source?: string;
  publishedAt?: string;
  url?: string;
}

export interface FutuNewsBundle {
  fetchedAt: string;
  headlines: FutuNewsItem[];
  flashes: FutuNewsItem[];
  error?: string;
}

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json",
};

function formatUnixSec(raw?: string | number): string | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString();
}

export async function fetchFutuHotNews(options?: {
  maxHeadlines?: number;
  maxFlashes?: number;
}): Promise<FutuNewsBundle> {
  const fetchedAt = new Date().toISOString();
  const maxHeadlines = options?.maxHeadlines ?? 18;
  const maxFlashes = options?.maxFlashes ?? 18;

  try {
    const [marketRes, flashRes] = await Promise.all([
      fetch(
        `https://news.futunn.com/news-site-api/main/get-market-list?marketType=2&pageSize=${maxHeadlines}`,
        { headers: HEADERS }
      ),
      fetch(
        `https://news.futunn.com/news-site-api/main/get-flash-list?pageSize=${maxFlashes}`,
        { headers: HEADERS }
      ),
    ]);

    const headlines: FutuNewsItem[] = [];
    const flashes: FutuNewsItem[] = [];
    const seenTitles = new Set<string>();

    if (marketRes.ok) {
      const json = (await marketRes.json()) as {
        data?: {
          list?: Array<{
            id?: string | number;
            title?: string;
            abstract?: string;
            source?: string;
            time?: string | number;
            publishTime?: string | number;
            url?: string;
          }>;
        };
      };
      for (const item of json?.data?.list ?? []) {
        const title = item.title?.trim();
        if (!title || seenTitles.has(title)) continue;
        seenTitles.add(title);
        headlines.push({
          id: String(item.id ?? title),
          kind: "headline",
          title,
          content: item.abstract?.trim() || undefined,
          source: item.source?.trim() || "富途资讯",
          publishedAt: formatUnixSec(item.publishTime ?? item.time),
          url: item.url?.trim() || undefined,
        });
        if (headlines.length >= maxHeadlines) break;
      }
    }

    if (flashRes.ok) {
      const json = (await flashRes.json()) as {
        data?: {
          data?: {
            news?: Array<{
              id?: string | number;
              title?: string;
              content?: string;
              time?: string | number;
              detailUrl?: string;
            }>;
          };
        };
      };
      for (const item of json?.data?.data?.news ?? []) {
        const title = item.title?.trim();
        const content = item.content?.trim();
        if (!title && !content) continue;
        const key = title || content!.slice(0, 40);
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);
        flashes.push({
          id: String(item.id ?? key),
          kind: "flash",
          title: title || content!.slice(0, 60),
          content: content?.slice(0, 260),
          source: "富途7×24快讯",
          publishedAt: formatUnixSec(item.time),
          url: item.detailUrl?.trim() || undefined,
        });
        if (flashes.length >= maxFlashes) break;
      }
    }

    console.log(
      `[futu-news] Loaded ${headlines.length} headline(s) and ${flashes.length} flash item(s).`
    );

    return { fetchedAt, headlines, flashes };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[futu-news] Failed to fetch Futu news: ${message}`);
    return { fetchedAt, headlines: [], flashes: [], error: message };
  }
}

export function formatFutuNewsForPrompt(bundle: FutuNewsBundle): string {
  const lines: string[] = [];

  if (bundle.headlines.length > 0) {
    lines.push("【富途美股/市场要闻】");
    for (const h of bundle.headlines.slice(0, 15)) {
      lines.push(
        `- ${h.title}${h.source ? `（${h.source}）` : ""}${h.content ? `：${h.content}` : ""}`
      );
    }
  }

  if (bundle.flashes.length > 0) {
    lines.push("\n【富途 7×24 实时快讯】");
    for (const f of bundle.flashes.slice(0, 15)) {
      lines.push(
        `- ${f.title}${f.content && f.content !== f.title ? `：${f.content}` : ""}`
      );
    }
  }

  return lines.length > 0 ? lines.join("\n") : "（暂无富途热点新闻数据）";
}

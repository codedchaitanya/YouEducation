/**
 * YouTube search through the official YouTube Data API v3.
 *
 * Used when YOUTUBE_API_KEY is set. YouTube often blocks the unofficial
 * search (youtubei.js) when it runs on cloud servers such as Vercel, so
 * the official API is the reliable option in production.
 *
 * Quota: the free daily quota is 10,000 units. Each topic costs about
 * 101 units (search = 100, video details = 1), so roughly 99 topics a day.
 */

export interface YoutubeVideo {
  title: string;
  url: string;
  length: string;
  views: string;
  likes: string;
}

const API = "https://www.googleapis.com/youtube/v3";

export function hasYouTubeApiKey(): boolean {
  return Boolean(process.env.YOUTUBE_API_KEY);
}

export async function searchYouTubeWithApi(query: string, maxResults: number): Promise<YoutubeVideo[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("YOUTUBE_API_KEY is not set");

  const searchParams = new URLSearchParams({
    part: "snippet",
    q: query,
    type: "video",
    maxResults: String(maxResults),
    relevanceLanguage: "en",
    safeSearch: "strict",
    key,
  });
  const searchRes = await fetch(`${API}/search?${searchParams}`);
  if (!searchRes.ok) {
    throw new Error(`YouTube search failed (${searchRes.status}): ${await searchRes.text()}`);
  }
  const searchData = await searchRes.json();
  const ids: string[] = (searchData.items ?? [])
    .map((item: { id?: { videoId?: string } }) => item.id?.videoId)
    .filter(Boolean);
  if (ids.length === 0) return [];

  const detailParams = new URLSearchParams({
    part: "snippet,contentDetails,statistics",
    id: ids.join(","),
    key,
  });
  const detailRes = await fetch(`${API}/videos?${detailParams}`);
  if (!detailRes.ok) {
    throw new Error(`YouTube video details failed (${detailRes.status}): ${await detailRes.text()}`);
  }
  const detailData = await detailRes.json();

  type Item = {
    id: string;
    snippet?: { title?: string };
    contentDetails?: { duration?: string };
    statistics?: { viewCount?: string; likeCount?: string };
  };
  const byId = new Map<string, Item>((detailData.items ?? []).map((v: Item) => [v.id, v]));

  return ids
    .map((id) => byId.get(id))
    .filter((v): v is Item => Boolean(v))
    .map((v) => ({
      title: decodeEntities(v.snippet?.title ?? "Untitled video"),
      url: `https://www.youtube.com/watch?v=${v.id}`,
      length: formatDuration(v.contentDetails?.duration),
      views: v.statistics?.viewCount ? `${formatCount(v.statistics.viewCount)} views` : "N/A",
      likes: v.statistics?.likeCount ? formatCount(v.statistics.likeCount) : "N/A",
    }));
}

/** ISO 8601 duration (PT1H2M3S) to "1:02:03". */
function formatDuration(iso?: string): string {
  const m = iso?.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return "Unknown";
  const [h, min, s] = [m[1], m[2], m[3]].map((x) => Number(x ?? 0));
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(min)}:${pad(s)}` : `${min}:${pad(s)}`;
}

function formatCount(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

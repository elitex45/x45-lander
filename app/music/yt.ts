/** YouTube IFrame API loader, plus small helpers for search results and lyrics. */

import type { Song } from "./store";

export interface YTPlayer {
  loadVideoById(id: string, startSeconds?: number): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  setVolume(v: number): void;
  getCurrentTime(): number;
  getDuration(): number;
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      width: string;
      height: string;
      playerVars: Record<string, number | string>;
      events: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YTPlayer;
}
/** The page's YouTube globals. Kept local so it does not clash with other players' typings. */
const w = () => window as unknown as { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void };

let ytReady: Promise<YTNamespace> | null = null;
export function loadYT(): Promise<YTNamespace> {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve) => {
    if (w().YT?.Player) return resolve(w().YT!);
    w().onYouTubeIframeAPIReady = () => resolve(w().YT!);
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });
  return ytReady;
}

/** A YouTube search result as a song: "Artist - Title (Official Video)" -> parts. */
export function songFromVideo(r: { id: string; title: string; seconds: number | null; channel?: string }): Song {
  const channel = (r.channel ?? "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
  let title = r.title
    .replace(/\s*[([](official|lyrics?|audio|video|music video|visuali[sz]er|hd|4k|mv)[^)\]]*[)\]]/gi, "")
    .trim();
  let artist = channel;
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    artist = dash[1].trim();
    title = dash[2].trim();
  }
  return {
    id: `yt:${r.id}`,
    yt: r.id,
    title: title || r.title,
    artist,
    durationMs: (r.seconds ?? 0) * 1000,
    cover: `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`,
  };
}

export interface LyricLine {
  t: number;
  text: string;
}

/** Synced lyrics in LRC form ("[01:02.34] words") -> timed lines. */
export function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const line of lrc.split("\n")) {
    const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/);
    if (m) out.push({ t: Number(m[1]) * 60 + Number(m[2]), text: m[3] });
  }
  return out;
}

/** Spotify titles carry extras ("- Remastered 2009", "(feat. X)") that lyric sites do not. */
const plainTitle = (t: string) =>
  t.replace(/\s+-\s+.*$/, "").replace(/\s*[([](feat|with|ft)\.?[^)\]]*[)\]]/gi, "").trim();

export type Lyrics = { synced: LyricLine[] } | { plain: string } | null;

/** Lyrics from lrclib.net (free, no key, allows browser calls). */
export async function fetchLyrics(song: Song): Promise<Lyrics> {
  const artist = song.artist.split(",")[0].trim();
  const title = plainTitle(song.title);
  const pick = (d: { syncedLyrics?: string | null; plainLyrics?: string | null } | null): Lyrics => {
    if (d?.syncedLyrics) return { synced: parseLrc(d.syncedLyrics) };
    if (d?.plainLyrics) return { plain: d.plainLyrics };
    return null;
  };
  try {
    const qs = new URLSearchParams({ artist_name: artist, track_name: title });
    if (song.durationMs) qs.set("duration", String(Math.round(song.durationMs / 1000)));
    const r = await fetch(`https://lrclib.net/api/get?${qs}`);
    if (r.ok) {
      const got = pick(await r.json());
      if (got) return got;
    }
    const s = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q: `${artist} ${title}` })}`);
    if (!s.ok) return null;
    const list = (await s.json()) as { syncedLyrics?: string | null; plainLyrics?: string | null }[];
    return pick(list.find((x) => x.syncedLyrics) ?? list[0] ?? null);
  } catch {
    return null;
  }
}

export const fmt = (sec: number) => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
};

export function totalTime(songs: Song[]) {
  const min = Math.round(songs.reduce((a, s) => a + s.durationMs, 0) / 60000);
  if (min < 60) return `${min} min`;
  return `about ${Math.floor(min / 60)} hr ${min % 60} min`;
}

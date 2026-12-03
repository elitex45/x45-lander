/**
 * Playlist player helpers. No keys: Spotify's public embed page gives the
 * song list (max 100), YouTube's normal results page gives a video id.
 */

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export interface Song {
  /** Spotify track id, used to fetch the cover. */
  id: string;
  title: string;
  artist: string;
  durationMs: number;
}

export type Kind = "playlist" | "album";

export interface Playlist {
  kind?: Kind;
  id: string;
  name: string;
  owner: string;
  cover: string | null;
  songs: Song[];
}

/** Playlist or album from a share link, an open.spotify.com URL, a spotify: URI or a bare id (= playlist). */
export function collectionRef(input: string): { kind: Kind; id: string } | null {
  const s = input.trim();
  const m = s.match(/(playlist|album)[/:]([A-Za-z0-9]{22})/);
  if (m) return { kind: m[1] as Kind, id: m[2] };
  const bare = s.match(/^([A-Za-z0-9]{22})$/);
  return bare ? { kind: "playlist", id: bare[1] } : null;
}

/** A playlist or an album from Spotify's public embed page (max 100 songs). */
export async function fetchCollection(kind: Kind, id: string): Promise<Playlist> {
  const res = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, {
    headers: { "user-agent": UA, "accept-language": "en" },
    next: { revalidate: 600 },
  });
  const what = kind === "album" ? "Album" : "Playlist";
  if (res.status === 404) throw new PlaylistError(`${what} not found. Is it public?`, 404);
  if (!res.ok) throw new PlaylistError("Spotify did not answer. Try again.", 502);

  const html = await res.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new PlaylistError("Could not read this playlist.", 502);

  type Raw = {
    name?: string;
    subtitle?: string;
    coverArt?: { sources?: { url: string; width?: number }[] };
    // Albums keep their cover here instead of coverArt.
    visualIdentity?: { image?: { url: string; maxWidth?: number }[] };
    trackList?: { uri?: string; title?: string; subtitle?: string; duration?: number }[];
  };
  let entity: Raw | undefined;
  try {
    entity = JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
  } catch {
    /* falls through */
  }
  if (!entity?.trackList) throw new PlaylistError(`${what} not found. Is it public?`, 404);

  const sources = [
    ...(entity.coverArt?.sources ?? []),
    ...(entity.visualIdentity?.image ?? []).map((x) => ({ url: x.url, width: x.maxWidth })),
  ];
  const cover =
    [...sources].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? null;

  return {
    kind,
    id,
    name: entity.name ?? what,
    owner: entity.subtitle ?? "",
    cover,
    songs: entity.trackList
      .filter((t) => t.title)
      .map((t) => ({
        id: (t.uri ?? "").split(":").pop() ?? "",
        title: t.title!,
        // Spotify joins several artists with a non-breaking space + comma.
        artist: (t.subtitle ?? "").replace(/\u00a0/g, " "),
        durationMs: t.duration ?? 0,
      })),
  };
}

/** Words that mark a different cut of a song than the one on Spotify. */
const VERSION_WORDS =
  /\b(slowed|reverb|sped[\s-]*up|speed[\s-]*up|nightcore|extended|8d|bass[\s-]*boost(?:ed)?|remix|cover|karaoke|instrumental|live|edit|loop|hour)\b/gi;

export interface Candidate {
  id: string;
  title: string;
  seconds: number | null;
  /** Channel name, when the page has it. */
  channel?: string;
}

const toSeconds = (t: string) => t.split(":").reduce((acc, x) => acc * 60 + Number(x), 0);

/**
 * Video results in page order. YouTube serves two layouts for the same search
 * (it is testing a new one): classic "videoRenderer" items and newer
 * "lockupViewModel" items. Both are read from the page's ytInitialData.
 */
function parseResults(html: string): Candidate[] {
  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!m) return [];
  let data: unknown;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return [];
  }

  type Node = Record<string, unknown>;
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate) => {
    if (/^[A-Za-z0-9_-]{11}$/.test(c.id) && !seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  };
  const walk = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    const n = o as Node;
    const vr = n.videoRenderer as Node | undefined;
    if (vr) {
      const runs = (vr.title as { runs?: { text: string }[] })?.runs ?? [];
      const len = (vr.lengthText as { simpleText?: string })?.simpleText;
      const owner = (vr.ownerText as { runs?: { text: string }[] })?.runs?.[0]?.text;
      add({ id: String(vr.videoId), title: runs.map((r) => r.text).join(""), seconds: len ? toSeconds(len) : null, channel: owner });
      return;
    }
    const lv = n.lockupViewModel as Node | undefined;
    if (lv) {
      if (lv.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
        const meta = (lv.metadata as Node)?.lockupMetadataViewModel as { title?: { content?: string } } | undefined;
        const len = JSON.stringify(lv.contentImage ?? {}).match(/"text":"(\d+(?::\d\d)+)"/);
        const owner = JSON.stringify(lv.metadata ?? {}).match(/"a11yLabel":"Go to channel ([^"]+)"/);
        add({ id: String(lv.contentId), title: meta?.title?.content ?? "", seconds: len ? toSeconds(len[1]) : null, channel: owner?.[1] });
      }
      return;
    }
    Object.values(n).forEach(walk);
  };
  walk(data);
  return out;
}

/** Plain YouTube video search, in YouTube's order. */
export async function searchVideos(query: string): Promise<Candidate[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D`;
  let found: Candidate[] = [];
  // YouTube now and then answers with a page that has no results. Try twice,
  // and never keep that empty page in a cache.
  for (let tries = 0; tries < 2 && !found.length; tries++) {
    const res = await fetch(url, {
      headers: { "user-agent": UA, "accept-language": "en" },
      cache: "no-store",
    });
    if (res.ok) found = parseResults(await res.text());
  }
  return found;
}

/**
 * Best videos for a song (up to 5), best first. YouTube's top hit is often a
 * slowed or extended cut, so results are ranked by how close their length is
 * to the Spotify length and lose points for version words the Spotify title
 * does not have. Several are returned because some refuse to play outside
 * YouTube.
 */
export async function findVideos(
  query: string,
  want: { seconds?: number; title?: string } = {},
): Promise<Candidate[]> {
  const found = await searchVideos(query);

  const allowed = new Set(
    [...(want.title ?? "").matchAll(VERSION_WORDS)].map((m) => m[1].toLowerCase().replace(/[\s-]+/g, "")),
  );
  const score = (c: Candidate, rank: number) => {
    let points = rank * 1.5;
    const extra = [...c.title.matchAll(VERSION_WORDS)]
      .map((m) => m[1].toLowerCase().replace(/[\s-]+/g, ""))
      .filter((w) => !allowed.has(w));
    if (extra.length) points += 60;
    if (want.seconds) {
      if (c.seconds === null) points += 30;
      else {
        const diff = Math.abs(c.seconds - want.seconds);
        if (diff > 3) points += diff;
      }
    }
    return points;
  };

  return found
    .slice(0, 15)
    .map((c, rank) => ({ c, points: score(c, rank) }))
    .sort((a, b) => a.points - b.points)
    .slice(0, 5)
    .map((x) => x.c);
}

export class PlaylistError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

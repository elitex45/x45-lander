/**
 * x45 Music keeps everything in this browser (localStorage). Export writes the
 * same data to one JSON file; import merges such a file back in.
 */

export interface Song {
  /** Spotify track id, or "yt:<videoId>" for songs found through search. */
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  cover?: string | null;
  /** Set for search results: play this exact YouTube video. */
  yt?: string;
}

export type Kind = "playlist" | "album" | "mine";

export interface Collection {
  /** "sp:playlist:<id>", "sp:album:<id>" or "me:<random>". */
  id: string;
  kind: Kind;
  name: string;
  owner: string;
  cover: string | null;
  songs: Song[];
  addedAt: number;
  playedAt?: number;
  fetchedAt?: number;
  /** The user gave it their own name; refreshes from Spotify keep it. */
  renamed?: boolean;
}

export type Repeat = "off" | "all" | "one";

export interface Saved {
  v: 1;
  collections: Collection[];
  /** Newest first. */
  liked: Song[];
  /** Recently played songs, newest first. */
  history: Song[];
  /** Song key -> the YouTube video the listener picked with "Next match". */
  picks: Record<string, string>;
  /** Spotify track id -> cover URL. */
  art: Record<string, string>;
  volume: number;
  shuffle: boolean;
  repeat: Repeat;
}

/** What was playing, so a reload picks up where you left off. Not exported. */
export interface Resume {
  ctx: { id: string; name: string; songs: Song[] } | null;
  pos: number | null;
  song: Song;
  time: number;
  queue: Song[];
}

const KEY = "x45-music";
const RESUME_KEY = "x45-music-resume";
const HISTORY_MAX = 50;
const ART_MAX = 4000;

export const EMPTY: Saved = {
  v: 1,
  collections: [],
  liked: [],
  history: [],
  picks: {},
  art: {},
  volume: 80,
  shuffle: false,
  repeat: "off",
};

export const songKey = (x: Pick<Song, "artist" | "title">) => `${x.artist} ${x.title}`.toLowerCase();
export const sameSong = (a: Song | null | undefined, b: Song | null | undefined) =>
  !!a && !!b && (a.id === b.id || songKey(a) === songKey(b));

/* ── Cleaning: anything read from disk or a file is checked field by field ── */

const str = (x: unknown, max = 500) => (typeof x === "string" ? x.slice(0, max) : "");
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const httpsUrl = (x: unknown) => (typeof x === "string" && /^https:\/\//.test(x) ? x.slice(0, 600) : null);

function cleanSong(x: unknown): Song | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const title = str(o.title, 300);
  if (!title) return null;
  const song: Song = { id: str(o.id, 80), title, artist: str(o.artist, 300), durationMs: num(o.durationMs) };
  const cover = httpsUrl(o.cover);
  if (cover) song.cover = cover;
  if (typeof o.yt === "string" && /^[A-Za-z0-9_-]{11}$/.test(o.yt)) song.yt = o.yt;
  return song;
}
const cleanSongs = (x: unknown, max = 2000) =>
  (Array.isArray(x) ? x : []).slice(0, max).map(cleanSong).filter((s): s is Song => !!s);

function cleanCollection(x: unknown): Collection | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const id = str(o.id, 80);
  const kind = o.kind === "playlist" || o.kind === "album" || o.kind === "mine" ? o.kind : null;
  if (!id || !kind) return null;
  return {
    id,
    kind,
    name: str(o.name, 200) || "Playlist",
    owner: str(o.owner, 200),
    cover: httpsUrl(o.cover),
    songs: cleanSongs(o.songs),
    addedAt: num(o.addedAt) || Date.now(),
    playedAt: num(o.playedAt) || undefined,
    fetchedAt: num(o.fetchedAt) || undefined,
    renamed: o.renamed === true || undefined,
  };
}

function cleanMap(x: unknown, valueOk: (v: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (!x || typeof x !== "object") return out;
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    if (typeof v === "string" && valueOk(v)) out[k.slice(0, 300)] = v;
  }
  return out;
}

export function clean(x: unknown): Saved | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (o.v !== 1) return null;
  const vol = num(o.volume);
  return {
    v: 1,
    collections: (Array.isArray(o.collections) ? o.collections : [])
      .map(cleanCollection)
      .filter((c): c is Collection => !!c),
    liked: cleanSongs(o.liked),
    history: cleanSongs(o.history, HISTORY_MAX),
    picks: cleanMap(o.picks, (v) => /^[A-Za-z0-9_-]{11}$/.test(v)),
    art: cleanMap(o.art, (v) => /^https:\/\//.test(v)),
    volume: vol >= 0 && vol <= 100 ? vol : 80,
    shuffle: o.shuffle === true,
    repeat: o.repeat === "all" || o.repeat === "one" ? o.repeat : "off",
  };
}

/* ── Disk ── */

export function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    return (raw && clean(JSON.parse(raw))) || EMPTY;
  } catch {
    return EMPTY;
  }
}

export function save(data: Saved): boolean {
  try {
    const keys = Object.keys(data.art);
    const art =
      keys.length > ART_MAX ? Object.fromEntries(keys.slice(-ART_MAX).map((k) => [k, data.art[k]])) : data.art;
    localStorage.setItem(KEY, JSON.stringify({ ...data, art }));
    return true;
  } catch {
    return false; // full or blocked (private mode)
  }
}

export function loadResume(): Resume | null {
  try {
    const raw = localStorage.getItem(RESUME_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const song = cleanSong(o.song);
    if (!song) return null;
    const c = o.ctx as Record<string, unknown> | null;
    const ctx = c && typeof c === "object" ? { id: str(c.id, 80), name: str(c.name, 200), songs: cleanSongs(c.songs) } : null;
    const pos = typeof o.pos === "number" && ctx && o.pos < ctx.songs.length ? o.pos : null;
    return { ctx, pos, song, time: num(o.time), queue: cleanSongs(o.queue, 500) };
  } catch {
    return null;
  }
}

export function saveResume(r: Resume | null) {
  try {
    if (r) localStorage.setItem(RESUME_KEY, JSON.stringify(r));
    else localStorage.removeItem(RESUME_KEY);
  } catch {
    /* ignore */
  }
}

/* ── Changes ── */

export const pushHistory = (list: Song[], song: Song) =>
  [song, ...list.filter((x) => !sameSong(x, song))].slice(0, HISTORY_MAX);

/** Import: the file wins for collections it has; liked songs are joined. */
export function merge(base: Saved, add: Saved): Saved {
  const byId = new Map(base.collections.map((c) => [c.id, c]));
  for (const c of add.collections) byId.set(c.id, c);
  const liked = [...base.liked];
  for (const s of add.liked) if (!liked.some((x) => sameSong(x, s))) liked.push(s);
  let history = base.history;
  for (const s of [...add.history].reverse()) history = pushHistory(history, s);
  return {
    ...base,
    collections: [...byId.values()],
    liked,
    history,
    picks: { ...base.picks, ...add.picks },
    art: { ...base.art, ...add.art },
  };
}

/* ── Moving to music.x45.in ──
 * Browser storage belongs to one address, so a library saved on x45.in/music
 * cannot be read on music.x45.in. The old page packs it into the link's #hash
 * (which never reaches a server) and the new page unpacks it once. */

const b64url = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const pipe = async (bytes: Uint8Array, t: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(t)).arrayBuffer());

/** The saved library and resume point, gzipped for a link. Null when there is nothing to move. */
export async function packMove(): Promise<string | null> {
  try {
    const lib = localStorage.getItem(KEY);
    if (!lib) return null;
    const json = JSON.stringify({ lib: JSON.parse(lib), resume: JSON.parse(localStorage.getItem(RESUME_KEY) ?? "null") });
    return b64url(await pipe(new TextEncoder().encode(json), new CompressionStream("gzip")));
  } catch {
    return null;
  }
}

/** Add a moved library to this browser's one (like Import), and take its resume point if there is none here. */
export async function unpackMove(packed: string): Promise<boolean> {
  try {
    const o = JSON.parse(new TextDecoder().decode(await pipe(unb64url(packed), new DecompressionStream("gzip"))));
    const lib = clean(o.lib);
    if (!lib) return false;
    const here = localStorage.getItem(KEY);
    if (!save(here ? merge(load(), lib) : lib)) return false;
    if (o.resume && !localStorage.getItem(RESUME_KEY)) localStorage.setItem(RESUME_KEY, JSON.stringify(o.resume));
    return true;
  } catch {
    return false;
  }
}

/** On the old address (x45.in/music, or localhost in dev), where the app now lives. */
export function moveTarget(): string | null {
  const { hostname, port, protocol, search } = window.location;
  const to =
    hostname === "x45.in" || hostname === "www.x45.in" ? "music.x45.in" : hostname === "localhost" ? "music.localhost" : null;
  return to ? `${protocol}//${to}${port ? `:${port}` : ""}/${search}` : null;
}

export function exportFile(data: Saved) {
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `x45-music-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const newId = () => `me:${Math.random().toString(36).slice(2, 10)}`;

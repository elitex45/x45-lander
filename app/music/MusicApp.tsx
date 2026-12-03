"use client";

/**
 * x45 Music. Spotify-style app: playlists and albums come from Spotify links,
 * the sound comes from YouTube (hidden player), and everything you save lives
 * in this browser. Export/Import moves it to another device.
 */

import {
  ArrowRightIcon,
  ArrowsCounterClockwiseIcon,
  ArrowsOutIcon,
  BooksIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  ClockIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  HeartIcon,
  HouseIcon,
  ListPlusIcon,
  MagnifyingGlassIcon,
  MicrophoneStageIcon,
  MoonIcon,
  MusicNotesIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
  RepeatIcon,
  RepeatOnceIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SpeakerHighIcon,
  SpeakerXIcon,
  UploadSimpleIcon,
  XIcon,
} from "@phosphor-icons/react/dist/ssr";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { SAMPLES } from "./samples";
import {
  clean,
  EMPTY,
  exportFile,
  load,
  loadResume,
  merge,
  moveTarget,
  newId,
  packMove,
  pushHistory,
  sameSong,
  save,
  saveResume,
  songKey,
  unpackMove,
  type Collection,
  type Saved,
  type Song,
} from "./store";
import { fetchLyrics, findArt, fmt, isYtThumb, loadYT, songFromVideo, totalTime, type Lyrics, type YTPlayer } from "./yt";
import s from "./music.module.css";

type View = { name: "home" } | { name: "col"; id: string } | { name: "search" } | { name: "library" };
type Ctx = { id: string; name: string; songs: Song[] };
type Status = "idle" | "searching" | "playing" | "paused" | "buffering";
type MenuItem = { label: string; onClick: () => void; danger?: boolean } | { heading: string };
type Pending = { key: string; state: "loading" | "ok" | "error"; col?: Collection; error?: string };
type Sleep = { at: number } | { end: true } | null;

const LIKED = "liked";
const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;
const LINK_RE = /(playlist|album)[/:]([A-Za-z0-9]{22})|^([A-Za-z0-9]{22})$/;

/** The x45 Music mark: an "x" drawn as two crossing sound waves. */
/** The x45 logo: two crossing bars (orange to purple) and, with `full`, the "45". `size` is the height. */
function Mark({ size = 32, full = false }: { size?: number; full?: boolean }) {
  // Each copy needs its own gradient ids: a hidden copy's gradient would blank the visible one.
  const g = `x45m-${useId().replace(/:/g, "")}`;
  const w = full ? 640 : 236;
  return (
    <svg className={s.mark} height={size} width={(size * w) / 172} viewBox={`0 0 ${w} 172`} aria-hidden="true">
      <defs>
        <linearGradient id={`${g}a`} gradientUnits="userSpaceOnUse" x1="22" y1="24" x2="212" y2="150">
          <stop offset="0" stopColor="#ff5a1f" />
          <stop offset="1" stopColor="#9b4df0" />
        </linearGradient>
        <linearGradient id={`${g}b`} gradientUnits="userSpaceOnUse" x1="212" y1="24" x2="22" y2="150">
          <stop offset="0" stopColor="#9b4df0" />
          <stop offset="1" stopColor="#ff8a1e" />
        </linearGradient>
      </defs>
      <g style={{ isolation: "isolate" }} strokeLinecap="round" strokeWidth="44">
        <line x1="26" y1="24" x2="210" y2="150" stroke={`url(#${g}a)`} />
        <line x1="210" y1="24" x2="26" y2="150" stroke={`url(#${g}b)`} style={{ mixBlendMode: "multiply" }} opacity="0.92" />
      </g>
      {full && (
        <g fill="none" stroke="currentColor" strokeWidth="28" strokeLinejoin="round">
          <path d="M384 158 L384 20 L262 110 L424 110" />
          <path d="M622 16 L460 16 L452 92 L584 92 Q622 92 622 125 Q622 158 584 158 L446 158" />
        </g>
      )}
    </svg>
  );
}

/** A dark, readable colour from a cover image, for backgrounds (Spotify-style). */
const toneCache = new Map<string, Promise<string | null>>();
function coverTone(url: string): Promise<string | null> {
  let p = toneCache.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 12;
          const x = c.getContext("2d")!;
          x.drawImage(img, 0, 0, 12, 12);
          const d = x.getImageData(0, 0, 12, 12).data;
          let r = 0, gg = 0, b = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) {
            // Skip near-white and near-black pixels so the colour is the cover's, not its border.
            const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
            if (mx < 25 || mn > 230) continue;
            const w = 1 + (mx - mn) / 64; // favour colourful pixels
            r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; n += w;
          }
          if (!n) return resolve(null);
          r /= n; gg /= n; b /= n;
          const f = 150 / Math.max(r, gg, b, 1);
          resolve(`rgb(${Math.round(r * f)} ${Math.round(gg * f)} ${Math.round(b * f)})`);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    toneCache.set(url, p);
  }
  return p;
}
function useTone(url?: string | null) {
  const [got, setGot] = useState<{ url: string; tone: string | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    coverTone(url).then((tone) => live && setGot({ url, tone }));
    return () => {
      live = false;
    };
  }, [url]);
  return got && got.url === url ? got.tone : null;
}

/* ── Small pieces ── */

function Cover({ src, size, round }: { src?: string | null; size?: number; round?: boolean }) {
  return (
    <span className={s.cover} style={{ width: size, height: size, borderRadius: round ? "50%" : undefined }}>
      {src && isYtThumb(src) ? (
        <>
          {/* A wide YouTube frame: show all of it, over a blurred copy, instead of a zoomed-in crop. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" loading="lazy" className={s.coverBlur} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" loading="lazy" className={s.coverWide} />
        </>
      ) : src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" />
      ) : (
        <MusicNotesIcon className={s.coverIcon} size={size ? size * 0.4 : 40} />
      )}
    </span>
  );
}

function LikedCover({ size }: { size?: number }) {
  return (
    <span className={`${s.cover} ${s.liked}`} style={{ width: size, height: size }}>
      <HeartIcon size={size ? size * 0.42 : 64} weight="fill" />
    </span>
  );
}

/** Drag or tap to set a value (progress and volume). */
function Slider({ value, max, onChange, wide, label }: { value: number; max: number; onChange: (v: number) => void; wide?: boolean; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const at = (x: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left) / r.width)) * max;
  };
  const shown = drag ?? value;
  return (
    <div
      ref={ref}
      className={wide ? s.seek : s.volSeek}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(shown)}
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e.clientX));
      }}
      onPointerMove={(e) => drag !== null && setDrag(at(e.clientX))}
      onPointerUp={(e) => {
        if (drag === null) return;
        onChange(at(e.clientX));
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        const step = max / 20;
        if (e.key === "ArrowRight") { e.stopPropagation(); onChange(Math.min(max, value + step)); }
        if (e.key === "ArrowLeft") { e.stopPropagation(); onChange(Math.max(0, value - step)); }
      }}
    >
      <div className={s.track}>
        <div style={{ width: `${max ? (shown / max) * 100 : 0}%` }} />
      </div>
    </div>
  );
}

function toCollection(d: { kind: "playlist" | "album"; id: string; name: string; owner: string; cover: string | null; songs: Song[] }): Collection {
  return {
    id: `sp:${d.kind}:${d.id}`,
    kind: d.kind,
    name: d.name,
    owner: d.owner,
    cover: d.cover,
    // Album songs share the album cover; playlist songs get theirs one by one.
    songs: d.songs.map((x) => (d.kind === "album" && d.cover ? { ...x, cover: d.cover } : x)),
    addedAt: Date.now(),
    fetchedAt: Date.now(),
  };
}

async function fetchCollection(link: string): Promise<Collection> {
  const r = await fetch(`/api/music/collection?url=${encodeURIComponent(link)}`);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? "Could not load that link.");
  return toCollection(d);
}

const shareLink = (c: Collection) => {
  const [, kind, id] = c.id.split(":");
  return `${window.location.origin}${window.location.pathname.startsWith("/music") ? "/music" : "/"}?${kind === "album" ? "a" : "p"}=${id}`;
};

/* ── The app ── */

export function MusicApp() {
  const [data, setData] = useState<Saved>(EMPTY);
  const [ready, setReady] = useState(false);
  const [temp, setTemp] = useState<Record<string, Collection>>({});
  const [view, setView] = useState<View>({ name: "home" });
  const [backs, setBacks] = useState<View[]>([]);
  const [fwds, setFwds] = useState<View[]>([]);

  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [pos, setPos] = useState<number | null>(null);
  const [cur, setCur] = useState<Song | null>(null);
  const [queue, setQueue] = useState<Song[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [missing, setMissing] = useState<Set<string>>(new Set());

  const [full, setFull] = useState(false);
  const [fullMode, setFullMode] = useState<"player" | "queue">("player");
  const [right, setRight] = useState<"now" | "queue" | "lyrics">("now");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [toast, setToast] = useState<{ msg: string; n: number } | null>(null);
  const [sleep, setSleep] = useState<Sleep>(null);
  const [greet, setGreet] = useState("Good evening");

  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ q: string; songs: Song[]; state: "loading" | "ok" | "none" | "error" } | null>(null);
  const [find, setFind] = useState("");
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [lyrics, setLyrics] = useState<{ key: string; data: Lyrics | "loading" } | null>(null);

  const mainRef = useRef<HTMLElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lyricBox = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const playerReady = useRef<Promise<void> | null>(null);
  const idsCache = useRef(new Map<string, Promise<string[]>>());
  const searchCache = useRef(new Map<string, Song[]>());
  const lyricCache = useRef(new Map<string, Lyrics>());
  const attempt = useRef<{ key: string; ids: string[]; i: number } | null>(null);
  const token = useRef(0);
  const startedFor = useRef(0);
  const history = useRef<{ song: Song; pos: number | null }[]>([]);
  const shuffled = useRef(new Set<number>());
  const stuckTimer = useRef<number | null>(null);
  const resumeAt = useRef(0);
  const sleepRef = useRef<Sleep>(null);
  sleepRef.current = sleep;

  // Refs mirror state so YouTube callbacks never read stale values.
  const st = useRef({ data, ctx, pos, cur, queue, status, missing });
  st.current = { data, ctx, pos, cur, queue, status, missing };

  const say = (msg: string) => setToast({ msg, n: Date.now() });
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  /* ── Navigation ── */
  const go = (v: View) => {
    setBacks((b) => [...b, view]);
    setFwds([]);
    setView(v);
    setFind("");
    setMenu(null);
    mainRef.current?.scrollTo(0, 0);
    if (typeof window !== "undefined") window.scrollTo(0, 0);
  };
  const back = () => {
    const v = backs[backs.length - 1];
    if (!v) return;
    setBacks(backs.slice(0, -1));
    setFwds((f) => [view, ...f]);
    setView(v);
  };
  const forward = () => {
    const [v, ...rest] = fwds;
    if (!v) return;
    setFwds(rest);
    setBacks((b) => [...b, view]);
    setView(v);
  };

  /* ── YouTube player, created once ── */
  const ensurePlayer = () => {
    if (playerReady.current) return playerReady.current;
    playerReady.current = loadYT().then(
      (YT) =>
        new Promise<void>((resolve) => {
          const el = document.createElement("div");
          hostRef.current!.appendChild(el);
          player.current = new YT.Player(el, {
            width: "200",
            height: "200",
            playerVars: { playsinline: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, iv_load_policy: 3 },
            events: {
              onReady: () => {
                player.current?.setVolume(st.current.data.volume);
                resolve();
              },
              onStateChange: (e) => onStateRef.current(e.data),
              onError: () => onErrorRef.current(),
            },
          });
        }),
    );
    return playerReady.current;
  };

  const idsFor = (song: Song): Promise<string[]> => {
    if (song.yt) return Promise.resolve([song.yt]);
    const key = songKey(song);
    let p = idsCache.current.get(key);
    if (!p) {
      const qs = new URLSearchParams({ q: `${song.artist} ${song.title}`, d: String(Math.round(song.durationMs / 1000)), t: song.title });
      p = fetch(`/api/music/find?${qs}`)
        .then((r) => (r.ok ? r.json() : { ids: [] }))
        .then((d: { ids?: string[] }) => d.ids ?? [])
        .catch(() => []);
      idsCache.current.set(key, p);
      // Do not remember a failed lookup forever.
      p.then((ids) => { if (!ids.length) idsCache.current.delete(key); });
    }
    return p.then((ids) => {
      const pick = st.current.data.picks[key];
      return pick ? [pick, ...ids.filter((i) => i !== pick)] : ids;
    });
  };

  const clearStuck = () => {
    if (stuckTimer.current) window.clearTimeout(stuckTimer.current);
    stuckTimer.current = null;
  };

  const markMissing = (song: Song) => {
    const m = new Set(st.current.missing).add(songKey(song));
    st.current.missing = m;
    setMissing(m);
  };

  /** Play a song. pos = its place in the context; newCtx replaces the context. */
  const start = async (song: Song, p: number | null, newCtx?: Ctx | null, at = 0, remember = true) => {
    const S = st.current;
    if (newCtx !== undefined) {
      history.current = [];
      shuffled.current = new Set();
      S.ctx = newCtx;
      setCtx(newCtx);
    } else if (remember && S.cur) {
      history.current.push({ song: S.cur, pos: S.pos });
    }
    if (p !== null) shuffled.current.add(p);
    const my = ++token.current;
    S.pos = p;
    S.cur = song;
    S.status = "searching";
    setPos(p);
    setCur(song);
    setTime(at);
    setDuration(song.durationMs / 1000);
    setStatus("searching");
    resumeAt.current = 0;
    clearStuck();
    const [ids] = await Promise.all([idsFor(song), ensurePlayer()]);
    if (my !== token.current) return;
    if (!ids.length) {
      markMissing(song);
      return advance();
    }
    attempt.current = { key: songKey(song), ids, i: 0 };
    player.current!.loadVideoById(ids[0], at);
    // If the browser blocks autoplay, YouTube just sits there. Show Play instead of a spinner.
    stuckTimer.current = window.setTimeout(() => {
      if (my === token.current && st.current.status === "searching") setStatus("paused");
    }, 4000);
  };

  const nextPos = (from: number | null): number | null => {
    const { ctx: c, data: d, missing: miss } = st.current;
    if (!c || !c.songs.length) return null;
    const n = c.songs.length;
    const all = Array.from({ length: n }, (_, i) => i);
    const ok = (i: number) => !miss.has(songKey(c.songs[i]));
    if (d.shuffle) {
      let pool = all.filter((i) => ok(i) && !shuffled.current.has(i));
      if (!pool.length && d.repeat === "all") {
        shuffled.current = new Set();
        pool = all.filter((i) => ok(i) && i !== from);
      }
      return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
    }
    for (let i = (from ?? -1) + 1; i < n; i++) if (ok(i)) return i;
    if (d.repeat === "all") for (let i = 0; i < n; i++) if (ok(i)) return i;
    return null;
  };

  /** Next song: your queue first, then the playlist. */
  const advance = () => {
    const S = st.current;
    if (S.queue.length) {
      const [h, ...rest] = S.queue;
      S.queue = rest;
      setQueue(rest);
      return void start(h, S.pos);
    }
    const n = nextPos(S.pos);
    if (n !== null && S.ctx) return void start(S.ctx.songs[n], n);
    player.current?.pauseVideo();
    setStatus("paused");
  };

  const recordPlay = (song: Song) => {
    const c = st.current.ctx;
    setData((d) => ({
      ...d,
      history: pushHistory(d.history, song),
      collections: c ? d.collections.map((x) => (x.id === c.id ? { ...x, playedAt: Date.now() } : x)) : d.collections,
    }));
  };

  const onStateRef = useRef<(state: number) => void>(() => {});
  onStateRef.current = (state) => {
    // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
    if (state === 1) {
      clearStuck();
      setStatus("playing");
      const d = player.current?.getDuration();
      if (d) setDuration(d);
      const S = st.current;
      if (startedFor.current !== token.current && S.cur) {
        startedFor.current = token.current;
        recordPlay(S.cur);
        // Warm the next search so the switch is instant.
        const nxt = S.queue[0] ?? (S.ctx && !S.data.shuffle ? S.ctx.songs[nextPos(S.pos) ?? -1] : undefined);
        if (nxt) idsFor(nxt);
      }
    } else if (state === 2) setStatus("paused");
    else if (state === 3) setStatus((x) => (x === "searching" ? x : "buffering"));
    else if (state === 0) {
      if (sleepRef.current && "end" in sleepRef.current) {
        setSleep(null);
        setStatus("paused");
        say("Sleep timer: stopped after the song");
        return;
      }
      if (st.current.data.repeat === "one") {
        player.current?.seekTo(0, true);
        player.current?.playVideo();
        return;
      }
      advance();
    }
  };

  const onErrorRef = useRef<() => void>(() => {});
  onErrorRef.current = () => {
    const a = attempt.current;
    const c = st.current.cur;
    if (!a || !c || a.key !== songKey(c)) return;
    a.i += 1;
    if (a.i < a.ids.length) player.current?.loadVideoById(a.ids[a.i]);
    else {
      markMissing(c);
      advance();
    }
  };

  /* ── Controls ── */
  const toggle = () => {
    const S = st.current;
    if (!S.cur) return;
    if (!attempt.current || attempt.current.key !== songKey(S.cur)) {
      return void start(S.cur, S.pos, undefined, resumeAt.current, false);
    }
    if (S.status === "playing" || S.status === "buffering") player.current?.pauseVideo();
    else if (S.status === "searching") return;
    else player.current?.playVideo();
  };

  const prev = () => {
    const S = st.current;
    if (!S.cur) return;
    const t = player.current?.getCurrentTime?.() ?? 0;
    if (t > 3) return seek(0);
    const h = history.current.pop();
    if (h) return void start(h.song, h.pos, undefined, 0, false);
    if (S.ctx && S.pos !== null && S.pos > 0) return void start(S.ctx.songs[S.pos - 1], S.pos - 1, undefined, 0, false);
    seek(0);
  };

  const seek = (sec: number) => {
    setTime(sec);
    if (attempt.current && st.current.cur && attempt.current.key === songKey(st.current.cur)) player.current?.seekTo(sec, true);
    else resumeAt.current = sec;
  };

  const setVolume = (v: number) => {
    const vol = Math.round(v);
    setData((d) => ({ ...d, volume: vol }));
    player.current?.setVolume(vol);
  };
  const lastVol = useRef(80);
  const toggleMute = () => {
    if (data.volume > 0) {
      lastVol.current = data.volume;
      setVolume(0);
    } else setVolume(lastVol.current || 80);
  };

  const toggleShuffle = () => {
    shuffled.current = new Set(pos !== null ? [pos] : []);
    setData((d) => ({ ...d, shuffle: !d.shuffle }));
  };
  const cycleRepeat = () =>
    setData((d) => ({ ...d, repeat: d.repeat === "off" ? "all" : d.repeat === "all" ? "one" : "off" }));

  const nextMatch = () => {
    const a = attempt.current;
    const c = st.current.cur;
    if (!c) return;
    if (!a || a.key !== songKey(c)) return say("Press play first");
    if (a.ids.length < 2) return say("No other version found");
    a.i = (a.i + 1) % a.ids.length;
    const id = a.ids[a.i];
    setData((d) => ({ ...d, picks: { ...d.picks, [a.key]: id } }));
    setStatus("searching");
    player.current?.loadVideoById(id);
    say(`Trying version ${a.i + 1} of ${a.ids.length}`);
  };

  /* ── Library actions ── */
  const isLiked = (song: Song) => data.liked.some((x) => sameSong(x, song));
  const toggleLike = (song: Song) => {
    const was = isLiked(song);
    setData((d) => ({ ...d, liked: was ? d.liked.filter((x) => !sameSong(x, song)) : [song, ...d.liked] }));
    say(was ? "Removed from Liked Songs" : "Added to Liked Songs");
  };
  const addQueue = (song: Song) => {
    setQueue((x) => [...x, song]);
    say("Added to queue");
  };
  const playNext = (song: Song) => {
    setQueue((x) => [song, ...x]);
    say("Plays next");
  };

  const saved = (id: string) => data.collections.find((c) => c.id === id);
  const getCol = (id: string): Collection | undefined => {
    if (id === LIKED) return { id: LIKED, kind: "mine", name: "Liked Songs", owner: "You", cover: null, songs: data.liked, addedAt: 0 };
    return saved(id) ?? temp[id];
  };

  const saveCol = (col: Collection) => {
    setData((d) => (d.collections.some((c) => c.id === col.id) ? d : { ...d, collections: [{ ...col, addedAt: Date.now() }, ...d.collections] }));
    say("Saved to Your Library");
  };
  const removeCol = (col: Collection) => {
    if (col.kind === "mine" && !window.confirm(`Delete "${col.name}"? This cannot be undone.`)) return;
    setData((d) => ({ ...d, collections: d.collections.filter((c) => c.id !== col.id) }));
    if (col.kind !== "mine") setTemp((t) => ({ ...t, [col.id]: col }));
    else go({ name: "library" });
    say(col.kind === "mine" ? "Playlist deleted" : "Removed from Your Library");
  };
  const createPlaylist = (withSong?: Song) => {
    const mine = data.collections.filter((c) => c.kind === "mine").length;
    const col: Collection = {
      id: newId(),
      kind: "mine",
      name: `My Playlist #${mine + 1}`,
      owner: "You",
      cover: null,
      songs: withSong ? [withSong] : [],
      addedAt: Date.now(),
    };
    setData((d) => ({ ...d, collections: [col, ...d.collections] }));
    if (withSong) say(`Added to ${col.name}`);
    else go({ name: "col", id: col.id });
  };
  const addToCol = (col: Collection, song: Song) => {
    if (col.songs.some((x) => sameSong(x, song))) return say(`Already in ${col.name}`);
    setData((d) => ({ ...d, collections: d.collections.map((c) => (c.id === col.id ? { ...c, songs: [...c.songs, song] } : c)) }));
    say(`Added to ${col.name}`);
  };
  const removeFromCol = (col: Collection, index: number) => {
    setData((d) => ({ ...d, collections: d.collections.map((c) => (c.id === col.id ? { ...c, songs: c.songs.filter((_, i) => i !== index) } : c)) }));
    say(`Removed from ${col.name}`);
  };
  const renameCol = (col: Collection, name: string) =>
    setData((d) => ({ ...d, collections: d.collections.map((c) => (c.id === col.id ? { ...c, name: name.slice(0, 100), renamed: c.kind === "mine" ? undefined : true } : c)) }));

  const playCol = (col: Collection, index?: number) => {
    if (!col.songs.length) return;
    const i = index ?? (data.shuffle ? Math.floor(Math.random() * col.songs.length) : 0);
    void start(col.songs[i], i, { id: col.id, name: col.name, songs: col.songs });
  };
  const playing = status === "playing" || status === "buffering";
  const busy = status === "searching";
  const colIsPlaying = (id: string) => ctx?.id === id && (playing || busy);
  const playOrPause = (col: Collection) => (ctx?.id === col.id && cur ? toggle() : playCol(col));

  /* ── Links: one opens the page, many become a list to add ── */
  const openOne = async (link: string) => {
    setPasteError(null);
    setPending([{ key: link, state: "loading" }]);
    try {
      const col = await fetchCollection(link);
      setPending([]);
      setPaste("");
      if (!saved(col.id)) setTemp((t) => ({ ...t, [col.id]: col }));
      go({ name: "col", id: col.id });
    } catch (e) {
      setPending([]);
      setPasteError(e instanceof Error ? e.message : "Could not load that link.");
    }
  };
  const addLinks = async (text: string) => {
    const links = text.split(/[\s,]+/).filter((x) => LINK_RE.test(x));
    if (!links.length) return setPasteError("That is not a Spotify playlist or album link.");
    if (links.length === 1) return openOne(links[0]);
    setPasteError(null);
    setPaste("");
    setPending(links.map((key) => ({ key, state: "loading" })));
    for (const key of links) {
      try {
        const col = await fetchCollection(key);
        setTemp((t) => ({ ...t, [col.id]: col }));
        setPending((p) => p.map((x) => (x.key === key ? { key, state: "ok", col } : x)));
      } catch (e) {
        setPending((p) => p.map((x) => (x.key === key ? { key, state: "error", error: e instanceof Error ? e.message : "Failed" } : x)));
      }
    }
  };
  const addAllPending = () => {
    const cols = pending.filter((p) => p.col && !saved(p.col.id)).map((p) => p.col!);
    if (!cols.length) return;
    setData((d) => ({ ...d, collections: [...cols.map((c) => ({ ...c, addedAt: Date.now() })), ...d.collections] }));
    say(`Saved ${cols.length} to Your Library`);
  };

  /* ── Start-up: saved data, resume, and ?p= / ?a= links ── */
  useEffect(() => {
    // Old address: hand the library over to music.x45.in and go there.
    const to = moveTarget();
    if (to) {
      void packMove().then((p) => window.location.replace(to + (p ? `#move=${p}` : "")));
      return;
    }
    const moved = window.location.hash.startsWith("#move=") ? window.location.hash.slice(6) : null;
    if (moved) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    void (moved ? unpackMove(moved) : Promise.resolve(false)).then((ok) => {
    if (moved) say(ok ? "Your library moved here with you" : "Could not bring your library over. Use Export and Import.");
    const d = load();
    setData(d);
    st.current.data = d;
    lastVol.current = d.volume || 80;
    const r = loadResume();
    if (r) {
      setCtx(r.ctx);
      setPos(r.pos);
      setCur(r.song);
      setQueue(r.queue);
      setTime(r.time);
      setDuration(r.song.durationMs / 1000);
      setStatus("paused");
      resumeAt.current = r.time;
    }
    const h = new Date().getHours();
    setGreet(h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");
    setReady(true);
    const qs = new URLSearchParams(window.location.search);
    const p = qs.get("p");
    const a = qs.get("a");
    if (p || a) {
      void openOne(a ? `album/${a}` : `playlist/${p}`);
      const url = new URL(window.location.href);
      url.searchParams.delete("p");
      url.searchParams.delete("a");
      window.history.replaceState(null, "", url);
    }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save the library shortly after every change.
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => {
      if (!save(data)) say("Could not save: browser storage is full or blocked");
    }, 300);
    return () => window.clearTimeout(id);
  }, [data, ready]);

  // Remember what is playing (and where) so a reload can resume.
  useEffect(() => {
    if (!ready) return;
    const write = () => {
      const S = st.current;
      if (!S.cur) return saveResume(null);
      const t = attempt.current ? player.current?.getCurrentTime?.() ?? 0 : resumeAt.current;
      saveResume({ ctx: S.ctx, pos: S.pos, song: S.cur, time: t, queue: S.queue });
    };
    write();
    const id = window.setInterval(write, 5000);
    window.addEventListener("pagehide", write);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("pagehide", write);
    };
  }, [ready, cur, ctx, pos, queue]);

  // Re-read a saved Spotify playlist when it is opened and older than 12 hours.
  useEffect(() => {
    if (view.name !== "col") return;
    const c = saved(view.id);
    if (!c || c.kind === "mine" || (c.fetchedAt ?? 0) > Date.now() - 12 * 3600e3) return;
    const [, kind, id] = c.id.split(":");
    fetchCollection(`${kind}/${id}`)
      .then((fresh) =>
        setData((d) => ({
          ...d,
          collections: d.collections.map((x) => (x.id === c.id ? { ...x, name: x.renamed ? x.name : fresh.name, cover: fresh.cover, songs: fresh.songs, fetchedAt: Date.now() } : x)),
        })),
      )
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  /* ── Song covers: Spotify's public oEmbed, fetched by the browser, 4 at a time ── */
  const artWanted = useRef(new Set<string>());
  const artQueue = useRef<string[]>([]);
  const artBusy = useRef(0);
  const pumpArt = useRef<() => void>(() => {});
  pumpArt.current = () => {
    while (artBusy.current < 4 && artQueue.current.length) {
      const id = artQueue.current.shift()!;
      artBusy.current++;
      const song = artSongs.current.get(id);
      (id.startsWith("yt:")
        ? song ? findArt(song) : Promise.resolve(null)
        : fetch(`https://open.spotify.com/oembed?url=spotify:track:${id}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { thumbnail_url?: string } | null) => d?.thumbnail_url ?? null))
        .then((url) => {
          if (url) setData((x) => ({ ...x, art: { ...x.art, [id]: url } }));
        })
        .catch(() => {})
        .finally(() => {
          artBusy.current--;
          pumpArt.current();
        });
    }
  };
  // Songs found on YouTube, by id, so the cover lookup knows their title.
  const artSongs = useRef(new Map<string, Song>());
  /** data-art on a row: ask for a cover when the song has none, or only a YouTube frame. */
  const artId = (x: Song) => {
    if (!x.cover) return x.id;
    if (!isYtThumb(x.cover)) return undefined;
    artSongs.current.set(x.id, x);
    return x.id;
  };
  const wantArt = (id?: string) => {
    if (!id || (id.startsWith("yt:") && !artSongs.current.has(id)) || artWanted.current.has(id) || st.current.data.art[id]) return;
    artWanted.current.add(id);
    artQueue.current.push(id);
    pumpArt.current();
  };
  const coverOf = (song: Song | null) =>
    song ? (isYtThumb(song.cover) ? data.art[song.id] ?? song.cover : song.cover ?? data.art[song.id]) ?? null : null;
  // The song playing now may not be on screen in a list: ask for its cover too.
  useEffect(() => {
    if (cur && isYtThumb(cur.cover)) wantArt(artId(cur));
  }, [cur]);

  // Ask for covers of rows as they scroll into view.
  useEffect(() => {
    if (!ready) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          wantArt((e.target as HTMLElement).dataset.art);
          io.unobserve(e.target);
        }
      },
      { rootMargin: "300px 0px" },
    );
    document.querySelectorAll("[data-art]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ready, view, temp, data.collections, data.liked, data.history, results, right, full, fullMode, queue, find]);
  useEffect(() => {
    if (cur) wantArt(cur.id);
  }, [cur]);

  /* ── Progress ticker ── */
  useEffect(() => {
    if (status !== "playing") return;
    const id = window.setInterval(() => {
      const t = player.current?.getCurrentTime();
      if (typeof t === "number") setTime(t);
    }, 250);
    return () => window.clearInterval(id);
  }, [status]);
  // Some videos stall for good in their last seconds and never report "ended". Treat that as the end.
  useEffect(() => {
    if (status !== "buffering") return;
    const id = window.setTimeout(() => {
      const t = player.current?.getCurrentTime?.() ?? 0;
      const d = player.current?.getDuration?.() ?? 0;
      if (st.current.status === "buffering" && d && d - t < 5) onStateRef.current(0);
    }, 6000);
    return () => window.clearTimeout(id);
  }, [status]);

  /* ── Search (YouTube), 450 ms after typing stops ── */
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return setResults(null);
    const hit = searchCache.current.get(term.toLowerCase());
    if (hit) return setResults({ q: term, songs: hit, state: hit.length ? "ok" : "none" });
    setResults((r) => ({ q: term, songs: r?.songs ?? [], state: "loading" }));
    const id = window.setTimeout(async () => {
      try {
        const r = await fetch(`/api/music/search?q=${encodeURIComponent(term)}`);
        const d = (await r.json()) as { results?: { id: string; title: string; seconds: number | null; channel?: string }[] };
        const songs = (d.results ?? []).map(songFromVideo);
        if (songs.length) searchCache.current.set(term.toLowerCase(), songs);
        setResults((cur) => (cur?.q === term ? { q: term, songs, state: songs.length ? "ok" : "none" } : cur));
      } catch {
        setResults((cur) => (cur?.q === term ? { q: term, songs: [], state: "error" } : cur));
      }
    }, 450);
    return () => window.clearTimeout(id);
  }, [q]);

  /* ── Lyrics (lrclib.net) for the current song, when they are on screen ── */
  const lyricsOpen = (right === "lyrics" || (full && fullMode === "player")) && !!cur;
  useEffect(() => {
    if (!lyricsOpen || !cur) return;
    const key = songKey(cur);
    if (lyrics?.key === key) return;
    if (lyricCache.current.has(key)) return setLyrics({ key, data: lyricCache.current.get(key)! });
    setLyrics({ key, data: "loading" });
    fetchLyrics(cur).then((d) => {
      lyricCache.current.set(key, d);
      setLyrics((l) => (l?.key === key ? { key, data: d } : l));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricsOpen, cur]);
  const synced = lyrics && lyrics.data && lyrics.data !== "loading" && "synced" in lyrics.data ? lyrics.data.synced : null;
  const lineNow = synced ? synced.findLastIndex((l) => l.t <= time + 0.3) : -1;
  useEffect(() => {
    const box = lyricBox.current;
    const el = box?.querySelector<HTMLElement>(`[data-line="${lineNow}"]`);
    if (box && el) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [lineNow]);

  /* ── Sleep timer ── */
  useEffect(() => {
    if (!sleep || !("at" in sleep)) return;
    const id = window.setTimeout(() => {
      player.current?.pauseVideo();
      setSleep(null);
      say("Sleep timer: paused");
    }, Math.max(0, sleep.at - Date.now()));
    return () => window.clearTimeout(id);
  }, [sleep]);

  /* ── Full player: pull down to close, and never let the browser pull-to-refresh ── */
  const fullRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = fullRef.current;
    if (!el || !full) return;
    const root = document.documentElement;
    const prevOver = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = "none";
    let y0 = -1;
    let dy = 0;
    const start = (e: TouchEvent) => {
      const t = e.target as HTMLElement;
      y0 = el.scrollTop <= 0 && !t.closest("input, [role=menu]") ? e.touches[0].clientY : -1;
      dy = 0;
    };
    const move = (e: TouchEvent) => {
      if (y0 < 0) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0) { el.style.transform = ""; return; }
      e.preventDefault();
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
    };
    const end = () => {
      if (y0 < 0) return;
      el.style.transition = "";
      el.style.transform = "";
      if (dy > 120) setFull(false);
      y0 = -1;
      dy = 0;
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      root.style.overscrollBehaviorY = prevOver;
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [full]);

  /* ── Keyboard, lock screen and tab title ── */
  const keys = useRef({ toggle, advance, prev });
  keys.current = { toggle, advance, prev };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        setFull(false);
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") {
        e.preventDefault();
        keys.current.toggle();
      } else if (e.key === "ArrowRight") keys.current.advance();
      else if (e.key === "ArrowLeft") keys.current.prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const nowCover = coverOf(cur);
  const nowTone = useTone(nowCover);
  useEffect(() => {
    if (!cur) return;
    const before = document.title;
    document.title = `${cur.title} · ${cur.artist}`;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: cur.title,
        artist: cur.artist,
        album: ctx?.name ?? "x45 Music",
        artwork: nowCover ? [{ src: nowCover, sizes: "300x300", type: "image/jpeg" }] : [],
      });
    }
    return () => {
      document.title = before;
    };
  }, [cur, ctx, nowCover]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => keys.current.toggle());
    ms.setActionHandler("pause", () => player.current?.pauseVideo());
    ms.setActionHandler("nexttrack", () => keys.current.advance());
    ms.setActionHandler("previoustrack", () => keys.current.prev());
  }, []);

  /* ── Import ── */
  const onImport = async (file: File) => {
    try {
      const incoming = clean(JSON.parse(await file.text()));
      if (!incoming) return say("That file is not an x45 Music export");
      setData((d) => merge(d, incoming));
      const n = incoming.collections.length;
      say(`Imported ${n} ${n === 1 ? "playlist" : "playlists"} and ${songs(incoming.liked.length).replace("song", "liked song")}`);
    } catch {
      say("That file is not an x45 Music export");
    }
  };

  /* ── Menus ── */
  const openMenu = (e: MouseEvent, items: MenuItem[]) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.right, y: r.bottom, items });
  };
  const songMenu = (song: Song, col?: Collection, index?: number): MenuItem[] => {
    const mine = data.collections.filter((c) => c.kind === "mine" && c.id !== col?.id);
    return [
      { label: "Add to queue", onClick: () => addQueue(song) },
      { label: "Play next", onClick: () => playNext(song) },
      { label: isLiked(song) ? "Remove from Liked Songs" : "Add to Liked Songs", onClick: () => toggleLike(song) },
      { heading: "Add to playlist" },
      { label: "New playlist", onClick: () => createPlaylist(song) },
      ...mine.map((c) => ({ label: c.name, onClick: () => addToCol(c, song) })),
      ...(col && col.kind === "mine" && col.id !== LIKED && index !== undefined
        ? [{ label: "Remove from this playlist", onClick: () => removeFromCol(col, index), danger: true }]
        : []),
    ];
  };
  const sleepMenu = (): MenuItem[] => [
    { heading: sleep ? ("end" in sleep ? "Stops after this song" : `Pauses in ${Math.ceil((sleep.at - Date.now()) / 60000)} min`) : "Sleep timer" },
    ...[15, 30, 45, 60].map((m) => ({ label: `${m} minutes`, onClick: () => { setSleep({ at: Date.now() + m * 60000 }); say(`Pauses in ${m} minutes`); } })),
    { label: "End of this song", onClick: () => { setSleep({ end: true }); say("Stops after this song"); } },
    ...(sleep ? [{ label: "Turn off", onClick: () => { setSleep(null); say("Sleep timer off"); }, danger: true }] : []),
  ];

  const wide = () => window.matchMedia("(min-width: 1280px)").matches;
  const showQueue = () => {
    if (wide() && !full) setRight((r) => (r === "queue" ? "now" : "queue"));
    else {
      setFull(true);
      setFullMode((m) => (full && m === "queue" ? "player" : "queue"));
    }
  };
  const showLyrics = () => {
    if (wide() && !full) setRight((r) => (r === "lyrics" ? "now" : "lyrics"));
    else {
      setFull(true);
      setFullMode("player");
    }
  };

  /* ── Derived ── */
  const sortedCols = useMemo(
    () => [...data.collections].sort((a, b) => (b.playedAt ?? b.addedAt) - (a.playedAt ?? a.addedAt)),
    [data.collections],
  );
  const activeCol = view.name === "col" ? getCol(view.id) : undefined;
  const colTone = useTone(activeCol && activeCol.id !== LIKED ? activeCol.cover ?? coverOf(activeCol.songs[0] ?? null) : null);
  const [libFilter, setLibFilter] = useState<"playlist" | "album" | "mine" | null>(null);
  const [homeFilter, setHomeFilter] = useState<"playlist" | "album" | null>(null);
  const upcoming = useMemo(() => {
    if (!ctx) return [] as { song: Song; i: number }[];
    const from = pos === null ? 0 : pos + 1;
    return ctx.songs.slice(from, from + 30).map((song, k) => ({ song, i: from + k }));
  }, [ctx, pos]);
  const pct = duration ? Math.min(100, (time / duration) * 100) : 0;

  /* ── Render helpers ── */
  const kindLabel = (c: Collection) => (c.kind === "album" ? "Album" : "Playlist");
  const colCover = (c: Collection, size?: number) =>
    c.id === LIKED ? <LikedCover size={size} /> : <Cover src={c.cover ?? coverOf(c.songs[0] ?? null)} size={size} />;

  const library = (
    <>
      <div className={s.libHead}>
        <button className={s.libTitle} type="button" onClick={() => go({ name: "library" })}>
          <BooksIcon size={22} weight="bold" />
          Your Library
        </button>
        <button className={s.iconBtn} type="button" aria-label="Create playlist" title="Create playlist" onClick={() => createPlaylist()}>
          <PlusIcon size={18} weight="bold" />
        </button>
      </div>
      <div className={s.chips}>
        {(["playlist", "album", "mine"] as const).map((f) => (
          <button key={f} type="button" className={libFilter === f ? s.chipOn : undefined} onClick={() => setLibFilter((x) => (x === f ? null : f))}>
            {f === "playlist" ? "Playlists" : f === "album" ? "Albums" : "Yours"}
          </button>
        ))}
      </div>
      <ul className={s.libList}>
        {(!libFilter || libFilter === "mine") && (
          <li>
            <button type="button" className={s.libItem} data-on={(view.name === "col" && view.id === LIKED) || undefined} onClick={() => go({ name: "col", id: LIKED })}>
              <LikedCover size={48} />
              <span className={s.meta}>
                <span className={s.t1} data-accent={ctx?.id === LIKED || undefined}>Liked Songs</span>
                <span className={s.t2}>Playlist · {songs(data.liked.length)}</span>
              </span>
              {colIsPlaying(LIKED) && <SpeakerHighIcon className={s.libPlaying} size={16} weight="fill" />}
            </button>
          </li>
        )}
        {sortedCols
          .filter((c) => !libFilter || c.kind === libFilter)
          .map((c) => (
            <li key={c.id}>
              <button type="button" className={s.libItem} data-on={(view.name === "col" && view.id === c.id) || undefined} onClick={() => go({ name: "col", id: c.id })}>
                {colCover(c, 48)}
                <span className={s.meta}>
                  <span className={s.t1} data-accent={ctx?.id === c.id || undefined}>{c.name}</span>
                  <span className={s.t2}>{kindLabel(c)} · {c.kind === "mine" ? "You" : c.owner}</span>
                </span>
                {colIsPlaying(c.id) && <SpeakerHighIcon className={s.libPlaying} size={16} weight="fill" />}
              </button>
            </li>
          ))}
      </ul>
      {ready && !data.collections.length && (
        <p className={s.libEmpty}>Paste a Spotify link on Home, or press + to make your own playlist.</p>
      )}
    </>
  );

  const pasteCard = (
    <div className={s.pasteWrap}>
      <div className={s.paste}>
        <div>
          <p className={s.pasteTitle}>Bring music from Spotify</p>
          <p className={s.pasteSub}>Paste playlist or album links. One opens right away; several become a list to add.</p>
        </div>
        <form
          className={s.pasteForm}
          onSubmit={(e) => {
            e.preventDefault();
            void addLinks(paste);
          }}
        >
          <input
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="https://open.spotify.com/playlist/…"
            aria-label="Spotify links"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" aria-label="Add" disabled={!paste.trim() || pending.some((p) => p.state === "loading")}>
            {pending.some((p) => p.state === "loading") ? <span className={s.spin} /> : <ArrowRightIcon size={18} weight="bold" />}
          </button>
        </form>
      </div>
      {pasteError && <p className={s.error} role="alert">{pasteError}</p>}
      {pending.length > 1 && (
        <div className={s.pending}>
          <div className={s.pendingHead}>
            <span className={s.t1}>{pending.length} links</span>
            <span className={s.grow} />
            <button type="button" className={s.pill} onClick={addAllPending} disabled={!pending.some((p) => p.col && !saved(p.col.id))}>
              <PlusIcon size={14} weight="bold" /> Add all
            </button>
            <button type="button" className={s.iconBtn} aria-label="Close list" onClick={() => setPending([])}>
              <XIcon size={16} weight="bold" />
            </button>
          </div>
          {pending.map((p) => (
            <div key={p.key} className={s.pendingRow}>
              {p.col ? <Cover src={p.col.cover} size={44} /> : <span className={s.coverGhost} />}
              <span className={s.meta}>
                <span className={s.t1}>{p.col?.name ?? (p.state === "loading" ? "Loading…" : "Could not load")}</span>
                <span className={s.t2}>{p.col ? `${kindLabel(p.col)} · ${songs(p.col.songs.length)} · ${p.col.owner}` : p.error ?? p.key}</span>
              </span>
              {p.col && (
                <>
                  <button type="button" className={s.pillGhost} onClick={() => go({ name: "col", id: p.col!.id })}>Open</button>
                  {saved(p.col.id) ? (
                    <span className={s.addedTag}>In library</span>
                  ) : (
                    <button type="button" className={s.pill} onClick={() => saveCol(p.col!)}>Add</button>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const cardFor = (c: Collection) => (
    <div key={c.id} className={s.card} role="button" tabIndex={0} onClick={() => go({ name: "col", id: c.id })} onKeyDown={(e) => e.key === "Enter" && go({ name: "col", id: c.id })}>
      <span className={s.cardArt}>
        {colCover(c)}
        <button type="button" className={s.cardPlay} aria-label={`Play ${c.name}`} onClick={(e) => { e.stopPropagation(); playOrPause(c); }}>
          {colIsPlaying(c.id) && playing ? <PauseIcon size={20} weight="fill" /> : <PlayIcon size={20} weight="fill" />}
        </button>
      </span>
      <span className={s.t1}>{c.name}</span>
      <span className={s.t2}>{`${songs(c.songs.length)} · ${c.kind === "mine" ? "You" : c.owner}`}</span>
    </div>
  );

  const likedCol = getCol(LIKED)!;
  const homeCols = sortedCols.filter((c) => !homeFilter || c.kind === homeFilter);
  const played = homeCols.filter((c) => c.playedAt);
  const home = (
    <div className={s.page}>
      <div className={s.pageTint} style={{ "--tint": "#7c3a1a" } as CSSProperties} />
      <div className={s.chips}>
        <button type="button" className={!homeFilter ? s.chipOn : undefined} onClick={() => setHomeFilter(null)}>All</button>
        <button type="button" className={homeFilter === "playlist" ? s.chipOn : undefined} onClick={() => setHomeFilter("playlist")}>Playlists</button>
        <button type="button" className={homeFilter === "album" ? s.chipOn : undefined} onClick={() => setHomeFilter("album")}>Albums</button>
      </div>
      <div className={s.shortcuts}>
        {[...(homeFilter ? [] : [likedCol]), ...homeCols].slice(0, 8).map((c) => (
          <div key={c.id} className={s.shortcut} role="button" tabIndex={0} onClick={() => go({ name: "col", id: c.id })} onKeyDown={(e) => e.key === "Enter" && go({ name: "col", id: c.id })}>
            {colCover(c, 56)}
            <span>{c.name}</span>
            {c.songs.length > 0 && (
              <button type="button" className={s.shortcutPlay} aria-label={`Play ${c.name}`} onClick={(e) => { e.stopPropagation(); playOrPause(c); }}>
                {colIsPlaying(c.id) && playing ? <PauseIcon size={16} weight="fill" /> : <PlayIcon size={16} weight="fill" />}
              </button>
            )}
          </div>
        ))}
      </div>

      {pasteCard}

      {ready && !data.collections.length && (
        <section className={s.section}>
          <h2>Start with one of these</h2>
          <div className={s.cards}>
            {SAMPLES.map((x) => (
              <div key={x.id} className={s.card} role="button" tabIndex={0} onClick={() => void openOne(`playlist/${x.id}`)} onKeyDown={(e) => e.key === "Enter" && void openOne(`playlist/${x.id}`)}>
                <span className={s.cardArt}><Cover src={x.cover} /></span>
                <span className={s.t1}>{x.name}</span>
                <span className={s.t2}>{x.count} songs · {x.owner}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {homeCols.length > 0 && (
        <section className={s.section}>
          <h2>{played.length ? "Jump back in" : "Your library"}</h2>
          <div className={s.cards}>{(played.length ? played : homeCols).slice(0, 12).map(cardFor)}</div>
        </section>
      )}

      {data.history.length > 0 && (
        <section className={s.section}>
          <h2>Recently played songs</h2>
          <div className={s.cards}>
            {data.history.slice(0, 12).map((x, i) => (
              <div key={`${x.id}-${i}`} className={s.card} role="button" tabIndex={0} data-art={artId(x)}
                onClick={() => void start(x, i, { id: "history", name: "Recently played", songs: data.history })}
                onKeyDown={(e) => e.key === "Enter" && void start(x, i, { id: "history", name: "Recently played", songs: data.history })}>
                <span className={s.cardArt}>
                  <Cover src={coverOf(x)} />
                  <span className={s.cardPlay}>{sameSong(cur, x) && playing ? <PauseIcon size={20} weight="fill" /> : <PlayIcon size={20} weight="fill" />}</span>
                </span>
                <span className={s.t1}>{x.title}</span>
                <span className={s.t2}>{x.artist}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  /** One song row. col/index say where it lives, so menus can offer "remove". */
  const row = (x: Song, i: number, onPlay: () => void, opts: { num?: boolean; col?: Collection } = {}) => {
    const on = sameSong(cur, x);
    const gone = missing.has(songKey(x));
    return (
      <div key={`${x.id}-${i}`} className={s.tr} data-on={on || undefined} data-missing={gone || undefined} data-art={artId(x)}
        onClick={() => (on ? toggle() : onPlay())} onDoubleClick={(e) => e.preventDefault()}>
        <span className={s.num}>
          {on && playing ? <span className={s.bars}><i /><i /><i /></span> : on && busy ? <span className={s.spin} /> : opts.num === false ? <PlayIcon size={14} weight="fill" /> : i + 1}
        </span>
        <span className={s.titleCell}>
          <Cover src={coverOf(x)} size={40} />
          <span className={s.meta}>
            <span className={s.t1} data-accent={on || undefined}>{x.title}</span>
            <span className={`${s.t2} ${s.showSm}`}>{gone ? "Not found on YouTube" : x.artist}</span>
          </span>
        </span>
        <span className={`${s.t2} ${s.hideSm}`}>{gone ? "Not found on YouTube" : x.artist}</span>
        <button type="button" className={s.rowHeart} aria-label={isLiked(x) ? "Remove from Liked Songs" : "Add to Liked Songs"} onClick={(e) => { e.stopPropagation(); toggleLike(x); }}>
          <HeartIcon size={18} weight={isLiked(x) ? "fill" : "regular"} className={isLiked(x) ? s.accentText : undefined} />
        </button>
        <span className={s.dur}>{x.durationMs ? fmt(x.durationMs / 1000) : ""}</span>
        <span className={s.rowMore}>
          <button type="button" className={`${s.iconBtn} ${s.hideSm}`} aria-label="Add to queue" title="Add to queue" onClick={(e) => { e.stopPropagation(); addQueue(x); }}>
            <ListPlusIcon size={18} />
          </button>
          <button type="button" className={s.iconBtn} aria-label="More" onClick={(e) => openMenu(e, songMenu(x, opts.col, i))}>
            <DotsThreeIcon size={20} weight="bold" />
          </button>
        </span>
      </div>
    );
  };

  const tableHead = (
    <div className={`${s.tr} ${s.th}`}>
      <span className={s.num}>#</span>
      <span>Title</span>
      <span className={s.hideSm}>Artist</span>
      <span />
      <span className={s.dur}><ClockIcon size={16} /></span>
      <span />
    </div>
  );

  const colPage = (col: Collection) => {
    const isSaved = col.id === LIKED || !!saved(col.id);
    const term = find.trim().toLowerCase();
    const rows = col.songs.map((x, i) => ({ x, i })).filter(({ x }) => !term || `${x.title} ${x.artist}`.toLowerCase().includes(term));
    const editable = isSaved && col.id !== LIKED;
    const moreItems: MenuItem[] = [
      { label: "Add all to queue", onClick: () => { setQueue((x) => [...x, ...col.songs]); say(`Added ${col.songs.length} songs to queue`); } },
      ...(col.kind !== "mine"
        ? [{ label: "Copy link", onClick: () => { navigator.clipboard?.writeText(shareLink(col)).then(() => say("Link copied"), () => say("Could not copy")); } }]
        : []),
      ...(isSaved && col.id !== LIKED ? [{ label: col.kind === "mine" ? "Delete playlist" : "Remove from Your Library", onClick: () => removeCol(col), danger: true }] : []),
    ];
    return (
      <div className={s.page} style={colTone ? ({ "--tone": colTone } as CSSProperties) : undefined}>
        <header className={s.plHead}>
          <div className={s.plTint} data-kind={col.id === LIKED ? "liked" : col.kind} />
          {colCover(col, 220)}
          <div className={s.plInfo}>
            <span className={s.plKind}>{kindLabel(col)}</span>
            {editable ? (
              <input className={s.plName} value={col.name} onChange={(e) => renameCol(col, e.target.value)} aria-label="Playlist name" spellCheck={false} />
            ) : (
              <h1>{col.name}</h1>
            )}
            <p>
              {col.owner && <><b>{col.kind === "mine" ? "You" : col.owner}</b> · </>}{songs(col.songs.length)}
              {col.songs.length > 0 && `, ${totalTime(col.songs)}`}
              {col.kind !== "mine" && col.owner !== "Spotify" && " · from Spotify"}
              {col.kind !== "mine" && col.songs.length >= 100 && " (first 100)"}
            </p>
          </div>
        </header>
        <div className={s.plActions}>
          <button type="button" className={s.bigPlay} aria-label={colIsPlaying(col.id) && playing ? "Pause" : "Play"} onClick={() => playOrPause(col)} disabled={!col.songs.length}>
            {colIsPlaying(col.id) && playing ? <PauseIcon size={26} weight="fill" /> : <PlayIcon size={26} weight="fill" />}
          </button>
          <button type="button" className={s.iconBtn} data-on={data.shuffle || undefined} aria-pressed={data.shuffle} aria-label="Shuffle" onClick={toggleShuffle}>
            <ShuffleIcon size={26} weight="bold" />
          </button>
          {col.kind !== "mine" && (
            <button type="button" className={s.iconBtn} aria-label={isSaved ? "Remove from Your Library" : "Save to Your Library"} title={isSaved ? "Remove from Your Library" : "Save to Your Library"} onClick={() => (isSaved ? removeCol(col) : saveCol(col))}>
              <HeartIcon size={28} weight={isSaved ? "fill" : "bold"} className={isSaved ? s.accentText : undefined} />
            </button>
          )}
          <button type="button" className={s.iconBtn} aria-label="More" onClick={(e) => openMenu(e, moreItems)}>
            <DotsThreeIcon size={26} weight="bold" />
          </button>
          <span className={s.grow} />
          {col.songs.length > 8 && (
            <label className={s.findIn}>
              <MagnifyingGlassIcon size={16} weight="bold" />
              <input placeholder={`Find in ${col.kind === "album" ? "album" : "playlist"}`} value={find} onChange={(e) => setFind(e.target.value)} />
            </label>
          )}
        </div>
        {col.songs.length === 0 ? (
          <div className={s.emptyCol}>
            <p className={s.pasteTitle}>{col.id === LIKED ? "Songs you like will show up here" : "Let's find something for your playlist"}</p>
            <p className={s.pasteSub}>{col.id === LIKED ? "Tap the heart on any song." : "Search for a song, then use ⋯ to add it here."}</p>
            <button type="button" className={s.pill} onClick={() => go({ name: "search" })}><MagnifyingGlassIcon size={16} weight="bold" /> Search</button>
          </div>
        ) : (
          <div className={s.table}>
            {tableHead}
            {rows.map(({ x, i }) => row(x, i, () => playCol(col, i), { col }))}
            {term && !rows.length && <p className={s.note}>No songs match “{find}”.</p>}
          </div>
        )}
      </div>
    );
  };

  const term = q.trim().toLowerCase();
  const libMatches = term.length >= 2 ? sortedCols.filter((c) => c.name.toLowerCase().includes(term)).slice(0, 6) : [];
  const search = (
    <div className={s.page}>
      <h1 className={s.h1}>Search</h1>
      <label className={s.searchBig}>
        <MagnifyingGlassIcon size={20} weight="bold" />
        <input placeholder="What do you want to play?" value={q} onChange={(e) => setQ(e.target.value)} autoFocus enterKeyHint="search" />
        {q && <button type="button" aria-label="Clear" onClick={() => setQ("")}><XIcon size={18} /></button>}
      </label>
      {!results && (
        <p className={s.note}>Type a song or an artist. It plays from YouTube, and you can save it to your playlists.</p>
      )}
      {libMatches.length > 0 && (
        <section className={s.section}>
          <h2>In your library</h2>
          <div className={s.cards}>{libMatches.map(cardFor)}</div>
        </section>
      )}
      {results && (
        <section className={s.section}>
          <h2>Songs</h2>
          {results.state === "loading" && !results.songs.length && <p className={s.note}><span className={s.spin} /> Searching YouTube…</p>}
          {results.state === "none" && <p className={s.note}>No results for “{results.q}”. Try other words.</p>}
          {results.state === "error" && <p className={s.note}>Search did not answer. Try again.</p>}
          <div className={s.table} data-dim={results.state === "loading" || undefined}>
            {results.songs.map((x, i) => row(x, i, () => void start(x, i, { id: "search", name: `Search: ${results.q}`, songs: results.songs }), { num: false }))}
          </div>
        </section>
      )}
    </div>
  );

  const libraryPage = (
    <div className={s.page}>
      <h1 className={s.h1}>Your Library</h1>
      <div className={s.libPageList}>{library}</div>
      <button type="button" className={s.pillGhost} onClick={() => createPlaylist()}><PlusIcon size={16} weight="bold" /> New playlist</button>
      <div className={s.dataCard}>
        <p className={s.pasteTitle}>Your music stays on this device</p>
        <p className={s.pasteSub}>
          Nothing is sent to a server. Export one file to move your library to another phone or browser, then Import it there.
        </p>
        <div className={s.dataBtns}>
          <button type="button" onClick={() => exportFile(data)}><DownloadSimpleIcon size={16} weight="bold" /> Export</button>
          <button type="button" onClick={() => fileRef.current?.click()}><UploadSimpleIcon size={16} weight="bold" /> Import</button>
        </div>
      </div>
    </div>
  );


  const controls = (big: boolean) => (
    <div className={big ? s.ctlBig : s.ctl}>
      <button type="button" className={s.iconBtn} data-on={data.shuffle || undefined} aria-pressed={data.shuffle} aria-label="Shuffle" onClick={toggleShuffle}>
        <ShuffleIcon size={big ? 24 : 18} weight="bold" />
      </button>
      <button type="button" className={s.iconBtn} aria-label="Previous" onClick={prev} disabled={!cur}>
        <SkipBackIcon size={big ? 32 : 20} weight="fill" />
      </button>
      <button type="button" className={big ? s.playBig : s.play} aria-label={playing ? "Pause" : "Play"} onClick={toggle} disabled={!cur}>
        {busy ? <span className={s.spin} /> : playing ? <PauseIcon size={big ? 30 : 18} weight="fill" /> : <PlayIcon size={big ? 30 : 18} weight="fill" />}
      </button>
      <button type="button" className={s.iconBtn} aria-label="Next" onClick={advance} disabled={!cur}>
        <SkipForwardIcon size={big ? 32 : 20} weight="fill" />
      </button>
      <button type="button" className={s.iconBtn} data-on={data.repeat !== "off" || undefined} aria-label={`Repeat: ${data.repeat}`} title={`Repeat: ${data.repeat}`} onClick={cycleRepeat}>
        {data.repeat === "one" ? <RepeatOnceIcon size={big ? 24 : 18} weight="bold" /> : <RepeatIcon size={big ? 24 : 18} weight="bold" />}
      </button>
    </div>
  );

  const progress = (
    <div className={s.progress}>
      <span>{fmt(time)}</span>
      <Slider wide value={Math.min(time, duration || 0)} max={duration || 1} onChange={seek} label="Seek" />
      <span>{fmt(duration)}</span>
    </div>
  );

  const queueList = (
    <div className={s.queue}>
      {cur && (
        <>
          <p className={s.qHead}>Now playing</p>
          <div className={s.qItem} data-on>
            <Cover src={nowCover} size={44} />
            <span className={s.meta}>
              <span className={s.t1} data-accent>{cur.title}</span>
              <span className={s.t2}>{cur.artist}</span>
            </span>
          </div>
        </>
      )}
      {queue.length > 0 && (
        <>
          <p className={s.qHead}>
            Next in queue
            <button type="button" className={s.link} onClick={() => setQueue([])}>Clear queue</button>
          </p>
          {queue.map((x, i) => (
            <div key={`${x.id}-q${i}`} className={s.qItem} data-art={artId(x)}>
              <button type="button" className={s.qPlay} onClick={() => { setQueue((qq) => qq.filter((_, k) => k !== i)); void start(x, pos); }}>
                <Cover src={coverOf(x)} size={44} />
                <span className={s.meta}>
                  <span className={s.t1}>{x.title}</span>
                  <span className={s.t2}>{x.artist}</span>
                </span>
              </button>
              <button type="button" className={s.iconBtn} aria-label="Remove from queue" onClick={() => setQueue((qq) => qq.filter((_, k) => k !== i))}>
                <XIcon size={16} weight="bold" />
              </button>
            </div>
          ))}
        </>
      )}
      {ctx && upcoming.length > 0 && (
        <>
          <p className={s.qHead}>Next from: {ctx.name}{data.shuffle && <span className={s.qNote}> (shuffle on)</span>}</p>
          {upcoming.map(({ song: x, i }) => (
            <div key={`${x.id}-u${i}`} className={s.qItem} data-art={artId(x)}>
              <button type="button" className={s.qPlay} onClick={() => void start(x, i)}>
                <Cover src={coverOf(x)} size={44} />
                <span className={s.meta}>
                  <span className={s.t1}>{x.title}</span>
                  <span className={s.t2}>{x.artist}</span>
                </span>
              </button>
            </div>
          ))}
        </>
      )}
      {!cur && <p className={s.note}>Nothing is playing yet.</p>}
    </div>
  );

  const lyricsView = (big: boolean) => {
    const d = lyrics?.data;
    return (
      <div className={big ? s.lyricsBig : s.lyrics}>
        <span className={s.lyricsHead}>Lyrics</span>
        {!d || d === "loading" ? (
          <p className={s.lyricNote}>Looking for lyrics…</p>
        ) : "synced" in d ? (
          <div className={s.lyricLines} ref={lyricBox}>
            {d.synced.map((l, i) => (
              <p key={i} data-line={i} className={i === lineNow ? s.lyricNow : i < lineNow ? s.lyricOld : undefined}
                onClick={() => seek(l.t)}>
                {l.text || "♪"}
              </p>
            ))}
          </div>
        ) : "plain" in d ? (
          <div className={s.lyricLines}><p className={s.lyricPlain}>{d.plain}</p></div>
        ) : (
          <p className={s.lyricNote}>No lyrics found for this song.</p>
        )}
      </div>
    );
  };

  const nextUp = [...queue, ...upcoming.map((u) => u.song)].slice(0, 3);

  return (
    <div className={s.app} data-noright={!cur || undefined}>
      {/* ── Top bar (desktop) ── */}
      <header className={s.top}>
        <button type="button" className={s.brand} onClick={() => go({ name: "home" })} title="Home">
          <Mark size={24} full />
          <span className={s.wordmark}>music</span>
        </button>
        <div className={s.topMid}>
          <button type="button" className={s.roundBtn} onClick={() => go({ name: "home" })} aria-label="Home" title="Home">
            <HouseIcon size={22} weight={view.name === "home" ? "fill" : "bold"} />
          </button>
          <label className={s.topSearch}>
            <MagnifyingGlassIcon size={20} weight="bold" />
            <input
              placeholder="What do you want to play?"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onFocus={() => view.name !== "search" && go({ name: "search" })}
              enterKeyHint="search"
            />
            {q && <button type="button" aria-label="Clear" onClick={() => setQ("")}><XIcon size={18} /></button>}
          </label>
        </div>
        <div className={s.topRight}>
          <button type="button" className={s.pill} onClick={() => exportFile(data)} title="Save your library to a file">
            <DownloadSimpleIcon size={16} weight="bold" /> Export
          </button>
          <button type="button" className={s.pillGhost} onClick={() => fileRef.current?.click()} title="Load a library file">
            <UploadSimpleIcon size={16} weight="bold" /> Import
          </button>
        </div>
      </header>

      {/* ── Library (desktop) ── */}
      <aside className={`${s.panel} ${s.side}`}>{library}</aside>

      {/* ── Main ── */}
      <main className={`${s.panel} ${s.main}`} ref={mainRef}>
        <div className={s.mobileTop}>
          {view.name === "col" ? (
            <button type="button" className={s.iconBtn} onClick={back} aria-label="Back"><CaretLeftIcon size={22} weight="bold" /></button>
          ) : (
            <button type="button" className={s.brandSm} onClick={() => go({ name: "home" })} aria-label="Home"><Mark size={32} /></button>
          )}
          <span className={s.mobileTitle}>{view.name === "home" ? greet : ""}</span>
        </div>
        <div className={s.nav}>
          <button type="button" className={s.navBtn} aria-label="Back" onClick={back} disabled={!backs.length}><CaretLeftIcon size={16} weight="bold" /></button>
          <button type="button" className={s.navBtn} aria-label="Forward" onClick={forward} disabled={!fwds.length}><CaretRightIcon size={16} weight="bold" /></button>
        </div>
        {view.name === "home" && home}
        {view.name === "col" && (activeCol ? colPage(activeCol) : (
          <div className={s.page}><p className={s.note}>This playlist is not in your library any more.</p></div>
        ))}
        {view.name === "search" && search}
        {view.name === "library" && libraryPage}
      </main>

      {/* ── Now playing (wide desktop) ── */}
      <aside className={`${s.panel} ${s.right}`}>
        {right === "queue" ? (
          <>
            <div className={s.rightHead}>
              <span className={s.t1}>Queue</span>
              <button type="button" className={s.iconBtn} aria-label="Close" onClick={() => setRight("now")}><XIcon size={18} weight="bold" /></button>
            </div>
            {queueList}
          </>
        ) : right === "lyrics" ? (
          <>
            <div className={s.rightHead}>
              <span className={s.t1}>{cur?.title}</span>
              <button type="button" className={s.iconBtn} aria-label="Close" onClick={() => setRight("now")}><XIcon size={18} weight="bold" /></button>
            </div>
            {lyricsView(false)}
          </>
        ) : (
          cur && (
            <>
              <div className={s.rightHead}>
                <span className={s.t1}>{ctx?.name ?? "Now playing"}</span>
              </div>
              <Cover src={nowCover} />
              <div className={s.rightNow}>
                <div className={s.meta}>
                  <span className={s.rightTitle}>{cur.title}</span>
                  <span className={s.t2}>{cur.artist}</span>
                </div>
                <button type="button" className={s.iconBtn} aria-label="Like" onClick={() => toggleLike(cur)}>
                  <HeartIcon size={22} weight={isLiked(cur) ? "fill" : "regular"} className={isLiked(cur) ? s.accentText : undefined} />
                </button>
              </div>
              {nextUp.length > 0 && (
                <div className={s.rightCard}>
                  <div className={s.rightCardHead}>
                    <span className={s.t1}>Next in queue</span>
                    <button type="button" className={s.link} onClick={() => setRight("queue")}>Open queue</button>
                  </div>
                  {nextUp.map((x, i) => (
                    <div key={`${x.id}-n${i}`} className={s.qItem} data-art={artId(x)}>
                      <Cover src={coverOf(x)} size={40} />
                      <span className={s.meta}>
                        <span className={s.t1}>{x.title}</span>
                        <span className={s.t2}>{x.artist}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {!cur.yt && (
                <div className={s.rightCard}>
                  <div className={s.rightCardHead}>
                    <span className={s.t1}>Wrong song?</span>
                  </div>
                  <p className={s.t2}>Not the version you know? Try the next match on YouTube. Your pick is remembered.</p>
                  <button type="button" className={s.pillGhost} onClick={nextMatch}><ArrowsCounterClockwiseIcon size={16} weight="bold" /> Next match</button>
                </div>
              )}
            </>
          )
        )}
      </aside>

      {/* ── Player bar (desktop) ── */}
      <footer className={s.player}>
        <div className={s.pLeft}>
          {cur && (
            <>
              <Cover src={nowCover} size={56} />
              <span className={s.meta}>
                <span className={s.t1}>{cur.title}</span>
                <span className={s.t2}>{busy ? "Finding it on YouTube…" : cur.artist}</span>
              </span>
              <button type="button" className={s.iconBtn} aria-label="Like" onClick={() => toggleLike(cur)}>
                <HeartIcon size={20} weight={isLiked(cur) ? "fill" : "regular"} className={isLiked(cur) ? s.accentText : undefined} />
              </button>
            </>
          )}
        </div>
        <div className={s.pMid}>
          {controls(false)}
          {progress}
        </div>
        <div className={s.pRight}>
          {cur && !cur.yt && (
            <button type="button" className={s.iconBtn} aria-label="Wrong song? Next match" title="Wrong song? Next match" onClick={nextMatch}><ArrowsCounterClockwiseIcon size={18} /></button>
          )}
          <button type="button" className={s.iconBtn} data-on={right === "lyrics" || undefined} aria-label="Lyrics" title="Lyrics" onClick={showLyrics} disabled={!cur}><MicrophoneStageIcon size={18} /></button>
          <button type="button" className={s.iconBtn} data-on={right === "queue" || undefined} aria-label="Queue" title="Queue" onClick={showQueue}><QueueIcon size={18} /></button>
          <button type="button" className={s.iconBtn} data-on={!!sleep || undefined} aria-label="Sleep timer" title="Sleep timer" onClick={(e) => openMenu(e, sleepMenu())}><MoonIcon size={18} /></button>
          <button type="button" className={s.iconBtn} aria-label={data.volume ? "Mute" : "Unmute"} onClick={toggleMute}>
            {data.volume ? <SpeakerHighIcon size={18} /> : <SpeakerXIcon size={18} />}
          </button>
          <Slider value={data.volume} max={100} onChange={setVolume} label="Volume" />
          <button type="button" className={s.iconBtn} aria-label="Full screen player" title="Full screen" onClick={() => { setFull(true); setFullMode("player"); }} disabled={!cur}><ArrowsOutIcon size={18} /></button>
        </div>
      </footer>

      {/* ── Phone: mini player + tabs ── */}
      {cur && (
        <div className={s.mini} style={nowTone ? ({ "--tone": nowTone } as CSSProperties) : undefined} onClick={() => { setFull(true); setFullMode("player"); }}>
          <Cover src={nowCover} size={40} />
          <span className={s.meta}>
            <span className={s.t1}>{cur.title}</span>
            <span className={s.t2}>{busy ? "Finding it…" : cur.artist}</span>
          </span>
          <button type="button" className={s.iconBtn} aria-label="Like" onClick={(e) => { e.stopPropagation(); toggleLike(cur); }}>
            <HeartIcon size={22} weight={isLiked(cur) ? "fill" : "regular"} className={isLiked(cur) ? s.accentText : undefined} />
          </button>
          <button type="button" className={s.iconBtn} aria-label={playing ? "Pause" : "Play"} onClick={(e) => { e.stopPropagation(); toggle(); }}>
            {busy ? <span className={s.spin} /> : playing ? <PauseIcon size={24} weight="fill" /> : <PlayIcon size={24} weight="fill" />}
          </button>
          <div className={s.miniBar}><div style={{ width: `${pct}%` }} /></div>
        </div>
      )}
      <nav className={s.tabs}>
        <button type="button" data-on={view.name === "home" || undefined} onClick={() => go({ name: "home" })}>
          <HouseIcon size={24} weight={view.name === "home" ? "fill" : "regular"} />Home
        </button>
        <button type="button" data-on={view.name === "search" || undefined} onClick={() => go({ name: "search" })}>
          <MagnifyingGlassIcon size={24} weight={view.name === "search" ? "bold" : "regular"} />Search
        </button>
        <button type="button" data-on={view.name === "library" || undefined} onClick={() => go({ name: "library" })}>
          <BooksIcon size={24} weight={view.name === "library" ? "fill" : "regular"} />Your Library
        </button>
      </nav>

      {/* ── Full player (phone, and full screen on desktop) ── */}
      <div ref={fullRef} className={s.full} style={nowTone ? ({ "--tone": nowTone } as CSSProperties) : undefined} data-open={(full && !!cur) || undefined} aria-hidden={!full} role="dialog" aria-label="Player">
        <div className={s.fullTop}>
          <button type="button" className={s.iconBtn} onClick={() => setFull(false)} aria-label="Close"><CaretDownIcon size={24} weight="bold" /></button>
          <div className={s.fullFrom}>
            <span>{fullMode === "queue" ? "Queue" : "Playing from"}</span>
            <b>{ctx?.name ?? "x45 Music"}</b>
          </div>
          <button type="button" className={s.iconBtn} aria-label="More" onClick={(e) => cur && openMenu(e, songMenu(cur))}><DotsThreeIcon size={24} weight="bold" /></button>
        </div>
        {fullMode === "queue" ? (
          <div className={s.fullQueue}>{queueList}</div>
        ) : (
          <>
            <div className={s.fullArt}><Cover src={nowCover} /></div>
            <div className={s.fullInfo}>
              <span className={s.meta}>
                <span className={s.fullTitle}>{cur?.title}</span>
                <span className={s.t2}>{busy ? "Finding it on YouTube…" : cur?.artist}</span>
              </span>
              {cur && (
                <button type="button" className={s.iconBtn} aria-label="Like" onClick={() => toggleLike(cur)}>
                  <HeartIcon size={26} weight={isLiked(cur) ? "fill" : "regular"} className={isLiked(cur) ? s.accentText : undefined} />
                </button>
              )}
            </div>
          </>
        )}
        {progress}
        {controls(true)}
        <div className={s.fullFoot}>
          <button type="button" className={s.iconBtn} aria-label="Wrong song? Next match" onClick={nextMatch} disabled={!cur || !!cur.yt}><ArrowsCounterClockwiseIcon size={20} /></button>
          <button type="button" className={s.iconBtn} data-on={!!sleep || undefined} aria-label="Sleep timer" onClick={(e) => openMenu(e, sleepMenu())}><MoonIcon size={20} /></button>
          <button type="button" className={s.iconBtn} data-on={fullMode === "queue" || undefined} aria-label="Queue" onClick={() => setFullMode((m) => (m === "queue" ? "player" : "queue"))}><QueueIcon size={20} /></button>
        </div>
        {fullMode === "player" && cur && lyricsView(false)}
      </div>

      {/* ── Menu (popover on desktop, sheet on phone) ── */}
      {menu && (
        <div className={s.menuScrim} onClick={() => setMenu(null)}>
          <div
            className={s.menu}
            role="menu"
            onClick={(e) => e.stopPropagation()}
            style={{
              left: Math.max(8, Math.min(menu.x - 240, (typeof window !== "undefined" ? window.innerWidth : 1000) - 248)),
              ...(menu.y > (typeof window !== "undefined" ? window.innerHeight : 800) / 2
                ? { bottom: (typeof window !== "undefined" ? window.innerHeight : 800) - menu.y + 40 }
                : { top: menu.y + 4 }),
            }}
          >
            {menu.items.map((it, i) =>
              "heading" in it ? (
                <p key={i} className={s.menuHead}>{it.heading}</p>
              ) : (
                <button key={i} type="button" role="menuitem" data-danger={it.danger || undefined} onClick={() => { setMenu(null); it.onClick(); }}>
                  {it.label}
                </button>
              ),
            )}
          </div>
        </div>
      )}

      {toast && <div key={toast.n} className={s.toast} role="status">{toast.msg}</div>}

      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ""; }} />

      {/* The real YouTube player. It plays the sound and stays out of sight. */}
      <div ref={hostRef} className={s.yt} aria-hidden="true" />
    </div>
  );
}

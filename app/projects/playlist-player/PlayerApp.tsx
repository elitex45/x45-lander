"use client";

import {
  ArrowRightIcon,
  CaretDownIcon,
  CheckIcon,
  LinkIcon,
  PauseIcon,
  PlayIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "@phosphor-icons/react/dist/ssr";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { createPortal } from "react-dom";
import s from "./player.module.css";

interface Song {
  id: string;
  title: string;
  artist: string;
  durationMs: number;
}
interface Playlist {
  id: string;
  name: string;
  owner: string;
  cover: string | null;
  songs: Song[];
}

/* ── Minimal YouTube IFrame API types ── */
interface YTPlayer {
  loadVideoById(id: string): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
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
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytReady: Promise<YTNamespace> | null = null;
function loadYT(): Promise<YTNamespace> {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });
  return ytReady;
}

const SAMPLES = [
  { id: "37i9dQZF1DXcBWIGoYBM5M", label: "Today's Top Hits" },
  { id: "37i9dQZF1DWWQRwui0ExPn", label: "lofi beats" },
  { id: "37i9dQZF1DX4UtSsGT1Sbe", label: "All Out 80s" },
  { id: "37i9dQZF1DX0XUfTFmNBRM", label: "Hot Hits Hindi" },
];

type Status = "idle" | "searching" | "playing" | "paused" | "buffering";

const fmt = (sec: number) => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  return `${m}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
};
const songKey = (x: Song) => `${x.artist} ${x.title}`;

/** Average colour of the cover, nudged toward its most colourful pixels. */
function coverTint(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 24;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0, 24, 24);
        const d = ctx.getImageData(0, 0, 24, 24).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const max = Math.max(d[i], d[i + 1], d[i + 2]);
          const min = Math.min(d[i], d[i + 1], d[i + 2]);
          const weight = 1 + (max - min) / 16; // favour saturated pixels
          r += d[i] * weight; g += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
        }
        resolve(`rgb(${Math.round(r / w)}, ${Math.round(g / w)}, ${Math.round(b / w)})`);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function PlayerApp() {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [missing, setMissing] = useState<Set<number>>(new Set());
  const [sheet, setSheet] = useState(false);
  const [tint, setTint] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [art, setArt] = useState<Record<string, string>>({});
  const listRef = useRef<HTMLOListElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const hostRef = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const playerReady = useRef<Promise<void> | null>(null);
  const idsCache = useRef(new Map<string, Promise<string[]>>());
  const attempt = useRef<{ index: number; ids: string[]; i: number } | null>(null);
  const token = useRef(0);
  const history = useRef<number[]>([]);
  const stuckTimer = useRef<number | null>(null);

  // Refs mirror state so YouTube callbacks never see stale values.
  const st = useRef({ playlist, index, shuffle, missing, status });
  st.current = { playlist, index, shuffle, missing, status };

  /* ── YouTube player, created once ── */
  const ensurePlayer = useCallback(() => {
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
              onReady: () => resolve(),
              onStateChange: (e) => onStateRef.current(e.data),
              onError: () => onErrorRef.current(),
            },
          });
        }),
    );
    return playerReady.current;
  }, []);

  const findIds = useCallback((song: Song) => {
    const key = songKey(song);
    let p = idsCache.current.get(key);
    if (!p) {
      const qs = new URLSearchParams({ q: key, d: String(Math.round(song.durationMs / 1000)), t: song.title });
      p = fetch(`/api/playlist-player/find?${qs}`)
        .then((r) => (r.ok ? r.json() : { ids: [] }))
        .then((d: { ids?: string[] }) => d.ids ?? [])
        .catch(() => []);
      idsCache.current.set(key, p);
    }
    return p;
  }, []);

  const nextIndex = useCallback((from: number | null): number | null => {
    const { playlist: pl, shuffle: sh, missing: miss } = st.current;
    if (!pl) return null;
    const n = pl.songs.length;
    const ok = (i: number) => !miss.has(i) && i !== from;
    if (sh) {
      const pool = Array.from({ length: n }, (_, i) => i).filter(ok);
      return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
    }
    for (let i = (from ?? -1) + 1; i < n; i++) if (ok(i)) return i;
    return null;
  }, []);

  const clearStuck = () => {
    if (stuckTimer.current) window.clearTimeout(stuckTimer.current);
    stuckTimer.current = null;
  };

  const playAt = useCallback(
    async (i: number, remember = true) => {
      const pl = st.current.playlist;
      if (!pl || !pl.songs[i]) return;
      const my = ++token.current;
      if (remember && st.current.index !== null && st.current.index !== i) history.current.push(st.current.index);
      setIndex(i);
      setTime(0);
      setDuration(pl.songs[i].durationMs / 1000);
      setStatus("searching");
      clearStuck();
      const [ids] = await Promise.all([findIds(pl.songs[i]), ensurePlayer()]);
      if (my !== token.current) return;
      if (!ids.length) return skipMissing(i);
      attempt.current = { index: i, ids, i: 0 };
      player.current!.loadVideoById(ids[0]);
      // If the browser blocks autoplay, YouTube just sits there. Show Play instead of a spinner.
      stuckTimer.current = window.setTimeout(() => {
        if (my === token.current && st.current.status === "searching") setStatus("paused");
      }, 4000);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensurePlayer, findIds],
  );

  const skipMissing = (i: number) => {
    setMissing((m) => new Set(m).add(i));
    st.current.missing = new Set(st.current.missing).add(i);
    const n = nextIndex(i);
    if (n !== null) playAt(n, false);
    else setStatus("paused");
  };

  const onStateRef = useRef<(state: number) => void>(() => {});
  onStateRef.current = (state) => {
    // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
    if (state === 1) {
      clearStuck();
      setStatus("playing");
      const d = player.current?.getDuration();
      if (d) setDuration(d);
      // Warm the next search so the switch is instant.
      const n = nextIndex(st.current.index);
      const pl = st.current.playlist;
      if (n !== null && pl && !st.current.shuffle) findIds(pl.songs[n]);
    } else if (state === 2) setStatus("paused");
    else if (state === 3) setStatus((x) => (x === "searching" ? x : "buffering"));
    else if (state === 0) {
      const n = nextIndex(st.current.index);
      if (n !== null) playAt(n);
      else setStatus("paused");
    }
  };

  const onErrorRef = useRef<() => void>(() => {});
  onErrorRef.current = () => {
    const a = attempt.current;
    if (!a || a.index !== st.current.index) return;
    a.i += 1;
    if (a.i < a.ids.length) player.current?.loadVideoById(a.ids[a.i]);
    else skipMissing(a.index);
  };

  /* ── Controls ── */
  const toggle = useCallback(() => {
    const { index: i, status: stt, playlist: pl } = st.current;
    if (!pl) return;
    if (i === null) return void playAt(nextIndex(null) ?? 0);
    if (stt === "playing" || stt === "buffering") player.current?.pauseVideo();
    else if (stt === "searching") return;
    else player.current?.playVideo();
  }, [playAt, nextIndex]);

  const next = useCallback(() => {
    const n = nextIndex(st.current.index);
    if (n !== null) playAt(n);
  }, [nextIndex, playAt]);

  const prev = useCallback(() => {
    const t = player.current?.getCurrentTime?.() ?? 0;
    const i = st.current.index;
    if (i === null) return;
    if (t > 3) return player.current?.seekTo(0, true);
    const back = history.current.pop() ?? (i > 0 ? i - 1 : null);
    if (back !== null) playAt(back, false);
    else player.current?.seekTo(0, true);
  }, [playAt]);

  const seek = (sec: number) => {
    setTime(sec);
    player.current?.seekTo(sec, true);
  };

  /* ── Song covers: Spotify's public oEmbed, fetched by the browser, 4 at a time ── */
  const artWanted = useRef(new Set<string>());
  const artQueue = useRef<string[]>([]);
  const artBusy = useRef(0);
  const pumpArt = useRef<() => void>(() => {});
  pumpArt.current = () => {
    while (artBusy.current < 4 && artQueue.current.length) {
      const id = artQueue.current.shift()!;
      artBusy.current++;
      fetch(`https://open.spotify.com/oembed?url=spotify:track:${id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { thumbnail_url?: string } | null) => {
          if (d?.thumbnail_url) setArt((a) => ({ ...a, [id]: d.thumbnail_url! }));
        })
        .catch(() => {})
        .finally(() => {
          artBusy.current--;
          pumpArt.current();
        });
    }
  };
  const wantArt = useCallback((id?: string) => {
    if (!id || artWanted.current.has(id)) return;
    artWanted.current.add(id);
    artQueue.current.push(id);
    pumpArt.current();
  }, []);

  // Fetch covers for rows as they scroll into view.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !playlist) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          wantArt((e.target as HTMLElement).dataset.id);
          io.unobserve(e.target);
        }
      },
      { rootMargin: "400px 0px" },
    );
    list.querySelectorAll("li[data-id]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [playlist, wantArt]);

  /* ── Progress ticker ── */
  useEffect(() => {
    if (status !== "playing") return;
    const id = window.setInterval(() => {
      const t = player.current?.getCurrentTime();
      if (typeof t === "number") setTime(t);
    }, 250);
    return () => window.clearInterval(id);
  }, [status]);

  /* ── Load a playlist ── */
  const load = useCallback(
    async (raw: string) => {
      const value = raw.trim();
      if (!value) return;
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/playlist-player/playlist?url=${encodeURIComponent(value)}`);
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "Could not load that playlist.");
        const pl = d as Playlist;
        if (!pl.songs.length) throw new Error("This playlist is empty.");
        token.current++;
        player.current?.pauseVideo();
        history.current = [];
        setPlaylist(pl);
        st.current.playlist = pl;
        setIndex(null);
        setStatus("idle");
        setTime(0);
        setMissing(new Set());
        st.current.missing = new Set();
        setInput(`https://open.spotify.com/playlist/${pl.id}`);
        const url = new URL(window.location.href);
        url.searchParams.set("p", pl.id);
        window.history.replaceState(null, "", url);
        setTint(null);
        if (pl.cover) coverTint(pl.cover).then(setTint);
        // Warm up so the first tap on Play starts sound inside the tap.
        ensurePlayer();
        findIds(pl.songs[0]);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load that playlist.");
      } finally {
        setLoading(false);
      }
    },
    [ensurePlayer, findIds],
  );

  // A shared link (?p=<id>) opens straight to the list.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("p");
    if (p) load(p);
  }, [load]);

  /* ── Keyboard ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "Escape") setSheet(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, next, prev]);

  /* ── Lock screen / media keys, and the tab title ── */
  const song = playlist && index !== null ? playlist.songs[index] : null;
  const songArt = song ? art[song.id] : undefined;
  const nowCover = songArt ?? playlist?.cover ?? null;
  useEffect(() => wantArt(song?.id), [song, wantArt]);
  useEffect(() => {
    if (!song || !playlist) return;
    const prevTitle = document.title;
    document.title = `${song.title} · ${song.artist}`;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title,
        artist: song.artist,
        album: playlist.name,
        artwork: nowCover ? [{ src: nowCover, sizes: songArt ? "300x300" : "640x640", type: "image/jpeg" }] : [],
      });
    }
    return () => { document.title = prevTitle; };
  }, [song, playlist, nowCover, songArt]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => player.current?.playVideo());
    ms.setActionHandler("pause", () => player.current?.pauseVideo());
    ms.setActionHandler("nexttrack", next);
    ms.setActionHandler("previoustrack", prev);
  }, [next, prev]);

  const copyLink = async () => {
    if (!playlist) return;
    const url = `${window.location.origin}${window.location.pathname}?p=${playlist.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { /* clipboard blocked; nothing to do */ }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    load(input);
  };

  const playing = status === "playing" || status === "buffering";
  const busy = status === "searching";
  const pct = duration ? Math.min(100, (time / duration) * 100) : 0;
  const rootStyle = (tint ? { "--tint": tint } : {}) as CSSProperties;

  const deck = (big: boolean) => (
    <div className={`${s.deck} ${big ? s.deckBig : ""}`} data-on={playing || undefined} data-show={!!song || undefined}>
      <div className={s.vinylTrack} aria-hidden="true">
        <div className={s.vinyl}>
          <div className={s.label} />
        </div>
      </div>
      <div className={s.cover}>
        {nowCover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={nowCover} src={nowCover} alt="" className={s.fade} />
        ) : (
          <div className={s.coverBlank} />
        )}
      </div>
    </div>
  );

  const controls = (
    <>
      <div className={s.scrub}>
        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.5}
          value={Math.min(time, duration || 1)}
          onChange={(e) => seek(Number(e.target.value))}
          disabled={!song || busy}
          aria-label="Seek"
          style={{ "--p": `${pct}%` } as CSSProperties}
        />
        <div className={s.times}>
          <span>{fmt(time)}</span>
          <span>{fmt(duration)}</span>
        </div>
      </div>
      <div className={s.buttons}>
        <button
          type="button"
          className={s.icon}
          data-active={shuffle || undefined}
          onClick={() => setShuffle((x) => !x)}
          aria-pressed={shuffle}
          aria-label="Shuffle"
        >
          <ShuffleIcon size={20} weight="bold" />
        </button>
        <button type="button" className={s.icon} onClick={prev} disabled={!song} aria-label="Previous">
          <SkipBackIcon size={24} weight="fill" />
        </button>
        <button
          type="button"
          className={s.play}
          onClick={toggle}
          aria-label={playing ? "Pause" : "Play"}
          data-busy={busy || undefined}
        >
          {playing ? <PauseIcon size={28} weight="fill" /> : <PlayIcon size={28} weight="fill" />}
        </button>
        <button type="button" className={s.icon} onClick={next} disabled={!playlist} aria-label="Next">
          <SkipForwardIcon size={24} weight="fill" />
        </button>
        <button type="button" className={s.icon} onClick={copyLink} disabled={!playlist} aria-label="Copy link to this playlist">
          {copied ? <CheckIcon size={20} weight="bold" /> : <LinkIcon size={20} weight="bold" />}
        </button>
      </div>
    </>
  );

  const nowText = (
    <div className={s.now}>
      <p className={s.nowEyebrow}>
        {busy ? "Finding it on YouTube…" : song ? (playing ? "Now playing" : "Paused") : "Ready"}
      </p>
      <h2 className={s.nowTitle}>{song ? song.title : playlist?.name}</h2>
      <p className={s.nowArtist}>{song ? song.artist : `Press play to start`}</p>
    </div>
  );

  return (
    <div className={s.root} style={rootStyle} data-has-song={!!song || undefined}>
      <div className={s.ambient} aria-hidden="true" />

      <section className={`${s.top} ${playlist ? s.topSmall : ""}`}>
        {!playlist && (
          <>
            <p className={s.eyebrow}>Playlist player</p>
            <h1 className={s.h1}>
              Paste a Spotify playlist.
              <br />
              <span>Hear it right here.</span>
            </h1>
            <p className={s.sub}>
              Every song is found on YouTube and played as sound only. No account, no app, no video.
            </p>
          </>
        )}
        <form className={s.form} onSubmit={onSubmit}>
          <input
            className={s.input}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://open.spotify.com/playlist/…"
            aria-label="Spotify playlist link"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className={s.go} disabled={loading || !input.trim()} aria-label="Load playlist">
            {loading ? <span className={s.spin} /> : <ArrowRightIcon size={18} weight="bold" />}
          </button>
        </form>
        {error && <p className={s.error} role="alert">{error}</p>}
        {!playlist && (
          <div className={s.samples}>
            <span>Try</span>
            {SAMPLES.map((x) => (
              <button key={x.id} type="button" onClick={() => load(x.id)} disabled={loading}>
                {x.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {loading && !playlist && (
        <div className={s.skeleton} aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <div key={i} />)}
        </div>
      )}

      {playlist && (
        <div className={s.grid}>
          <aside className={s.side}>
            {deck(false)}
            {nowText}
            {controls}
          </aside>

          <section className={s.listWrap} aria-label="Songs">
            <header className={s.listHead}>
              <div>
                <h2>{playlist.name}</h2>
                <p>
                  {playlist.songs.length} songs
                  {playlist.owner ? ` · ${playlist.owner}` : ""}
                  {playlist.songs.length >= 100 ? " · first 100 only" : ""}
                </p>
              </div>
              <button type="button" className={s.playAll} onClick={() => playAt(shuffle ? nextIndex(null) ?? 0 : 0)}>
                <PlayIcon size={16} weight="fill" /> Play all
              </button>
            </header>
            <ol className={s.list} ref={listRef}>
              {playlist.songs.map((x, i) => {
                const current = i === index;
                return (
                  <li key={`${i}-${x.title}`} data-id={x.id || undefined}>
                    <button
                      type="button"
                      className={s.row}
                      data-current={current || undefined}
                      data-missing={missing.has(i) || undefined}
                      onClick={() => (current ? toggle() : playAt(i))}
                      aria-current={current ? "true" : undefined}
                    >
                      <span className={s.num}>
                        {current && playing ? (
                          <span className={s.bars} aria-label="Playing">
                            <i /><i /><i />
                          </span>
                        ) : current && busy ? (
                          <span className={s.spin} />
                        ) : (
                          String(i + 1).padStart(2, "0")
                        )}
                      </span>
                      <span className={s.art}>
                        {art[x.id] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={art[x.id]} alt="" loading="lazy" className={s.fade} />
                        )}
                      </span>
                      <span className={s.meta}>
                        <span className={s.title}>{x.title}</span>
                        <span className={s.artist}>
                          {missing.has(i) ? "Not found on YouTube" : x.artist}
                        </span>
                      </span>
                      <span className={s.dur}>{fmt(x.durationMs / 1000)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      )}

      {/* Phone: mini player at the bottom, opens a full sheet. */}
      {song && (
        <div className={s.mini}>
          <button type="button" className={s.miniOpen} onClick={() => setSheet(true)} aria-label="Open player">
            {nowCover && (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={nowCover} src={nowCover} alt="" className={s.fade} />
            )}
            <span className={s.meta}>
              <span className={s.title}>{song.title}</span>
              <span className={s.artist}>{busy ? "Finding it…" : song.artist}</span>
            </span>
          </button>
          <button type="button" className={s.miniBtn} onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            {busy ? <span className={s.spin} /> : playing ? <PauseIcon size={22} weight="fill" /> : <PlayIcon size={22} weight="fill" />}
          </button>
          <button type="button" className={s.miniBtn} onClick={next} aria-label="Next">
            <SkipForwardIcon size={22} weight="fill" />
          </button>
          <div className={s.miniBar} style={{ width: `${pct}%` }} />
        </div>
      )}

      {/* The sheet lives on <body> so it covers the site bar too. */}
      {mounted && createPortal(
      <div className={s.sheet} data-open={sheet || undefined} aria-hidden={!sheet} role="dialog" aria-label="Player" style={rootStyle}>
        <button type="button" className={s.sheetClose} onClick={() => setSheet(false)} aria-label="Close player" tabIndex={sheet ? 0 : -1}>
          <CaretDownIcon size={26} weight="bold" />
        </button>
        <p className={s.sheetFrom}>{playlist?.name}</p>
        {deck(true)}
        {nowText}
        {controls}
      </div>,
      document.body,
      )}

      {/* The real YouTube player. It plays the sound and stays out of sight. */}
      <div ref={hostRef} className={s.yt} aria-hidden="true" />
    </div>
  );
}

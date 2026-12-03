import { NextResponse } from "next/server";
import { findVideos } from "../../../lib/playlist";

export const runtime = "nodejs";

/**
 * GET ?q=<artist title>&d=<spotify seconds>&t=<spotify title> -> { ids: string[] }
 * d and t let it pick the same cut as Spotify, not a slowed or extended one.
 * Found songs are cached for a day; misses are not cached.
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim().slice(0, 200);
  if (!q) return NextResponse.json({ error: "Missing q." }, { status: 400 });
  const d = Number(sp.get("d"));
  const want = {
    seconds: Number.isFinite(d) && d > 0 ? d : undefined,
    title: (sp.get("t") ?? "").slice(0, 200),
  };
  const ids = (await findVideos(`${q} audio`, want).catch(() => [])).map((c) => c.id);
  if (!ids.length) return NextResponse.json({ error: "Not found on YouTube." }, { status: 404 });
  return NextResponse.json(
    { ids },
    { headers: { "cache-control": "public, s-maxage=86400, stale-while-revalidate=604800" } },
  );
}

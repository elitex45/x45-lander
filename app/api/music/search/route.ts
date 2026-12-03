import { NextResponse } from "next/server";
import { searchVideos } from "../../../lib/playlist";

export const runtime = "nodejs";

/** GET ?q=<words> -> { results: [{ id, title, seconds, channel }] } (YouTube videos) */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 120);
  if (q.length < 2) return NextResponse.json({ results: [] });
  const results = (await searchVideos(q)).slice(0, 20);
  // Empty pages are YouTube hiccups: never cache them.
  if (!results.length) return NextResponse.json({ results }, { status: 404 });
  return NextResponse.json(
    { results },
    { headers: { "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400" } },
  );
}

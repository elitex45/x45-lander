import { NextResponse } from "next/server";
import { fetchPlaylist, playlistId, PlaylistError } from "../../../lib/playlist";

export const runtime = "nodejs";

/** GET ?url=<spotify playlist link> -> { id, name, owner, cover, songs[] } */
export async function GET(req: Request) {
  const id = playlistId(new URL(req.url).searchParams.get("url") ?? "");
  if (!id) {
    return NextResponse.json({ error: "That is not a Spotify playlist link." }, { status: 400 });
  }
  try {
    const playlist = await fetchPlaylist(id);
    return NextResponse.json(playlist, {
      headers: { "cache-control": "public, s-maxage=600, stale-while-revalidate=3600" },
    });
  } catch (e) {
    const status = e instanceof PlaylistError ? e.status : 502;
    const error = e instanceof PlaylistError ? e.message : "Could not read this playlist.";
    return NextResponse.json({ error }, { status });
  }
}

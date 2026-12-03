import { NextResponse } from "next/server";
import { collectionRef, fetchCollection, PlaylistError } from "../../../lib/playlist";

export const runtime = "nodejs";

/** GET ?url=<spotify playlist or album link> -> { kind, id, name, owner, cover, songs[] } */
export async function GET(req: Request) {
  const ref = collectionRef(new URL(req.url).searchParams.get("url") ?? "");
  if (!ref) {
    return NextResponse.json({ error: "That is not a Spotify playlist or album link." }, { status: 400 });
  }
  try {
    const data = await fetchCollection(ref.kind, ref.id);
    return NextResponse.json(data, {
      headers: { "cache-control": "public, s-maxage=600, stale-while-revalidate=3600" },
    });
  } catch (e) {
    const status = e instanceof PlaylistError ? e.status : 502;
    const error = e instanceof PlaylistError ? e.message : "Could not read this link.";
    return NextResponse.json({ error }, { status });
  }
}

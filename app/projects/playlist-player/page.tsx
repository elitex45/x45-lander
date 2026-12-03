import type { Metadata } from "next";
import { toolBySlug, toolMetadata } from "../../lib/seo";
import { ToolSeo } from "../../components/ToolSeo";
import { PlayerApp } from "./PlayerApp";

export const metadata: Metadata = toolMetadata(toolBySlug("playlist-player")!, "/projects/playlist-player");

export default function PlaylistPlayerPage() {
  return (
    <>
      <PlayerApp />
      <ToolSeo slug="playlist-player" path="/projects/playlist-player" />
    </>
  );
}

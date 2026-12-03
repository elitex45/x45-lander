import type { Metadata } from "next";
import { ToolSeo } from "../components/ToolSeo";
import { toolBySlug, toolMetadata } from "../lib/seo";
import { MusicApp } from "./MusicApp";

export const metadata: Metadata = toolMetadata(toolBySlug("music")!, "/music");

export default function MusicPage() {
  return (
    <>
      <MusicApp />
      {/* The app fills the screen, so only the structured data, no visible FAQ. */}
      <ToolSeo slug="music" path="/music" faq={false} />
    </>
  );
}

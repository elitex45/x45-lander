import type { NextConfig } from "next";

const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com";
const POSTHOG_ASSETS = POSTHOG_HOST.replace(".i.posthog.com", "-assets.i.posthog.com");

const nextConfig: NextConfig = {
  async redirects() {
    return [
      // The old index page duplicated the home page; the tools live there now.
      { source: "/projects", destination: "/#tools", permanent: true },
      // The single-playlist player grew into x45 Music.
      { source: "/projects/playlist-player", destination: "/music", permanent: true },
      { source: "/tools/playlist-player", destination: "/tools/music", permanent: true },
      // On music.x45.in the app sits at the root.
      { source: "/music", has: [{ type: "host", value: "music\\..+" }], destination: "/", permanent: true },
    ];
  },
  async rewrites() {
    return {
      // music.x45.in/ shows the music app; the x45.in home page is untouched.
      beforeFiles: [{ source: "/", has: [{ type: "host", value: "music\\..+" }], destination: "/music" }],
      afterFiles: [
        // PostHog goes through this domain so blockers do not eat it.
        { source: "/ingest/static/:path*", destination: `${POSTHOG_ASSETS}/static/:path*` },
        { source: "/ingest/:path*", destination: `${POSTHOG_HOST}/:path*` },
      ],
      fallback: [],
    };
  },
  // PostHog endpoints end with a slash; do not redirect them.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;

/** A small, still picture of the playlist player: record, now playing, list. */
const ROWS = [
  ["01", "Midnight City", "M83"],
  ["02", "Dreams", "Fleetwood Mac"],
  ["03", "Redbone", "Childish Gambino"],
];

export function PlaylistPreview() {
  return (
    <div className="flex h-full items-center justify-center gap-6 px-6 py-8">
      <div className="relative h-28 w-28 flex-none">
        <div
          className="absolute inset-1 translate-x-[38%] rounded-full"
          style={{
            background:
              "radial-gradient(circle, var(--accent) 0 16%, #0b0b0c 16.5% 18%, transparent 18.5%), repeating-radial-gradient(circle, #121214 0 1.5px, #1c1c1f 1.5px 3px)",
          }}
        />
        <div
          className="relative h-full w-full rounded-xl shadow-lg"
          style={{ background: "linear-gradient(135deg, var(--accent), var(--accent-2))" }}
        />
      </div>
      <ul className="ml-8 w-44 space-y-1.5">
        {ROWS.map(([n, t, a], i) => (
          <li
            key={n}
            className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${i === 1 ? "bg-[var(--accent-dim)]" : ""}`}
          >
            <span className="w-5 font-mono text-[10px] text-[var(--muted)]">{n}</span>
            <span className="min-w-0">
              <span className={`block truncate text-[12px] font-medium ${i === 1 ? "text-[var(--accent)]" : ""}`}>{t}</span>
              <span className="block truncate text-[10px] text-[var(--muted)]">{a}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

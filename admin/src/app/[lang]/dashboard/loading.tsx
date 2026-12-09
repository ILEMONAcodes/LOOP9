/** Shown while a dashboard page streams in: mirrors the header, tile row and card grid so nothing jumps. */
export default function DashboardLoading() {
  return (
    <div className="space-y-7 animate-pulse" role="status" aria-busy="true">
      <div className="space-y-3">
        <div className="h-3 w-32 rounded bg-white/10" />
        <div className="h-8 w-56 max-w-full rounded-lg bg-white/10" />
      </div>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-24 rounded-2xl bg-white/[0.07]" />
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-5 sm:gap-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-44 rounded-2xl bg-white/[0.07]" />
        ))}
      </div>
    </div>
  );
}

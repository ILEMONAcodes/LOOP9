/** Shown while a dashboard page streams in: mirrors the header, tile row and card grid so nothing jumps. */
export default function DashboardLoading() {
  return (
    <div className="space-y-7 animate-pulse" role="status" aria-busy="true">
      <div className="h-36 sm:h-44 rounded-[28px] sm:rounded-[32px] bg-loop-navy-raised/70" />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 rounded-[24px] bg-white/[0.07]" />
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-5 sm:gap-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-44 rounded-[28px] bg-white/[0.07]" />
        ))}
      </div>
    </div>
  );
}

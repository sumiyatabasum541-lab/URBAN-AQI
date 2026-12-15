
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

/** Per-chart/card loading, empty and error states with retry (PRD 9.8). */
export function StateWrapper({
  loading,
  error,
  empty,
  height = 260,
  onRetry,
  emptyMessage = "No data for this period",
  children,
}: {
  loading?: boolean;
  error?: Error | null;
  empty?: boolean;
  height?: number | string;
  onRetry?: () => void;
  emptyMessage?: string;
  children: React.ReactNode;
}) {
  if (loading) {
    return (
      <div style={{ minHeight: height }} className="flex flex-col gap-3 p-4" aria-busy="true">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="flex-1 w-full" />
        <span className="sr-only">Loading…</span>
      </div>
    );
  }
  if (error) {
    return (
      <div style={{ minHeight: height }} className="flex flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="text-soft m-0">{error.message || "Something went wrong."}</p>
        {onRetry && (
          <button className="btn-ghost" onClick={() => onRetry()}>
            Try again
          </button>
        )}
      </div>
    );
  }
  if (empty) {
    return (
      <div style={{ minHeight: height }} className="flex flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="text-soft m-0">{emptyMessage}</p>
        {onRetry && (
          <button className="btn-ghost" onClick={() => onRetry()}>
            Try again
          </button>
        )}
      </div>
    );
  }
  return <>{children}</>;
}

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { LoadingSpinner } from "@/components/common/LoadingSpinner";
import { ErrorState } from "@/components/common/ErrorState";
import { cn } from "@/lib/utils";

export interface AsyncSectionProps {
  loading: boolean;
  error?: string | null;
  /** Whether data from a previous (or current) request is available to show. */
  hasData: boolean;
  onRetry?: () => void;
  loadingLabel?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Renders the data area of a dashboard:
 * - first load: centered spinner
 * - failed with nothing to show: error state with retry
 * - refreshing (e.g. filter change): keeps the current content, dimmed,
 *   with a small spinner, so the layout doesn't jump.
 */
export function AsyncSection({
  loading,
  error,
  hasData,
  onRetry,
  loadingLabel,
  children,
  className,
}: AsyncSectionProps) {
  if (!hasData) {
    if (loading) return <LoadingSpinner label={loadingLabel} />;
    if (error) return <ErrorState message={error} onRetry={onRetry} />;
  }

  return (
    <div className={cn("relative", className)} aria-busy={loading}>
      {loading && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm">
            <Loader2 className="size-3.5 animate-spin text-sky-600" aria-hidden="true" />
            Updating…
          </span>
        </div>
      )}
      <div
        className={cn(
          "space-y-6 transition-opacity duration-150",
          loading && "pointer-events-none opacity-50"
        )}
      >
        {children}
      </div>
    </div>
  );
}

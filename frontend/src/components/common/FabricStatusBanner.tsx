import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface FabricStatusBannerProps {
  status?: string;
  isStale?: boolean;
  onRefresh?: () => void;
}

/**
 * Shown only when something needs the user's attention: the data source is
 * unreachable or the data being displayed is stale. Normal cached responses
 * are an implementation detail and show nothing.
 */
export function FabricStatusBanner({ status, isStale, onRefresh }: FabricStatusBannerProps) {
  const normStatus = (status || "").toUpperCase();
  const isUnavailable = ["UNAVAILABLE", "OFFLINE", "ERROR"].includes(normStatus);
  const isDegraded = isStale || ["STALE", "FALLBACK"].includes(normStatus);

  if (!isUnavailable && !isDegraded) return null;

  const message = isUnavailable
    ? "The weather data source is currently unreachable. Figures may be missing until the connection is restored."
    : "Showing the most recent saved data while the live data source is unavailable.";

  return (
    <div
      role="alert"
      className={`flex flex-col gap-3 rounded-xl border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between ${
        isUnavailable
          ? "border-rose-200 bg-rose-50 text-rose-900"
          : "border-amber-200 bg-amber-50 text-amber-900"
      }`}
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle
          className={`size-4 shrink-0 ${isUnavailable ? "text-rose-600" : "text-amber-600"}`}
        />
        <span className="text-xs">{message}</span>
      </div>
      {onRefresh && (
        <Button variant="outline" size="sm" onClick={onRefresh} className="h-8 shrink-0 gap-1.5 bg-white text-xs">
          <RefreshCw className="size-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}

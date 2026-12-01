import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export interface LoadingSpinnerProps {
  label?: string;
  className?: string;
  /** Minimum height of the loading area. */
  minHeight?: number;
}

export function LoadingSpinner({
  label = "Loading weather data…",
  className,
  minHeight = 320,
}: LoadingSpinnerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex w-full flex-col items-center justify-center gap-3", className)}
      style={{ minHeight }}
    >
      <Loader2 className="size-8 animate-spin text-sky-600" aria-hidden="true" />
      <span className="text-sm font-medium text-slate-500">{label}</span>
    </div>
  );
}

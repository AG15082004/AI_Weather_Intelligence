import { useEffect, useMemo, useState } from "react";
import { format, isValid, parseISO } from "date-fns";
import {
  Cloud,
  CloudRain,
  Clock,
  Droplets,
  Gauge,
  LayoutGrid,
  List,
  Search,
  Sun,
  Thermometer,
  Wind,
  Calendar,
  RefreshCw,
} from "lucide-react";
import { getCurrentWeather } from "@/api/endpoints";
import { useApi } from "@/hooks/useApi";
import { getIstTodayStr, getPresetDateRange } from "@/lib/dateUtils";
import { canonicalDistrictName, isSameDistrict } from "@/lib/districts";
import { DistrictFilter } from "@/components/common/DistrictFilter";
import { AsyncSection } from "@/components/common/AsyncSection";
import { EmptyState } from "@/components/common/EmptyState";
import { FabricStatusBanner } from "@/components/common/FabricStatusBanner";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { CurrentWeather as CurrentWeatherType } from "@/types";

function ConditionIcon({ condition }: { condition: string }) {
  const c = condition.toLowerCase();
  if (c.includes("rain") || c.includes("shower") || c.includes("drizzle")) {
    return <CloudRain className="size-5 text-blue-600" />;
  }
  if (c.includes("cloud") || c.includes("overcast")) {
    return <Cloud className="size-5 text-slate-500" />;
  }
  return <Sun className="size-5 text-amber-500" />;
}

function formatUpdated(raw: string): string {
  const parsed = parseISO(raw);
  if (isValid(parsed)) {
    return format(parsed, "MMM dd, HH:mm");
  }
  return raw;
}

const TABLE_COLUMNS: DataTableColumn<CurrentWeatherType>[] = [
  { key: "district", header: "District" },
  {
    key: "condition",
    header: "Condition",
    render: (v) => <span className="font-medium text-slate-800">{String(v)}</span>,
  },
  {
    key: "temperature",
    header: "Temp (°C)",
    align: "right",
    render: (v) => (
      <span className="font-semibold text-amber-600">{Number(v).toFixed(1)}°C</span>
    ),
  },
  {
    key: "feels_like",
    header: "Feels Like",
    align: "right",
    render: (v) => `${Number(v).toFixed(1)}°C`,
  },
  {
    key: "humidity",
    header: "Humidity",
    align: "right",
    render: (v) => `${Number(v).toFixed(0)}%`,
  },
  {
    key: "wind_speed",
    header: "Wind",
    align: "right",
    render: (v, row) => `${Number(v).toFixed(0)} km/h ${row.wind_direction || ""}`,
  },
  {
    key: "pressure",
    header: "Pressure",
    align: "right",
    render: (v) => `${Number(v).toFixed(0)} hPa`,
  },
  {
    key: "precipitation_mm",
    header: "Rain (mm)",
    align: "right",
    render: (v) => (
      <span className="font-semibold text-blue-600">
        {v != null ? `${Number(v).toFixed(2)} mm` : "0.00 mm"}
      </span>
    ),
  },
  {
    key: "last_updated",
    header: "Observation Time",
    align: "right",
    render: (v) => (
      <span className="text-xs text-slate-500">{formatUpdated(String(v))}</span>
    ),
  },
];

export function CurrentWeather() {
  const todayIst = getIstTodayStr();
  const yesterdayIst = getPresetDateRange("yesterday").startDate;

  // Default to "" ("All" / latest real-time observations across all 38 districts)
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [district, setDistrict] = useState("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");

  const isAll = !selectedDate;
  const isToday = selectedDate === todayIst;
  const isYesterday = selectedDate === yesterdayIst;

  const apiParams = useMemo(() => {
    const p: { district?: string; date?: string } = {};
    if (district !== "all") p.district = district;
    if (selectedDate) p.date = selectedDate;
    return p;
  }, [district, selectedDate]);

  const { data: response, loading, error, refetch } = useApi(
    getCurrentWeather,
    apiParams,
    { pollIntervalMs: 30000 }
  );

  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());

  useEffect(() => {
    if (response) {
      setLastRefreshedAt(new Date());
    }
  }, [response]);

  const handleManualRefresh = async () => {
    await refetch();
    setLastRefreshedAt(new Date());
  };

  const activeCards: CurrentWeatherType[] = useMemo(() => {
    const source = response?.data ?? [];

    return source.filter((item) => {
      if (district !== "all" && !isSameDistrict(item.district, district)) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const dLower = item.district.toLowerCase();
        const canon = canonicalDistrictName(item.district).toLowerCase();
        const matches =
          dLower.includes(q) ||
          canon.includes(q) ||
          (item.district === "Kancheepuram" && (q.includes("kanchi") || "kanchipuram".includes(q))) ||
          (item.district === "Kanniyakumari" && (q.includes("kanya") || "kanyakumari".includes(q)));
        if (!matches) return false;
      }
      return true;
    });
  }, [response?.data, district, search]);

  const windowLabel = isAll ? "Latest" : isToday ? "Today" : isYesterday ? "Yesterday" : selectedDate;

  return (
    <div className="space-y-5">
      {/* Day Mode Selector Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">Observation Window:</span>
            <div className="flex rounded-md bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setSelectedDate("")}
                className={cn(
                  "rounded px-3 py-1.5 text-xs font-semibold transition-colors",
                  isAll
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                All (Latest Snapshot)
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(todayIst)}
                className={cn(
                  "rounded px-3 py-1.5 text-xs font-semibold transition-colors",
                  isToday
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(yesterdayIst)}
                className={cn(
                  "rounded px-3 py-1.5 text-xs font-semibold transition-colors",
                  isYesterday
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                Yesterday
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="flex items-center gap-1.5 text-xs text-slate-500">
              <Clock className="size-3.5 text-slate-400" />
              Updated:{" "}
              <span className="font-semibold text-slate-800">
                {format(lastRefreshedAt, "hh:mm:ss a")}
              </span>
            </span>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleManualRefresh()}
              disabled={loading}
              className="h-8 gap-1.5 px-2.5 text-xs font-medium text-slate-700 hover:text-slate-900"
              title="Refresh weather data"
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin text-sky-600")} />
              <span>{loading ? "Refreshing..." : "Refresh"}</span>
            </Button>

            <div className="flex items-center gap-2">
              <Calendar className="size-4 text-slate-400" />
              <label htmlFor="custom-date-picker" className="text-xs text-slate-500">
                Specific Date:
              </label>
              <Input
                id="custom-date-picker"
                type="date"
                max={todayIst}
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-8 w-36 bg-white text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Filter and View Toggle */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search district weather..."
            className="bg-white pl-8"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DistrictFilter value={district} onChange={setDistrict} />
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <Button
              type="button"
              variant={viewMode === "cards" ? "default" : "ghost"}
              size="sm"
              onClick={() => setViewMode("cards")}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              <LayoutGrid className="size-3.5" />
              Cards
            </Button>
            <Button
              type="button"
              variant={viewMode === "table" ? "default" : "ghost"}
              size="sm"
              onClick={() => setViewMode("table")}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              <List className="size-3.5" />
              Table
            </Button>
          </div>
        </div>
      </div>

      <FabricStatusBanner
        status={response?.data_status || response?.status}
        isStale={response?.is_stale}
        onRefresh={() => void refetch()}
      />

      <AsyncSection
        loading={loading}
        error={error}
        hasData={Boolean(response)}
        onRetry={() => void refetch()}
      >
      {activeCards.length === 0 ? (
        <EmptyState
          icon={Sun}
          title={`No observations for ${windowLabel.toLowerCase()}`}
          message="No district observations were recorded for this date. Try the latest snapshot or another date."
          actionLabel="Show latest snapshot"
          onAction={() => {
            setSelectedDate("");
            setSearch("");
          }}
        />
      ) : viewMode === "table" ? (
        <Card className="bg-white shadow-xs">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base font-semibold text-slate-900">
              Observations — {windowLabel} ({activeCards.length} districts)
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <DataTable
              data={activeCards}
              columns={TABLE_COLUMNS}
              searchPlaceholder="Filter current weather observations..."
            />
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {activeCards.map((item) => (
            <Card
              key={item.district}
              className="bg-white shadow-xs transition-shadow hover:shadow-md"
            >
              <CardHeader className="border-b border-slate-100 pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base font-semibold text-slate-900">
                      {item.district}
                    </CardTitle>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {item.condition}
                    </p>
                  </div>
                  <div className="flex size-9 items-center justify-center rounded-lg bg-slate-50 ring-1 ring-slate-200/70">
                    <ConditionIcon condition={item.condition} />
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 pt-3">
                <div className="flex items-baseline justify-between">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-bold tracking-tight text-slate-900">
                      {item.temperature.toFixed(1)}°
                    </span>
                    <span className="text-sm font-medium text-slate-500">C</span>
                  </div>
                  <Badge variant="secondary" className="gap-1 text-xs">
                    <Thermometer className="size-3 text-amber-500" />
                    Feels {item.feels_like.toFixed(1)}°C
                  </Badge>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1 text-slate-500">
                      <Droplets className="size-3 text-blue-500" />
                      Humidity
                    </span>
                    <span className="font-semibold text-slate-800">
                      {item.humidity}%
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1 text-slate-500">
                      <Wind className="size-3 text-emerald-500" />
                      Wind
                    </span>
                    <span className="font-semibold text-slate-800">
                      {item.wind_speed.toFixed(0)} km/h {item.wind_direction}
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1 text-slate-500">
                      <CloudRain className="size-3 text-sky-500" />
                      Rainfall
                    </span>
                    <span className="font-semibold text-slate-800">
                      {item.precipitation_mm != null ? `${item.precipitation_mm.toFixed(2)} mm` : "0.0 mm"}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <div className="flex items-center gap-1">
                    <Gauge className="size-3 text-slate-400" />
                    <span>{item.pressure} hPa</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Clock className="size-3" />
                    <span>{formatUpdated(item.last_updated)}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      </AsyncSection>
    </div>
  );
}

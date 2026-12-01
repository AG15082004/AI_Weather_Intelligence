import { useEffect, useMemo, useState } from "react";
import { format, isValid, parseISO } from "date-fns";
import {
  Clock,
  Cloud,
  CloudRain,
  Droplets,
  Flame,
  LayoutGrid,
  List,
  MapPin,
  RefreshCw,
  Search,
  Snowflake,
  Sun,
  Thermometer,
} from "lucide-react";
import { getOverview } from "@/api/endpoints";
import { useApi } from "@/hooks/useApi";
import { KPICard } from "@/components/common/KPICard";
import { ChartCard } from "@/components/common/ChartCard";
import { DateRangeFilter } from "@/components/filters/DateRangeFilter";
import { DistrictFilter } from "@/components/common/DistrictFilter";
import { PeriodComparisonPanel } from "@/components/common/PeriodComparisonPanel";
import { AsyncSection } from "@/components/common/AsyncSection";
import { EmptyState } from "@/components/common/EmptyState";
import { FabricStatusBanner } from "@/components/common/FabricStatusBanner";
import { TemperatureChart } from "@/components/charts/TemperatureChart";
import { RainfallChart } from "@/components/charts/RainfallChart";
import { ComparisonChart } from "@/components/charts/ComparisonChart";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getIstTodayStr } from "@/lib/dateUtils";
import { canonicalDistrictName, isSameDistrict } from "@/lib/districts";
import { cn } from "@/lib/utils";
import type { CurrentWeather, DateRangeParams } from "@/types";

const fmt = (val: number | null | undefined, unit: string, digits = 1) =>
  val != null ? `${val.toFixed(digits)}${unit}` : "—";

function formatObservationTime(raw: string | undefined): string {
  if (!raw) return "—";
  if (raw.includes("..")) {
    const parts = raw.split("..").map((s) => s.trim());
    if (parts.length === 2) {
      const ps = parseISO(parts[0]);
      const pe = parseISO(parts[1]);
      if (isValid(ps) && isValid(pe)) {
        return `${format(ps, "MMM dd")} – ${format(pe, "MMM dd")}`;
      }
      return `${parts[0]} – ${parts[1]}`;
    }
  }
  if (raw.includes(" ") || raw.includes("T")) {
    const parts = raw.split(/[ T]/);
    if (parts.length >= 2 && parts[1].includes(":")) {
      const timeStr = parts[1].slice(0, 5);
      const parsedDate = parseISO(parts[0]);
      if (isValid(parsedDate)) {
        return `${format(parsedDate, "MMM dd")}, ${timeStr}`;
      }
      return `${parts[0]}, ${timeStr}`;
    }
  }
  const parsed = parseISO(raw);
  if (isValid(parsed)) {
    return format(parsed, "MMM dd");
  }
  return raw;
}

function WeatherIcon({ condition }: { condition: string }) {
  const c = condition.toLowerCase();
  if (c.includes("rain") || c.includes("shower") || c.includes("drizzle")) {
    return <CloudRain className="size-4.5 text-blue-600 shrink-0" />;
  }
  if (c.includes("cloud") || c.includes("overcast")) {
    return <Cloud className="size-4.5 text-slate-500 shrink-0" />;
  }
  return <Sun className="size-4.5 text-amber-500 shrink-0" />;
}

export function WeatherOverview() {
  const todayIst = getIstTodayStr();

  // Date filter defaults to Today in Asia/Kolkata (IST)
  const [startDate, setStartDate] = useState(todayIst);
  const [endDate, setEndDate] = useState(todayIst);
  const [selectedDistrict, setSelectedDistrict] = useState("all");
  const [isComparisonOpen, setIsComparisonOpen] = useState(false);
  const [latestSearch, setLatestSearch] = useState("");
  const [latestViewMode, setLatestViewMode] = useState<"table" | "cards">("table");
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());

  const params: DateRangeParams = useMemo(
    () => ({
      start_date: startDate || undefined,
      end_date: endDate || undefined,
      district: selectedDistrict !== "all" ? selectedDistrict : undefined,
    }),
    [startDate, endDate, selectedDistrict]
  );

  // Background polling every 30s to detect new 3-hour Lakehouse batch arrivals
  const { data: response, loading, error, refetch } = useApi(getOverview, params, {
    pollIntervalMs: 30000,
  });

  // Track live client refresh time whenever data arrives
  useEffect(() => {
    if (response) {
      setLastRefreshedAt(new Date());
    }
  }, [response]);

  const handleManualRefresh = async () => {
    await refetch();
    setLastRefreshedAt(new Date());
  };

  const overview = response?.data;
  const rainfallQuality = overview?.rainfall_quality;
  const districtComparison = useMemo(
    () => overview?.district_comparison ?? [],
    [overview?.district_comparison]
  );

  const filteredComparison = useMemo(() => {
    if (selectedDistrict === "all") return districtComparison;
    return districtComparison.filter((d) => isSameDistrict(d.district, selectedDistrict));
  }, [districtComparison, selectedDistrict]);

  // Filtered latest district records
  const latestRecords = useMemo(() => {
    const records = overview?.latest_records ?? [];
    return records.filter((item) => {
      if (selectedDistrict !== "all" && !isSameDistrict(item.district, selectedDistrict)) {
        return false;
      }
      if (latestSearch.trim()) {
        const q = latestSearch.trim().toLowerCase();
        const dLower = item.district.toLowerCase();
        const canon = canonicalDistrictName(item.district).toLowerCase();
        const matches =
          dLower.includes(q) ||
          canon.includes(q) ||
          (item.district === "Kancheepuram" && (q.includes("kanchi") || "kanchipuram".includes(q))) ||
          (item.district === "Kanniyakumari" && (q.includes("kanya") || "kanyakumari".includes(q))) ||
          (item.condition && item.condition.toLowerCase().includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [overview?.latest_records, selectedDistrict, latestSearch]);

  // Extremes highlights
  const extremes = useMemo(() => {
    if (selectedDistrict !== "all") {
      const row = filteredComparison[0];
      const dRecord =
        latestRecords.find((r) => isSameDistrict(r.district, selectedDistrict)) ||
        latestRecords[0];
      const distName = row?.district || dRecord?.district || selectedDistrict;
      const maxT = row?.max_temp ?? dRecord?.temperature ?? overview?.max_temperature;
      const minT = row?.min_temp ?? dRecord?.feels_like ?? overview?.min_temperature;
      const rain =
        row?.total_rainfall ?? dRecord?.precipitation_mm ?? overview?.total_rainfall ?? 0;
      const hum = row?.avg_humidity ?? dRecord?.humidity ?? overview?.avg_humidity;

      return {
        hottest: {
          district: distName,
          val: maxT != null ? `${maxT.toFixed(1)}°C` : "—",
        },
        coolest: {
          district: distName,
          val: minT != null ? `${minT.toFixed(1)}°C` : "—",
        },
        wettest: {
          district: distName,
          val: `${rain.toFixed(1)} mm`,
        },
        humid: {
          district: distName,
          val: hum != null ? `${hum.toFixed(0)}%` : "—",
        },
      };
    }

    if (overview?.latest_summary) {
      const s = overview.latest_summary;
      return {
        hottest: {
          district: s.hottest_district ?? "—",
          val: `${s.hottest_temperature?.toFixed(1) ?? s.max_temperature?.toFixed(1) ?? "—"}°C`,
        },
        coolest: {
          district: s.coolest_district ?? "—",
          val: `${s.coolest_temperature?.toFixed(1) ?? s.min_temperature?.toFixed(1) ?? "—"}°C`,
        },
        wettest: {
          district: s.wettest_district ?? (s.total_rainfall === 0 ? "Tamil Nadu" : "—"),
          val: `${(s.wettest_rainfall ?? 0).toFixed(1)} mm`,
        },
        humid: {
          district: s.humid_district ?? "—",
          val: `${s.humid_percentage?.toFixed(0) ?? s.avg_humidity?.toFixed(0) ?? "—"}%`,
        },
      };
    }

    const rows = districtComparison.filter((d) => d.avg_temp != null);
    if (!rows.length) return null;
    const by = (fn: (a: (typeof rows)[number], b: (typeof rows)[number]) => number) =>
      [...rows].sort(fn)[0];

    const hottest = by((a, b) => b.max_temp - a.max_temp);
    const coolest = by((a, b) => a.min_temp - b.min_temp);
    const wettest = by((a, b) => (b.total_rainfall ?? -1) - (a.total_rainfall ?? -1));
    const humid = by((a, b) => b.avg_humidity - a.avg_humidity);

    return {
      hottest: { district: hottest.district, val: `${hottest.max_temp.toFixed(1)}°C` },
      coolest: { district: coolest.district, val: `${coolest.min_temp.toFixed(1)}°C` },
      wettest: {
        district: wettest.district,
        val: `${(wettest.total_rainfall ?? 0).toFixed(1)} mm`,
      },
      humid: { district: humid.district, val: `${humid.avg_humidity.toFixed(0)}%` },
    };
  }, [
    districtComparison,
    filteredComparison,
    latestRecords,
    overview?.latest_summary,
    overview?.max_temperature,
    overview?.min_temperature,
    overview?.total_rainfall,
    overview?.avg_humidity,
    selectedDistrict,
  ]);

  const hasChartData =
    Boolean(overview?.temperature_trend?.length) ||
    Boolean(overview?.rainfall_trend?.length) ||
    districtComparison.length > 0;

  const isToday = Boolean(startDate && endDate && startDate === todayIst && endDate === todayIst);
  const isSingleDay = Boolean(startDate && endDate && startDate === endDate);

  const tableTitle = isToday
    ? "District Weather Observations"
    : isSingleDay
    ? `District Weather Observations — ${formatObservationTime(startDate)}`
    : `District Weather Summary — ${formatObservationTime(startDate)} to ${formatObservationTime(endDate)}`;

  const tableSubtitle = isToday
    ? (overview?.latest_observation ? `Latest batch: ${overview.latest_observation} IST across Tamil Nadu districts` : "Current conditions across Tamil Nadu districts")
    : isSingleDay
    ? `Recorded observations across Tamil Nadu districts on ${formatObservationTime(startDate)}`
    : `Aggregated weather metrics across Tamil Nadu districts for ${formatObservationTime(startDate)} to ${formatObservationTime(endDate)}`;

  const tableColumns = useMemo<DataTableColumn<CurrentWeather>[]>(() => [
    {
      key: "district",
      header: "District",
      sortable: true,
      render: (v) => <span className="font-semibold text-slate-900">{String(v)}</span>,
    },
    {
      key: "condition",
      header: "Condition",
      sortable: true,
      render: (v) => {
        const condition = String(v || "Clear");
        return (
          <div className="flex items-center gap-2">
            <WeatherIcon condition={condition} />
            <span className="font-medium text-slate-700">{condition}</span>
          </div>
        );
      },
    },
    {
      key: "temperature",
      header: isSingleDay ? "Temp (°C)" : "Avg Temp (°C)",
      sortable: true,
      align: "right",
      render: (v) => (
        <span className="font-semibold text-amber-600">
          {v != null ? `${Number(v).toFixed(1)}°C` : "—"}
        </span>
      ),
    },
    {
      key: "feels_like",
      header: isSingleDay ? "Feels Like" : "Max Temp",
      sortable: true,
      align: "right",
      render: (v) => (v != null ? `${Number(v).toFixed(1)}°C` : "—"),
    },
    {
      key: "humidity",
      header: "Humidity",
      sortable: true,
      align: "right",
      render: (v) => (v != null ? `${Number(v).toFixed(0)}%` : "—"),
    },
    {
      key: "wind_speed",
      header: "Wind",
      sortable: true,
      align: "right",
      render: (v, row) =>
        v != null ? `${Number(v).toFixed(0)} km/h ${row.wind_direction || ""}` : "—",
    },
    {
      key: "pressure",
      header: "Pressure",
      sortable: true,
      align: "right",
      render: (v) => (v != null ? `${Number(v).toFixed(0)} hPa` : "—"),
    },
    {
      key: "precipitation_mm",
      header: isSingleDay ? "Rain (mm)" : "Total Rain (mm)",
      sortable: true,
      align: "right",
      render: (v) => (
        <span className={cn("font-semibold", Number(v) > 0 ? "text-blue-600" : "text-slate-500")}>
          {v != null ? `${Number(v).toFixed(2)} mm` : "0.00 mm"}
        </span>
      ),
    },
    {
      key: "last_updated",
      header: isSingleDay ? "Observed" : "Period",
      sortable: true,
      align: "right",
      render: (v) => (
        <span className="text-xs text-slate-500">{formatObservationTime(String(v))}</span>
      ),
    },
  ], [isSingleDay]);

  return (
    <div className="space-y-6">
      {/* Top Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DistrictFilter value={selectedDistrict} onChange={setSelectedDistrict} />

          {/* Refresh controls with accurate real-time timestamp */}
          <div className="flex items-center gap-2.5">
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
          </div>
        </div>

        <DateRangeFilter
          startDate={startDate}
          endDate={endDate}
          onApply={(start, end) => {
            setStartDate(start);
            setEndDate(end);
          }}
          onReset={() => {
            setStartDate(todayIst);
            setEndDate(todayIst);
            setSelectedDistrict("all");
          }}
          showComparisonToggle
          isComparisonActive={isComparisonOpen}
          onToggleComparison={() => setIsComparisonOpen((prev) => !prev)}
        />
      </div>

      {isComparisonOpen && <PeriodComparisonPanel onClose={() => setIsComparisonOpen(false)} />}

      <FabricStatusBanner
        status={response?.data_status || response?.status}
        isStale={response?.is_stale}
        onRefresh={() => void handleManualRefresh()}
      />

      <AsyncSection
        loading={loading}
        error={error}
        hasData={Boolean(response)}
        onRetry={() => void handleManualRefresh()}
      >
        {/* KPI Cards */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <KPICard
            title="Districts Covered"
            value={overview?.districts_covered ?? 38}
            subtitle={selectedDistrict !== "all" ? selectedDistrict : "Reporting in range"}
            icon={MapPin}
            accent="blue"
          />
          <KPICard
            title="Avg Temperature"
            value={fmt(overview?.avg_temperature, "°C")}
            subtitle={selectedDistrict !== "all" ? `${selectedDistrict} mean` : "Statewide mean"}
            icon={Thermometer}
            accent="amber"
          />
          <KPICard
            title="Max Temperature"
            value={fmt(overview?.max_temperature, "°C")}
            subtitle={
              selectedDistrict !== "all"
                ? `${selectedDistrict} peak`
                : overview?.latest_summary?.hottest_district
                ? `Peak (${overview.latest_summary.hottest_district})`
                : "Peak recorded"
            }
            icon={Flame}
            accent="rose"
          />
          <KPICard
            title="Min Temperature"
            value={fmt(overview?.min_temperature, "°C")}
            subtitle={
              selectedDistrict !== "all"
                ? `${selectedDistrict} low`
                : overview?.latest_summary?.coolest_district
                ? `Lowest (${overview.latest_summary.coolest_district})`
                : "Lowest recorded"
            }
            icon={Snowflake}
            accent="cyan"
          />
          <KPICard
            title="Total Rainfall"
            value={fmt(overview?.total_rainfall, " mm")}
            subtitle={
              selectedDistrict !== "all"
                ? `${selectedDistrict} rainfall`
                : rainfallQuality && rainfallQuality.measured_days > 0
                ? `${rainfallQuality.positive_rainfall_days} rainy of ${rainfallQuality.measured_days} measured days`
                : "Precipitation recorded"
            }
            icon={CloudRain}
            accent="indigo"
          />
          <KPICard
            title="Avg Humidity"
            value={fmt(overview?.avg_humidity, "%")}
            subtitle={selectedDistrict !== "all" ? `${selectedDistrict} humidity` : "Relative humidity"}
            icon={Droplets}
            accent="emerald"
          />
        </div>

        {/* Highlights */}
        {extremes && (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <Highlight
              icon={Flame}
              tone="rose"
              label={
                selectedDistrict !== "all"
                  ? isSingleDay
                    ? "Current Temp"
                    : "Max Temperature"
                  : isSingleDay
                  ? "Hottest District"
                  : "Peak Temp District"
              }
              district={extremes.hottest.district}
              value={extremes.hottest.val}
            />
            <Highlight
              icon={Snowflake}
              tone="cyan"
              label={
                selectedDistrict !== "all"
                  ? isSingleDay
                    ? "Feels Like"
                    : "Min Temperature"
                  : isSingleDay
                  ? "Coolest District"
                  : "Lowest Temp District"
              }
              district={extremes.coolest.district}
              value={extremes.coolest.val}
            />
            <Highlight
              icon={CloudRain}
              tone="blue"
              label={
                selectedDistrict !== "all"
                  ? isSingleDay
                    ? "Rainfall"
                    : "Total Rainfall"
                  : isSingleDay
                  ? "Highest Rainfall"
                  : "Highest Total Rain"
              }
              district={extremes.wettest.district}
              value={extremes.wettest.val}
            />
            <Highlight
              icon={Droplets}
              tone="emerald"
              label={
                selectedDistrict !== "all"
                  ? isSingleDay
                    ? "Humidity"
                    : "Average Humidity"
                  : isSingleDay
                  ? "Most Humid District"
                  : "Highest Humidity"
              }
              district={extremes.humid.district}
              value={extremes.humid.val}
            />
          </div>
        )}

        {/* District Weather Observations Section */}
        {overview?.latest_records && overview.latest_records.length > 0 && (
          <Card className="border border-slate-200 bg-white shadow-xs">
            <CardHeader className="flex flex-col gap-3 border-b border-slate-100 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  {tableTitle}
                </CardTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  {tableSubtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={latestSearch}
                    onChange={(e) => setLatestSearch(e.target.value)}
                    placeholder="Search district or condition..."
                    className="h-8 bg-white pl-8 text-xs"
                  />
                </div>

                <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  <Button
                    type="button"
                    variant={latestViewMode === "table" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setLatestViewMode("table")}
                    className="h-7 gap-1 px-2.5 text-xs"
                  >
                    <List className="size-3.5" />
                    Table
                  </Button>
                  <Button
                    type="button"
                    variant={latestViewMode === "cards" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setLatestViewMode("cards")}
                    className="h-7 gap-1 px-2.5 text-xs"
                  >
                    <LayoutGrid className="size-3.5" />
                    Cards
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-4">
              {latestRecords.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  No districts match the filter &ldquo;{latestSearch || selectedDistrict}&rdquo;.
                </div>
              ) : latestViewMode === "table" ? (
                <DataTable
                  data={latestRecords}
                  columns={tableColumns}
                  searchable={false}
                  maxHeightClassName="max-h-[460px]"
                />
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                  {latestRecords.map((item) => (
                    <div
                      key={item.district}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 transition-shadow hover:shadow-xs"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <h4 className="font-bold text-slate-900">{item.district}</h4>
                          <span className="text-[11px] text-slate-500">
                            {formatObservationTime(item.last_updated)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-700 shadow-2xs">
                          <WeatherIcon condition={item.condition} />
                          <span>{item.condition}</span>
                        </div>
                      </div>

                      <div className="mt-3 flex items-baseline justify-between border-t border-slate-100 pt-2.5">
                        <div>
                          <span className="text-2xl font-black text-amber-600">
                            {item.temperature.toFixed(1)}°
                          </span>
                          <span className="text-xs text-slate-500 ml-1">
                            {isSingleDay ? `feels ${item.feels_like.toFixed(1)}°` : `max ${item.feels_like.toFixed(1)}°`}
                          </span>
                        </div>
                        <div className="text-right text-xs text-slate-600">
                          <div>
                            <span className="font-semibold text-slate-900">{item.humidity}%</span> hum
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.wind_speed.toFixed(0)} km/h {item.wind_direction || ""}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Charts Section: filtered by date and district */}
        {!hasChartData ? (
          <EmptyState
            title="No observations for this selection"
            message="There are no weather records for the selected filters. Try adjusting the date range or district."
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <ChartCard
                title={selectedDistrict !== "all" ? `${selectedDistrict} Temperature Trend` : "Temperature Trend"}
                subtitle={isSingleDay ? "3-hour observation readings (°C)" : "Daily maximum, average and minimum (°C)"}
              >
                <TemperatureChart data={overview?.temperature_trend ?? []} />
              </ChartCard>
              <ChartCard
                title={selectedDistrict !== "all" ? `${selectedDistrict} Rainfall Trend` : "Rainfall Trend"}
                subtitle={isSingleDay ? "3-hour observation precipitation (mm)" : "Daily precipitation (mm)"}
              >
                <RainfallChart
                  data={overview?.rainfall_trend ?? []}
                  completenessPct={rainfallQuality?.completeness_pct}
                />
              </ChartCard>
            </div>

            <ChartCard
              title="District Comparison"
              subtitle="Temperature and humidity across Tamil Nadu districts"
            >
              <ComparisonChart data={filteredComparison} height={340} />
            </ChartCard>
          </>
        )}
      </AsyncSection>
    </div>
  );
}

const TONES = {
  rose: "border-rose-100 bg-rose-50/50 [&_.icon]:bg-rose-100 [&_.icon]:text-rose-700 [&_.val]:text-rose-600",
  cyan: "border-cyan-100 bg-cyan-50/50 [&_.icon]:bg-cyan-100 [&_.icon]:text-cyan-700 [&_.val]:text-cyan-600",
  blue: "border-blue-100 bg-blue-50/50 [&_.icon]:bg-blue-100 [&_.icon]:text-blue-700 [&_.val]:text-blue-600",
  emerald:
    "border-emerald-100 bg-emerald-50/50 [&_.icon]:bg-emerald-100 [&_.icon]:text-emerald-700 [&_.val]:text-emerald-600",
} as const;

function Highlight({
  icon: Icon,
  tone,
  label,
  district,
  value,
}: {
  icon: typeof Flame;
  tone: keyof typeof TONES;
  label: string;
  district: string;
  value: string;
}) {
  return (
    <div className={`flex items-center gap-3 rounded-lg border p-3.5 shadow-2xs ${TONES[tone]}`}>
      <div className="icon flex size-9 shrink-0 items-center justify-center rounded-lg">
        <Icon className="size-5" />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-medium tracking-wider text-slate-500 uppercase">{label}</p>
        <p className="truncate text-sm font-bold text-slate-900">{district}</p>
        <p className="val text-xs font-semibold">{value}</p>
      </div>
    </div>
  );
}

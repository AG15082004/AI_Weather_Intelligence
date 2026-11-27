import { useMemo, useState } from "react";
import {
  CloudRain,
  Droplets,
  Flame,
  MapPin,
  Snowflake,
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
import { isSameDistrict } from "@/lib/districts";
import type { DateRangeParams } from "@/types";

const fmt = (val: number | null | undefined, unit: string, digits = 1) =>
  val != null ? `${val.toFixed(digits)}${unit}` : "—";

export function WeatherOverview() {
  // Empty dates = all available records
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedDistrict, setSelectedDistrict] = useState("all");
  const [isComparisonOpen, setIsComparisonOpen] = useState(false);

  const params: DateRangeParams = {
    start_date: startDate || undefined,
    end_date: endDate || undefined,
  };

  const { data: response, loading, error, refetch } = useApi(getOverview, params);

  const overview = response?.data;
  const districtComparison = useMemo(
    () => overview?.district_comparison ?? [],
    [overview?.district_comparison]
  );

  const filteredComparison = useMemo(() => {
    if (selectedDistrict === "all") return districtComparison;
    return districtComparison.filter((d) => isSameDistrict(d.district, selectedDistrict));
  }, [districtComparison, selectedDistrict]);

  const extremes = useMemo(() => {
    const rows = districtComparison.filter((d) => d.avg_temp != null);
    if (!rows.length) return null;
    const by = (fn: (a: (typeof rows)[number], b: (typeof rows)[number]) => number) =>
      [...rows].sort(fn)[0];
    return {
      hottest: by((a, b) => b.max_temp - a.max_temp),
      coolest: by((a, b) => a.min_temp - b.min_temp),
      wettest: by((a, b) => (b.total_rainfall ?? -1) - (a.total_rainfall ?? -1)),
      humid: by((a, b) => b.avg_humidity - a.avg_humidity),
    };
  }, [districtComparison]);

  const hasChartData =
    Boolean(overview?.temperature_trend?.length) ||
    Boolean(overview?.rainfall_trend?.length) ||
    districtComparison.length > 0;

  const rainfallQuality = overview?.rainfall_quality;

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DistrictFilter value={selectedDistrict} onChange={setSelectedDistrict} />
          {overview?.latest_observation && (
            <span className="text-xs text-slate-500">
              Latest observation:{" "}
              <span className="font-semibold text-slate-700">{overview.latest_observation} IST</span>
            </span>
          )}
        </div>
        <DateRangeFilter
          startDate={startDate}
          endDate={endDate}
          onApply={(start, end) => {
            setStartDate(start);
            setEndDate(end);
          }}
          onReset={() => {
            setStartDate("");
            setEndDate("");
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
        onRefresh={() => void refetch()}
      />

      <AsyncSection
        loading={loading}
        error={error}
        hasData={Boolean(response)}
        onRetry={() => void refetch()}
      >
        {/* KPI cards */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <KPICard
            title="Districts Covered"
            value={overview?.districts_covered ?? 38}
            subtitle="Reporting in range"
            icon={MapPin}
            accent="blue"
          />
          <KPICard
            title="Avg Temperature"
            value={fmt(overview?.avg_temperature, "°C")}
            subtitle="Statewide mean"
            icon={Thermometer}
            accent="amber"
          />
          <KPICard
            title="Max Temperature"
            value={fmt(overview?.max_temperature, "°C")}
            subtitle="Peak recorded"
            icon={Flame}
            accent="rose"
          />
          <KPICard
            title="Min Temperature"
            value={fmt(overview?.min_temperature, "°C")}
            subtitle="Lowest recorded"
            icon={Snowflake}
            accent="cyan"
          />
          <KPICard
            title="Total Rainfall"
            value={fmt(overview?.total_rainfall, " mm")}
            subtitle={
              rainfallQuality && rainfallQuality.measured_days > 0
                ? `${rainfallQuality.positive_rainfall_days} rainy of ${rainfallQuality.measured_days} measured days`
                : "Not measured in range"
            }
            icon={CloudRain}
            accent="indigo"
          />
          <KPICard
            title="Avg Humidity"
            value={fmt(overview?.avg_humidity, "%")}
            subtitle="Relative humidity"
            icon={Droplets}
            accent="emerald"
          />
        </div>

        {/* District highlights */}
        {extremes && (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <Highlight
              icon={Flame}
              tone="rose"
              label="Hottest District"
              district={extremes.hottest.district}
              value={`${extremes.hottest.max_temp.toFixed(1)}°C peak`}
            />
            <Highlight
              icon={Snowflake}
              tone="cyan"
              label="Coolest District"
              district={extremes.coolest.district}
              value={`${extremes.coolest.min_temp.toFixed(1)}°C low`}
            />
            {extremes.wettest.total_rainfall != null && extremes.wettest.total_rainfall > 0 && (
              <Highlight
                icon={CloudRain}
                tone="blue"
                label="Highest Rainfall"
                district={extremes.wettest.district}
                value={`${extremes.wettest.total_rainfall.toFixed(1)} mm`}
              />
            )}
            <Highlight
              icon={Droplets}
              tone="emerald"
              label="Highest Humidity"
              district={extremes.humid.district}
              value={`${extremes.humid.avg_humidity.toFixed(0)}% mean`}
            />
          </div>
        )}

        {/* Charts */}
        {!hasChartData ? (
          <EmptyState
            title="No observations for this selection"
            message="There are no weather records for the selected dates. Try a wider date range or reset the filters."
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <ChartCard
                title="Temperature Trend"
                subtitle="Daily maximum, average and minimum (°C)"
              >
                <TemperatureChart data={overview?.temperature_trend ?? []} />
              </ChartCard>
              <ChartCard title="Rainfall Trend" subtitle="Daily statewide precipitation (mm)">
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

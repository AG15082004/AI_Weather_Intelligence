import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "@/components/layout/AppLayout";
import { LoadingSpinner } from "@/components/common/LoadingSpinner";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";

// Route-level lazy loading for performance and bundle splitting
const WeatherOverview = lazy(() =>
  import("@/pages/WeatherOverview").then((m) => ({ default: m.WeatherOverview }))
);
const TemperatureAnalytics = lazy(() =>
  import("@/pages/TemperatureAnalytics").then((m) => ({
    default: m.TemperatureAnalytics,
  }))
);
const RainfallAnalytics = lazy(() =>
  import("@/pages/RainfallAnalytics").then((m) => ({
    default: m.RainfallAnalytics,
  }))
);
const DistrictIntelligence = lazy(() =>
  import("@/pages/DistrictIntelligence").then((m) => ({
    default: m.DistrictIntelligence,
  }))
);
const CurrentWeather = lazy(() =>
  import("@/pages/CurrentWeather").then((m) => ({
    default: m.CurrentWeather,
  }))
);
const AirQuality = lazy(() =>
  import("@/pages/AirQuality").then((m) => ({ default: m.AirQuality }))
);
const HistoricalAnalytics = lazy(() =>
  import("@/pages/HistoricalAnalytics").then((m) => ({
    default: m.HistoricalAnalytics,
  }))
);
const AIAssistant = lazy(() =>
  import("@/pages/AIAssistant").then((m) => ({ default: m.AIAssistant }))
);

export function App() {
  return (
    <TooltipProvider>
      <ErrorBoundary>
        <AppLayout>
          <Suspense fallback={<LoadingSpinner label="Loading…" minHeight={480} />}>
            <Routes>
              <Route path="/" element={<WeatherOverview />} />
              <Route path="/temperature" element={<TemperatureAnalytics />} />
              <Route path="/rainfall" element={<RainfallAnalytics />} />
              <Route path="/districts" element={<DistrictIntelligence />} />
              <Route path="/current-weather" element={<CurrentWeather />} />
              <Route path="/air-quality" element={<AirQuality />} />
              <Route path="/historical" element={<HistoricalAnalytics />} />
              <Route path="/analytics" element={<Navigate to="/historical" replace />} />
              <Route path="/ai-assistant" element={<AIAssistant />} />
              <Route path="/dashboard-builder" element={<Navigate to="/" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppLayout>
      </ErrorBoundary>
    </TooltipProvider>
  );
}

export default App;

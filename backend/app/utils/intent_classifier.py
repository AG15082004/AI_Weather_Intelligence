"""Intent classification and parameter extraction for Tamil Nadu Weather Intelligence.

Detects one of 15 supported intents, extracts target metrics, aggregations,
districts, and date windows with Pydantic validation.
"""

import json
import re
from typing import Any, Dict, Optional
import structlog

from app.schemas.ai import (
    AggregationType,
    DateRangeSpecification,
    ExtractedIntent,
    IntentType,
    MetricType,
)
from app.utils.date_extractor import extract_date_range
from app.utils.district_extractor import extract_districts

log = structlog.get_logger()

# Keyword and pattern mappings for supported intents
TYPO_REPLACEMENTS = [
    (r"\btemparature\b", "temperature"),
    (r"\btempature\b", "temperature"),
    (r"\btemperatue\b", "temperature"),
    (r"\brainfal\b", "rainfall"),
    (r"\brainfll\b", "rainfall"),
    (r"\bdistrct\b", "district"),
    (r"\bdistricts\b", "districts"),
    (r"\baverge\b", "average"),
    (r"\bhumidty\b", "humidity"),
]


def normalize_query_text(query: str) -> str:
    """Normalize common typos in user weather queries."""
    q = query
    for pat, rep in TYPO_REPLACEMENTS:
        q = re.sub(pat, rep, q, flags=re.IGNORECASE)
    return q


INTENT_PATTERNS = [
    # Dashboard generation requests
    (
        r"\b(build|generate|create|make|design)\b.*\b(dashboard|board|view)\b|\b(dashboard request|new dashboard)\b",
        "dashboard_request",
    ),
    # Missing observations / Data quality / completeness
    (
        r"\b(missing|unmeasured|data quality|gaps?|incomplete|unreported|null|completeness|missing observations?|missing data)\b",
        "data_quality_inquiry",
    ),
    # Monthly ranking / seasonal extrema (e.g. hottest month in 2026)
    (
        r"\b(hottest month|warmest month|wettest month|rainiest month|coldest month|driest month|most rain month)\b",
        "monthly_patterns",
    ),
    # Monthly patterns / seasonality
    (
        r"\b(monthly|month by month|seasonal|seasonality|monthly patterns?|monthly trends?|monthly weather)\b",
        "monthly_patterns",
    ),
    # Weather bulletin / formal report
    (
        r"\b(bulletin|weather report|report for|comprehensive report|executive summary)\b",
        "weather_report",
    ),
    # Zero rainfall / dry districts
    (
        r"\b(zero rainfall|no rain|without rain|dry district|dry districts|did not rain|didn't rain|0 rain|0 mm|zero rain)\b",
        "weather_ranking",
    ),
    # Good air quality / cleanest air
    (
        r"\b(good air quality|cleanest air|best air|best aqi|clean air|low pollution|least polluted)\b",
        "weather_ranking",
    ),
    # Rankings (hottest, coldest, wettest, highest, lowest, top, rank, maximum, minimum)
    (
        r"\b(which district|what district|hottest|coldest|warmest|wettest|rainiest|highest|lowest|maximum|minimum|top\s*\d*|most rain|most rainfall|peak|rank|ranking)\b",
        "weather_ranking",
    ),
    # Date comparisons (compare today vs yesterday, this week vs last week)
    (
        r"\b(compare|diff|versus|vs)\b.*\b(today|yesterday|this week|last week|this month|last month|period)\b",
        "date_comparison",
    ),
    # District comparisons (compare X and Y)
    (
        r"\b(compare|comparison|versus|vs|difference between)\b",
        "district_comparison",
    ),
    # Weather trends
    (
        r"\b(trend|trends|over time|trajectory|history of|pattern|hourly change)\b",
        "weather_trend",
    ),
    # District intelligence / profile (coordinates, elevation, geography, climate zone)
    (
        r"\b(profile|elevation|coordinates|latitude|longitude|agro-climatic|climate zone|tell me about .* climate)\b",
        "district_intelligence",
    ),
    # Statewide summary / overview / average across TN
    (
        r"\b(statewide|state wide|overall|summary|whole state|across tamil nadu|across tn|entire state|average temperature across|average across|state average)\b",
        "statewide_summary",
    ),
    # Air Quality analysis
    (
        r"\b(aqi|air quality|pollution|pm2\.5|pm10|pollutant|smog|unhealthy air)\b",
        "air_quality_analysis",
    ),
    # Rainfall analysis
    (
        r"\b(rain|rainfall|precipitation|monsoon|shower|drizzle|dry day|rainy day|mm of rain)\b",
        "rainfall_analysis",
    ),
    # Temperature analysis
    (
        r"\b(temp|temperature|heat|hot|cold|degrees?|celsius|°c|feels like)\b",
        "temperature_analysis",
    ),
    # Historical weather
    (
        r"\b(historical|history|archives?|in the past|back in|on 2026-|was the weather)\b",
        "historical_weather",
    ),
    # Current weather
    (
        r"\b(current|currently|now|live|present condition|today's weather|weather today|weather right now|how is the weather)\b",
        "current_weather",
    ),
]

METRIC_PATTERNS = [
    (r"\b(aqi|air quality|pm2\.5|pm10|pollution|cleanest|polluted)\b", "air_quality"),
    (r"\b(rain|rainfall|precipitation|monsoon|shower|wet|wettest)\b", "rainfall"),
    (r"\b(temp|temperature|temparature|heat|hot|hottest|cold|coldest|warm|warmest|degree|celsius|°c|feels like)\b", "temperature"),
    (r"\b(humidity|relative humidity|moisture)\b", "humidity"),
    (r"\b(wind|wind speed|gust|breeze)\b", "wind"),
]

NON_WEATHER_PATTERNS = [
    r"\b(cricket|football|match|score|election|politics|movie|actor|cinema|capital of|who is|stock market|bitcoin)\b"
]


def classify_intent_rule_based(query: str) -> ExtractedIntent:
    """Fast, accurate rule-based classification into supported intents."""
    normalized_q = normalize_query_text(query.strip())
    q_clean = normalized_q
    q_lower = q_clean.lower()

    # 1. Non-weather intent check
    if any(re.search(pat, q_lower) for pat in NON_WEATHER_PATTERNS):
        return ExtractedIntent(
            intent="unknown_intent",
            metric="general",
            aggregation="current",
            confidence=0.95,
            raw_query=q_clean,
        )

    # 2. Extract entities
    districts = extract_districts(q_clean)
    primary_district = districts[0] if districts else None
    date_range = extract_date_range(q_clean)

    # 3. Detect Metric
    metric: MetricType = "general"
    for pat, m in METRIC_PATTERNS:
        if re.search(pat, q_lower):
            metric = m  # type: ignore
            break

    # 4. Multi-district comparison check: if multiple districts found and comparison keyword present
    if len(districts) >= 2 or (
        ("compare" in q_lower or "vs" in q_lower or "versus" in q_lower or "difference" in q_lower)
        and districts
    ):
        return ExtractedIntent(
            intent="district_comparison",
            metric=metric if metric != "general" else "temperature",
            aggregation="comparison",
            time_context="daily" if (date_range.is_explicit and date_range.preset != "today") else "current",
            district=primary_district,
            districts=districts,
            date_range=date_range,
            comparison_type="district",
            required_source_table="dbo.gold_current_weather_latest" if (not date_range.is_explicit or date_range.preset == "today") else "dbo.gold_district_daily_analytics",
            confidence=0.95,
            raw_query=q_clean,
        )

    # 5. Detect Intent from patterns
    detected_intent: IntentType = "general_weather_question"
    sub_intent: Optional[str] = None

    # Check specialized sub-intents first
    if re.search(r"\b(zero rainfall|no rain|without rain|dry district|dry districts|did not rain|didn't rain|0 rain|0 mm|zero rain)\b", q_lower):
        detected_intent = "weather_ranking"
        sub_intent = "zero_rainfall"
        metric = "rainfall"
    elif re.search(r"\b(good air quality|cleanest air|best air|best aqi|clean air|low pollution|least polluted)\b", q_lower):
        detected_intent = "weather_ranking"
        sub_intent = "cleanest_air"
        metric = "air_quality"
    elif re.search(r"\b(hottest month|warmest month|wettest month|rainiest month|coldest month|driest month)\b", q_lower):
        detected_intent = "monthly_patterns"
        sub_intent = "monthly_ranking"
        metric = "temperature" if any(w in q_lower for w in ["hottest", "warmest", "coldest"]) else "rainfall"
    else:
        for pat, intent_name in INTENT_PATTERNS:
            if re.search(pat, q_lower):
                detected_intent = intent_name  # type: ignore
                break

    # 6. Specific refinements for rankings and aggregations
    aggregation: AggregationType = "current"
    sort_order = None

    if detected_intent == "weather_ranking":
        if sub_intent == "zero_rainfall":
            sort_order = "ascending"
            aggregation = "minimum"
        elif sub_intent == "cleanest_air":
            sort_order = "ascending"
            aggregation = "minimum"
        elif any(w in q_lower for w in ["hottest", "highest", "warmest", "max", "maximum", "peak", "most rain", "top"]):
            sort_order = "descending"
            aggregation = "maximum"
        elif any(w in q_lower for w in ["coldest", "lowest", "min", "minimum", "least", "bottom", "cleanest", "clean", "good"]):
            sort_order = "ascending"
            aggregation = "minimum"
        else:
            sort_order = "descending"
            aggregation = "ranking"

        if metric == "general":
            if any(w in q_lower for w in ["rain", "wet", "precipitation"]):
                metric = "rainfall"
            elif any(w in q_lower for w in ["aqi", "pollution", "air"]):
                metric = "air_quality"
            else:
                metric = "temperature"

    elif detected_intent == "weather_trend":
        aggregation = "trend"
    elif detected_intent in ("district_comparison", "date_comparison"):
        aggregation = "comparison"
    elif detected_intent == "statewide_summary":
        aggregation = "average"
    elif detected_intent == "monthly_patterns":
        aggregation = "maximum" if sub_intent == "monthly_ranking" else "trend"
        if sub_intent == "monthly_ranking":
            sort_order = "descending"
    elif detected_intent == "data_quality_inquiry":
        aggregation = "current"

    # 7. Determine temporal scope (time_context)
    time_context = "current"
    if detected_intent == "monthly_patterns" or "month" in q_lower or date_range.preset in ("this_month", "last_month", "last_90_days"):
        time_context = "monthly"
    elif date_range.preset in ("yesterday", "last_7_days", "last_15_days", "last_30_days", "this_week", "last_week", "custom"):
        time_context = "daily"
    elif date_range.preset in ("this_year", "all_available") or "2026" in q_lower:
        time_context = "historical"
    else:
        time_context = "current"

    # If general intent with a specific district and no special keywords, treat as current weather or historical based on date
    if detected_intent == "general_weather_question" and primary_district:
        if date_range.preset in ("today",) and not date_range.is_explicit:
            detected_intent = "current_weather"
        elif date_range.preset in ("yesterday", "last_7_days", "custom", "all_available"):
            detected_intent = "historical_weather"

    # 8. Determine required source table
    if time_context == "current":
        required_source_table = "dbo.gold_air_quality_latest" if metric == "air_quality" else "dbo.gold_current_weather_latest"
    elif time_context == "daily":
        required_source_table = "dbo.silver_weather_current" if (date_range.start_date and date_range.start_date.month == 11 and date_range.start_date.day >= 10) else "dbo.gold_district_daily_analytics"
    elif time_context == "monthly":
        required_source_table = "dbo.gold_district_monthly_analytics"
    elif time_context == "historical":
        required_source_table = "dbo.gold_district_daily_analytics"
    else:
        required_source_table = "dbo.gold_current_weather_latest"

    if detected_intent == "district_intelligence":
        required_source_table = "dbo.dim_district"

    return ExtractedIntent(
        intent=detected_intent,
        sub_intent=sub_intent,
        metric=metric,
        aggregation=aggregation,
        time_context=time_context,
        district=primary_district,
        districts=districts,
        date_range=date_range,
        sort_order=sort_order,  # type: ignore
        required_source_table=required_source_table,
        confidence=0.92,
        raw_query=q_clean,
    )


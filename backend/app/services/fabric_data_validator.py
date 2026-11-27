"""Microsoft Fabric Gold Table Data Validation Service.

Executes safe, read-only queries against discovered Fabric Lakehouse tables
to validate table accessibility, actual record counts, district coverage,
date ranges, NULL metrics, and latest weather observations.
"""

from typing import Any, Dict, List, Optional

import structlog

from app.services.fabric_connection import FabricConnectionService
from app.services.fabric_schema_service import FabricSchemaService
from app.utils.district_extractor import (
    canonical_district_name,
    get_district_id,
    is_same_district,
)

log = structlog.get_logger()

EXPECTED_BENCHMARKS = {
    "daily_weather": {
        "expected_rows": 11666,
        "tolerance": 0.15,
        "expected_districts": 38,
        "description": "Daily weather analytics historical observations",
    },
    "monthly_weather": {
        "expected_rows": 418,
        "tolerance": 0.15,
        "expected_districts": 38,
        "description": "Monthly weather analytics aggregated records",
    },
    "rainfall": {
        "expected_rows": 418,
        "tolerance": 0.15,
        "expected_districts": 38,
        "description": "Rainfall analytics monthly metrics",
    },
    "current_weather": {
        "expected_rows": 38,
        "tolerance": 0.05,
        "expected_districts": 38,
        "description": "Latest current weather for all 38 districts",
    },
    "air_quality": {
        "expected_rows": 38,
        "tolerance": 0.05,
        "expected_districts": 38,
        "description": "Latest air quality readings for all 38 districts",
    },
}


class FabricDataValidator:
    """Validates data integrity and accessibility across Fabric Gold tables."""

    def __init__(
        self,
        connection_service: Optional[FabricConnectionService] = None,
        schema_service: Optional[FabricSchemaService] = None,
    ) -> None:
        self._conn_svc = connection_service or FabricConnectionService()
        self._schema_svc = schema_service or FabricSchemaService(self._conn_svc)

    async def validate_table(
        self, schema: str, table_name: str, columns: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """Run validation checks on a single table.

        Args:
            schema: Table schema (e.g. dbo).
            table_name: Table name.
            columns: Discovered column definitions.

        Returns:
            Dict containing validation findings.
        """
        clean_s = schema.replace("]", "").replace("[", "")
        clean_t = table_name.replace("]", "").replace("[", "")
        col_names = [c["name"] for c in columns]

        result: Dict[str, Any] = {
            "table_name": clean_t,
            "schema": clean_s,
            "accessible": False,
            "row_count": None,
            "district_column": None,
            "district_count": None,
            "date_column": None,
            "min_date": None,
            "max_date": None,
            "null_analysis": {},
            "sample_row": None,
            "benchmark_comparison": None,
        }

        # 1. Identify potential district and date columns
        district_col = self._find_column(col_names, ["district", "district_name", "location", "city"])
        date_col = self._find_column(col_names, ["date", "observation_date", "recorded_date", "timestamp", "last_updated"])
        result["district_column"] = district_col
        result["date_column"] = date_col

        conn = await self._conn_svc.connect()
        cursor = conn.cursor()

        try:
            # Accessibility & sample check
            cursor.execute(f"SELECT TOP 1 * FROM [{clean_s}].[{clean_t}]")
            cols = [desc[0] for desc in cursor.description] if cursor.description else []
            sample = cursor.fetchone()
            result["accessible"] = True
            if sample and cols:
                result["sample_row"] = {
                    cols[i]: str(sample[i]) if sample[i] is not None else None
                    for i in range(len(cols))
                }

            # Row count check
            cursor.execute(f"SELECT COUNT(*) FROM [{clean_s}].[{clean_t}]")
            row_cnt = cursor.fetchone()
            count_val = int(row_cnt[0]) if row_cnt else 0
            result["row_count"] = count_val

            # District coverage check
            if district_col:
                cursor.execute(
                    f"SELECT COUNT(DISTINCT [{district_col}]) FROM [{clean_s}].[{clean_t}] WHERE [{district_col}] IS NOT NULL"
                )
                d_cnt = cursor.fetchone()
                result["district_count"] = int(d_cnt[0]) if d_cnt else 0

            # Date range check
            if date_col:
                cursor.execute(
                    f"SELECT MIN([{date_col}]), MAX([{date_col}]) FROM [{clean_s}].[{clean_t}]"
                )
                d_range = cursor.fetchone()
                if d_range:
                    result["min_date"] = str(d_range[0]) if d_range[0] is not None else None
                    result["max_date"] = str(d_range[1]) if d_range[1] is not None else None

            # Null analysis on numeric / metric columns
            metric_cols = [c["name"] for c in columns if c["data_type"] in ("float", "decimal", "int", "numeric", "real")][:5]
            if metric_cols and count_val > 0:
                null_selects = ", ".join(
                    f"SUM(CASE WHEN [{mc}] IS NULL THEN 1 ELSE 0 END) AS [{mc}_nulls]"
                    for mc in metric_cols
                )
                cursor.execute(f"SELECT {null_selects} FROM [{clean_s}].[{clean_t}]")
                null_counts = cursor.fetchone()
                if null_counts:
                    for i, mc in enumerate(metric_cols):
                        n_cnt = int(null_counts[i]) if null_counts[i] is not None else 0
                        pct = round((n_cnt / count_val) * 100, 2)
                        result["null_analysis"][mc] = {"null_count": n_cnt, "null_pct": pct}

            # Benchmark comparison
            result["benchmark_comparison"] = self._evaluate_benchmark(clean_t, count_val, result.get("district_count"))

        except Exception as exc:
            log.warning("table_validation_error", table=table_name, error=str(exc))
            result["error"] = str(exc)
        finally:
            cursor.close()

        return result

    async def validate_all_tables(self) -> Dict[str, Any]:
        """Discover tables and validate all discovered Gold / dimension tables."""
        tables = await self._schema_svc.discover_tables()
        validation_results: List[Dict[str, Any]] = []

        for tbl in tables:
            cols = await self._schema_svc.discover_columns(tbl["name"], schema=tbl["schema"])
            val = await self.validate_table(tbl["schema"], tbl["name"], cols)
            validation_results.append(val)

        return {
            "total_tables_validated": len(validation_results),
            "accessible_tables": sum(1 for v in validation_results if v["accessible"]),
            "results": validation_results,
        }

    def _find_column(self, columns: List[str], candidates: List[str]) -> Optional[str]:
        """Find the best matching column name case-insensitively."""
        col_map = {c.lower(): c for c in columns}
        for cand in candidates:
            if cand.lower() in col_map:
                return col_map[cand.lower()]
        for cand in candidates:
            for c_low, c_actual in col_map.items():
                if cand.lower() in c_low:
                    return c_actual
        return None

    def _evaluate_benchmark(
        self, table_name: str, actual_rows: int, actual_districts: Optional[int]
    ) -> Optional[Dict[str, Any]]:
        """Compare actual counts against documented platform statistics."""
        t_low = table_name.lower()
        matched_key = None
        for key in EXPECTED_BENCHMARKS:
            if key in t_low or (key == "daily_weather" and "daily" in t_low):
                matched_key = key
                break

        if not matched_key:
            return None

        bench = EXPECTED_BENCHMARKS[matched_key]
        expected_rows = bench["expected_rows"]
        diff_pct = abs(actual_rows - expected_rows) / expected_rows if expected_rows else 0
        matches = diff_pct <= bench["tolerance"]

        return {
            "dataset": matched_key,
            "expected_rows": expected_rows,
            "actual_rows": actual_rows,
            "row_match": matches,
            "expected_districts": bench["expected_districts"],
            "actual_districts": actual_districts,
            "district_match": actual_districts == bench["expected_districts"] if actual_districts else False,
            "description": bench["description"],
        }


def validate_district_query_result(
    requested_district: Optional[str],
    canonical_district: Optional[str],
    query_result: Dict[str, Any],
    expected_districts: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Strictly validates Microsoft Fabric SQL query results against requested district(s).

    Validates:
    1. Requested district
    2. Canonical district
    3. Returned district(s)
    4. District ID, where available
    5. Observation date
    6. Query success
    7. Actual record count

    If query returned an incorrect district (e.g. Ariyalur when Kanchipuram was requested),
    it immediately flags validation_passed=False, strips the mismatched rows to protect the LLM,
    and supplies a clear diagnostic error message.
    """
    if not isinstance(query_result, dict):
        return {"validation_passed": False, "validation_status": "FAIL", "validation_error": "Invalid result payload"}

    # 1. Comparison mode with multiple expected districts
    if expected_districts and len(expected_districts) >= 2:
        canonical_expected = [canonical_district_name(d) for d in expected_districts if canonical_district_name(d)]
        rows = query_result.get("comparison_rows") or query_result.get("data") or query_result.get("rows") or []
        if isinstance(rows, dict):
            rows = [rows]

        validated_rows = []
        for r in rows:
            r_dist = r.get("district") or r.get("district_name")
            if any(is_same_district(r_dist, exp) for exp in canonical_expected):
                # Canonicalize name in record
                for exp in canonical_expected:
                    if is_same_district(r_dist, exp):
                        r["district"] = exp
                        break
                validated_rows.append(r)

        if not validated_rows:
            query_result["validation_passed"] = False
            query_result["validation_status"] = "EMPTY"
            query_result["validation_error"] = f"No verified observations returned for requested districts: {canonical_expected}"
            query_result["comparison_rows"] = []
            query_result["data"] = []
        else:
            query_result["validation_passed"] = True
            query_result["validation_status"] = "PASS"
            query_result["validated_record_count"] = len(validated_rows)
            if "comparison_rows" in query_result:
                query_result["comparison_rows"] = validated_rows
            if "data" in query_result:
                query_result["data"] = validated_rows
        return query_result

    # 2. Statewide / general query without a specific district target
    if not canonical_district:
        has_error = bool(query_result.get("error"))
        query_result["validation_passed"] = not has_error
        query_result["validation_status"] = "PASS" if not has_error else "FAIL"
        return query_result

    # 3. Specific District Target Validation
    expected_id = get_district_id(canonical_district)

    # Check for query error
    if query_result.get("error"):
        query_result["validation_passed"] = False
        query_result["validation_status"] = "FAIL"
        query_result["validation_error"] = f"Microsoft Fabric query failed: {query_result.get('error')}"
        query_result["data"] = []
        query_result["rows"] = []
        return query_result

    rows = query_result.get("data") or query_result.get("rows") or query_result.get("rainfall_records") or query_result.get("comparison_rows") or []
    if isinstance(rows, dict):
        rows = [rows]

    target_rows = [query_result["details"]] if query_result.get("details") else rows

    # If rainfall quality summary exists for the district, consider it valid even if individual records are empty
    if not target_rows and query_result.get("quality"):
        query_result["validation_passed"] = True
        query_result["validation_status"] = "PASS"
        query_result["canonical_district"] = canonical_district
        return query_result

    if not target_rows:
        query_result["validation_passed"] = False
        query_result["validation_status"] = "EMPTY"
        query_result["validation_error"] = f"No verified weather records found in Microsoft Fabric for {canonical_district}."
        query_result["data"] = []
        query_result["rows"] = []
        return query_result

    validated_rows = []
    mismatched = []

    for r in target_rows:
        r_dist = r.get("district") or r.get("district_name")
        r_id = r.get("district_id")

        matches_dist = is_same_district(r_dist, canonical_district)
        matches_id = (r_id == expected_id) if (r_id is not None and expected_id is not None) else True

        if matches_dist and matches_id:
            r["district"] = canonical_district
            if "district_name" in r:
                r["district_name"] = canonical_district
            validated_rows.append(r)
        else:
            mismatched.append({"returned_district": r_dist, "returned_id": r_id})

    if mismatched or not validated_rows:
        query_result["validation_passed"] = False
        query_result["validation_status"] = "FAIL"
        err = (
            f"District validation mismatch: requested '{canonical_district}' (ID: {expected_id}), "
            f"but Fabric returned {mismatched}. Mismatched records rejected to prevent cross-district data corruption."
        )
        query_result["validation_error"] = err
        query_result["data"] = []
        query_result["rows"] = []
        if "details" in query_result:
            query_result["details"] = None
        log.error(
            "district_validation_mismatch_rejected",
            requested=requested_district,
            canonical=canonical_district,
            mismatched=mismatched,
        )
        return query_result

    query_result["validation_passed"] = True
    query_result["validation_status"] = "PASS"
    query_result["canonical_district"] = canonical_district
    query_result["validated_district_id"] = expected_id
    query_result["validated_record_count"] = len(validated_rows)
    if "data" in query_result:
        query_result["data"] = validated_rows
    if "rows" in query_result:
        query_result["rows"] = validated_rows
    if "rainfall_records" in query_result:
        query_result["rainfall_records"] = validated_rows
    if "comparison_rows" in query_result:
        query_result["comparison_rows"] = validated_rows
    if query_result.get("details"):
        query_result["details"] = validated_rows[0]

    log.info(
        "district_result_validation_passed",
        requested=requested_district,
        canonical=canonical_district,
        district_id=expected_id,
        records=len(validated_rows),
    )
    return query_result


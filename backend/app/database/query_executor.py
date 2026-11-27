"""Parameterized SQL query executor.

Provides safe, parameterized query execution against the Fabric SQL
database with error handling and structured logging.
"""

import asyncio
import time
from typing import Any, Dict, List, Optional, Tuple

import pyodbc
import structlog

from app.config import get_settings
from app.database.connection import get_pool
from app.services.metrics_service import metrics_service

log = structlog.get_logger()


class FabricDatabaseError(Exception):
    """Base exception for Fabric database errors."""
    pass


class FabricTimeoutError(FabricDatabaseError):
    """Fabric SQL execution or connection timeout."""
    pass


class FabricAuthenticationError(FabricDatabaseError):
    """Fabric SQL authentication failure."""
    pass


class FabricConnectionError(FabricDatabaseError):
    """Fabric SQL connection failure or service unavailable."""
    pass


def classify_db_error(exc: Exception) -> Exception:
    """Classify pyodbc database errors into meaningful semantic exceptions."""
    err_str = str(exc).lower()
    if "hyt00" in err_str or "query timeout" in err_str or "timeout expired" in err_str:
        return FabricTimeoutError(f"Microsoft Fabric SQL query timed out: {exc}")
    if "login timeout" in err_str or "08001" in err_str or "08s01" in err_str or "10060" in err_str:
        return FabricConnectionError(f"Microsoft Fabric connection failed or service is temporarily unavailable: {exc}")
    if "28000" in err_str or "fa004" in err_str or "login failed" in err_str or "token" in err_str:
        return FabricAuthenticationError(f"Microsoft Fabric Entra authentication failed: {exc}")
    return exc


class QueryExecutor:
    """Execute parameterized SQL queries safely.

    All queries MUST use parameterized placeholders (?) to prevent
    SQL injection. Direct string interpolation is never used.

    Queries borrow a pooled connection and run in a worker thread so that
    blocking ODBC calls never stall the event loop, and independent queries
    (e.g. via asyncio.gather) execute concurrently.
    """

    def __init__(self) -> None:
        self._pool = get_pool()
        settings = get_settings()
        self._query_timeout = getattr(settings, "fabric_query_timeout", 25)

    def _run_sync(
        self,
        conn: pyodbc.Connection,
        sql: str,
        params: Optional[Tuple[Any, ...]],
        mode: str,
    ) -> Any:
        try:
            conn.timeout = self._query_timeout
        except Exception:
            pass
        cursor = conn.cursor()
        try:
            if params:
                cursor.execute(sql, params)
            else:
                cursor.execute(sql)
            if mode == "rows":
                columns = [desc[0] for desc in cursor.description] if cursor.description else []
                return [dict(zip(columns, row)) for row in cursor.fetchall()]
            if mode == "scalar":
                row = cursor.fetchone()
                return row[0] if row else None
            return cursor.rowcount
        finally:
            try:
                cursor.close()
            except Exception:
                pass

    async def _run(self, sql: str, params: Optional[Tuple[Any, ...]], mode: str) -> Any:
        """Run a statement on a pooled connection, retrying once on a dropped connection."""
        attempts = 2
        for attempt in range(1, attempts + 1):
            try:
                async with self._pool.acquire() as conn:
                    return await asyncio.to_thread(self._run_sync, conn, sql, params, mode)
            except pyodbc.Error as exc:
                classified = classify_db_error(exc)
                retryable = isinstance(classified, (FabricConnectionError, FabricAuthenticationError))
                if attempt < attempts and retryable:
                    if isinstance(classified, FabricAuthenticationError):
                        self._pool.fabric_service.invalidate_token()
                    log.warning("query_retry_after_connection_error", error_type=type(classified).__name__)
                    continue
                raise

    async def execute_query(
        self,
        sql: str,
        params: Optional[Tuple[Any, ...]] = None,
    ) -> List[Dict[str, Any]]:
        """Execute a SELECT query and return results as list of dicts."""
        start_time = time.perf_counter()
        try:
            results = await self._run(sql, params, "rows")
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            metrics_service.record_fabric_query(success=True, duration_ms=duration_ms)
            log.debug("query_executed", row_count=len(results), duration_ms=duration_ms)
            return results
        except Exception as exc:
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            metrics_service.record_fabric_query(success=False, duration_ms=duration_ms)
            classified = classify_db_error(exc)
            log.error(
                "query_execution_failed",
                sql=sql[:100],
                duration_ms=duration_ms,
                error_type=type(classified).__name__,
                error=str(exc),
            )
            if classified is exc:
                raise
            raise classified from exc

    async def execute_scalar(
        self,
        sql: str,
        params: Optional[Tuple[Any, ...]] = None,
    ) -> Optional[Any]:
        """Execute a query and return the first column of the first row."""
        start_time = time.perf_counter()
        try:
            result = await self._run(sql, params, "scalar")
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            metrics_service.record_fabric_query(success=True, duration_ms=duration_ms)
            log.debug("scalar_query_executed", has_result=result is not None, duration_ms=duration_ms)
            return result
        except Exception as exc:
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            metrics_service.record_fabric_query(success=False, duration_ms=duration_ms)
            classified = classify_db_error(exc)
            log.error(
                "scalar_query_failed",
                sql=sql[:100],
                duration_ms=duration_ms,
                error_type=type(classified).__name__,
                error=str(exc),
            )
            if classified is exc:
                raise
            raise classified from exc

    async def execute_non_query(
        self,
        sql: str,
        params: Optional[Tuple[Any, ...]] = None,
    ) -> int:
        """Execute an INSERT/UPDATE/DELETE and return rows affected (autocommit)."""
        try:
            affected = await self._run(sql, params, "rowcount")
            log.info("non_query_executed", rows_affected=affected)
            return affected
        except pyodbc.Error as exc:
            log.error("non_query_failed", sql=sql[:100], error=str(exc))
            raise

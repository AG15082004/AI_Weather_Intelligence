"""Database connection pool for Microsoft Fabric SQL.

pyodbc connections are not safe to share between threads, and pyodbc calls are
blocking. The pool keeps a small set of autocommit connections; each query
borrows one, runs in a worker thread (so the event loop stays responsive), and
returns it. Independent queries can therefore run in parallel.
"""

import asyncio
import time
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import pyodbc
import structlog

from app.config import get_settings
from app.services.fabric_connection import FabricConnectionService

log = structlog.get_logger()

# Connections idle longer than this are pinged before reuse.
_PING_AFTER_IDLE_SECONDS = 60.0


class ConnectionPool:
    """Bounded pool of pyodbc connections to Fabric SQL."""

    def __init__(
        self,
        fabric_service: Optional[FabricConnectionService] = None,
        max_size: Optional[int] = None,
    ) -> None:
        self._fabric_service = fabric_service or FabricConnectionService()
        self._max_size = max_size or getattr(get_settings(), "fabric_pool_size", 4)
        self._idle: List[Tuple[pyodbc.Connection, float]] = []
        self._semaphore: Optional[asyncio.Semaphore] = None

    @property
    def fabric_service(self) -> FabricConnectionService:
        return self._fabric_service

    def _get_semaphore(self) -> asyncio.Semaphore:
        # Created lazily so it binds to the running event loop.
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(self._max_size)
        return self._semaphore

    @staticmethod
    def _ping(conn: pyodbc.Connection) -> bool:
        try:
            cur = conn.cursor()
            cur.execute("SELECT 1")
            cur.fetchall()
            cur.close()
            return True
        except Exception:
            return False

    @staticmethod
    def _close_quietly(conn: pyodbc.Connection) -> None:
        try:
            conn.close()
        except Exception:
            pass

    async def _checkout(self) -> pyodbc.Connection:
        mode, reason = self._fabric_service.resolve_auth_mode()
        if mode == "deferred":
            from app.services.fabric_connection import FabricConnectionError

            raise FabricConnectionError(f"Microsoft Fabric connectivity is DEFERRED ({reason})")

        while self._idle:
            conn, last_used = self._idle.pop()
            if time.monotonic() - last_used < _PING_AFTER_IDLE_SECONDS:
                return conn
            if await asyncio.to_thread(self._ping, conn):
                return conn
            self._close_quietly(conn)

        start = time.perf_counter()
        conn = await asyncio.to_thread(self._fabric_service.open_connection)
        log.info("fabric_pool_connection_opened", duration_ms=round((time.perf_counter() - start) * 1000, 1))
        return conn

    def _checkin(self, conn: pyodbc.Connection, healthy: bool) -> None:
        if healthy and len(self._idle) < self._max_size:
            self._idle.append((conn, time.monotonic()))
        else:
            self._close_quietly(conn)

    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[pyodbc.Connection]:
        """Borrow a connection. Mark it broken by raising out of the block."""
        async with self._get_semaphore():
            conn = await self._checkout()
            healthy = True
            try:
                yield conn
            except pyodbc.Error:
                # Connection may be in a bad state; don't return it to the pool.
                healthy = False
                raise
            finally:
                self._checkin(conn, healthy)

    async def get_connection(self) -> pyodbc.Connection:
        """Legacy single-connection accessor (shared, autocommit)."""
        return await self._fabric_service.connect()

    async def close(self) -> None:
        """Close all pooled connections."""
        while self._idle:
            conn, _ = self._idle.pop()
            self._close_quietly(conn)
        await self._fabric_service.disconnect()

    async def health_check(self) -> Dict[str, Any]:
        """Verify connectivity by executing SELECT 1 AS connection_status."""
        return await self._fabric_service.verify_connection()


_pool_instance: Optional[ConnectionPool] = None


def get_pool() -> ConnectionPool:
    """Get the singleton ConnectionPool instance."""
    global _pool_instance
    if _pool_instance is None:
        _pool_instance = ConnectionPool()
    return _pool_instance

"""
Session Manager + State Serializer
Handles Redis-backed L1 session persistence for the LangGraph coordinator.

Key format: saks:session:{session_id}
TTL:        8 hours (longest retail shift)

Responsibilities:
  - save_state()   → serialize GraphState → Redis (JSON)
  - load_state()   → deserialize from Redis → dict for LangGraph resume
  - delete_state() → on logout / session end
  - list_sessions() → for store manager oversight
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime
from typing import Any, Optional

import redis

from state import GraphState, state_to_dict

logger = logging.getLogger(__name__)

SESSION_TTL = 8 * 3600          # 8 hours in seconds
KEY_PREFIX  = "saks:session:"   # Redis key namespace

# ─── Redis connection ─────────────────────────────────────────────────────────

def _get_redis() -> redis.Redis:
    url = os.getenv("REDIS_URL", "redis://localhost:6379")
    return redis.from_url(url, decode_responses=True)


# ─── Session Manager ──────────────────────────────────────────────────────────

class SessionManager:
    """
    Manages LangGraph graph-state persistence in Redis.
    All public methods are synchronous (thread-safe per Redis connection pooling).
    """

    def __init__(self) -> None:
        self._redis = _get_redis()

    # ── Save ──────────────────────────────────────────────────────────────────

    def save_state(self, state: GraphState) -> None:
        """Persist full GraphState to Redis with TTL."""
        key  = f"{KEY_PREFIX}{state.session_id}"
        data = state_to_dict(state)

        # Ensure datetime fields are ISO strings
        data = _serialize_datetimes(data)

        try:
            self._redis.setex(key, SESSION_TTL, json.dumps(data))
            logger.debug("[SessionManager] Saved state. session=%s", state.session_id)
        except Exception as exc:
            logger.error("[SessionManager] Failed to save state: %s", exc)
            raise

    # ── Load ──────────────────────────────────────────────────────────────────

    def load_state(self, session_id: str) -> Optional[dict[str, Any]]:
        """Load GraphState dict from Redis. Returns None if not found."""
        key = f"{KEY_PREFIX}{session_id}"
        try:
            raw = self._redis.get(key)
            if raw is None:
                logger.debug("[SessionManager] Session not found: %s", session_id)
                return None
            return json.loads(raw)
        except Exception as exc:
            logger.error("[SessionManager] Failed to load state: %s", exc)
            return None

    # ── Delete ────────────────────────────────────────────────────────────────

    def delete_state(self, session_id: str) -> None:
        """Remove session state (on logout or explicit reset)."""
        key = f"{KEY_PREFIX}{session_id}"
        try:
            self._redis.delete(key)
            logger.info("[SessionManager] Deleted session: %s", session_id)
        except Exception as exc:
            logger.warning("[SessionManager] Failed to delete session %s: %s", session_id, exc)

    # ── TTL refresh ───────────────────────────────────────────────────────────

    def refresh_ttl(self, session_id: str) -> bool:
        """Reset TTL for an active session (call on each user interaction)."""
        key = f"{KEY_PREFIX}{session_id}"
        try:
            return bool(self._redis.expire(key, SESSION_TTL))
        except Exception as exc:
            logger.warning("[SessionManager] TTL refresh failed: %s", exc)
            return False

    # ── Store-level listing ────────────────────────────────────────────────────

    def list_active_sessions(self, store_id: str) -> list[dict[str, Any]]:
        """
        List all active sessions for a store (for manager oversight).
        Scans Redis keys matching saks:session:* and filters by store_id.
        Note: SCAN is O(N) — use only for admin/monitoring, not per-query.
        """
        sessions = []
        try:
            for key in self._redis.scan_iter(f"{KEY_PREFIX}*", count=100):
                raw = self._redis.get(key)
                if raw:
                    data = json.loads(raw)
                    if data.get("store_id") == store_id:
                        sessions.append({
                            "session_id": data.get("session_id"),
                            "user_id":    data.get("user_id"),
                            "role_id":    data.get("role_id"),
                            "store_id":   data.get("store_id"),
                            "ttl":        self._redis.ttl(key),
                        })
        except Exception as exc:
            logger.warning("[SessionManager] list_active_sessions failed: %s", exc)

        return sessions

    # ── Cleanup ───────────────────────────────────────────────────────────────

    def cleanup_expired(self) -> int:
        """
        Explicitly remove expired session keys (Redis auto-expires but this
        can be used in a scheduled cleanup job for audit purposes).
        Returns count of keys removed.
        """
        removed = 0
        try:
            for key in self._redis.scan_iter(f"{KEY_PREFIX}*", count=100):
                if self._redis.ttl(key) == -2:    # already expired but not yet evicted
                    self._redis.delete(key)
                    removed += 1
        except Exception as exc:
            logger.warning("[SessionManager] cleanup_expired failed: %s", exc)
        logger.info("[SessionManager] Cleaned up %d expired sessions", removed)
        return removed


# ─── State serialization helpers ──────────────────────────────────────────────

def _serialize_datetimes(obj: Any) -> Any:
    """Recursively convert datetime objects to ISO strings for JSON serialization."""
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {k: _serialize_datetimes(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_serialize_datetimes(i) for i in obj]
    return obj


# ─── Singleton ────────────────────────────────────────────────────────────────

session_manager = SessionManager()

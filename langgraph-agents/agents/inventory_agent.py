"""
Inventory Agent — Real-time stock levels, aisle locations, and availability.

Integrates with the real-time Inventory API (configurable endpoint).
Implements a circuit breaker: 5 consecutive failures → 30-second open state.
"""

from __future__ import annotations

import logging
import os
import time
from typing import Any

import requests

from state import (
    GraphState, AgentResult, AgentType, ContextEntry
)
from deploy_ai_client import DeployAIClient

logger = logging.getLogger(__name__)

INVENTORY_API_URL = os.getenv("INVENTORY_API_URL", "http://localhost:4002")

# ─── Circuit Breaker ───────────────────────────────────────────────────────────

class CircuitBreaker:
    """Simple half-open circuit breaker for inventory API calls."""

    FAILURE_THRESHOLD = 5
    OPEN_DURATION_SEC = 30

    def __init__(self) -> None:
        self._failures     = 0
        self._state        = "closed"   # closed | open | half-open
        self._opened_at: float | None = None

    def call(self, fn, *args, **kwargs):
        if self._state == "open":
            elapsed = time.time() - (self._opened_at or 0)
            if elapsed < self.OPEN_DURATION_SEC:
                raise RuntimeError("Circuit breaker OPEN — inventory API unavailable")
            self._state = "half-open"

        try:
            result = fn(*args, **kwargs)
            self._on_success()
            return result
        except Exception as exc:
            self._on_failure()
            raise exc

    def _on_success(self) -> None:
        self._failures = 0
        self._state    = "closed"

    def _on_failure(self) -> None:
        self._failures += 1
        if self._failures >= self.FAILURE_THRESHOLD:
            self._state     = "open"
            self._opened_at = time.time()
            logger.warning("[InventoryAgent] Circuit breaker OPENED after %d failures", self._failures)


_circuit_breaker = CircuitBreaker()

# ─── System prompt ─────────────────────────────────────────────────────────────

INVENTORY_SYSTEM_PROMPT = """You are an Inventory Specialist Agent for a retail store.
You help store associates quickly find stock levels, aisle locations, and product availability.

RULES:
1. Always be specific about quantities (e.g., "12 units in stock, Aisle 7, Bay 3").
2. If inventory data shows low stock (<5 units), flag it: "⚠️ Low stock — consider checking backroom."
3. If out of stock, suggest checking nearby stores or ordering: "Check store transfer or vendor order."
4. Never make up inventory numbers — only use the data provided.
5. Keep responses concise — associates need quick answers.
"""


# ─── Node function ─────────────────────────────────────────────────────────────

def inventory_agent_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: handles inventory/stock queries.
    Fetches real-time data from inventory API + enriches with LLM.
    """
    query    = state.sanitized_query or state.original_query
    store_id = state.store_id
    logger.info("[InventoryAgent] Processing inventory query store=%s", store_id)

    # ── Extract SKU/product identifier from query ─────────────────────────────
    sku_hint = _extract_sku(query)

    # ── Try real-time inventory API ───────────────────────────────────────────
    inventory_data: dict = {}
    api_error: str | None = None
    try:
        inventory_data = _circuit_breaker.call(_fetch_inventory, store_id, sku_hint)
    except Exception as exc:
        api_error = str(exc)
        logger.warning("[InventoryAgent] API unavailable: %s — falling back to RAG", exc)

    # ── Build context from RAG + live data ────────────────────────────────────
    context_block = _build_context_block(state.rag_context, inventory_data, api_error)

    prompt = f"""Store ID: {store_id}
SKU/Product hint: {sku_hint or "not specified"}

INVENTORY DATA:
{context_block}

ASSOCIATE QUESTION:
{query}

Provide a direct, accurate inventory answer."""

    try:
        client        = DeployAIClient(system_prompt=INVENTORY_SYSTEM_PROMPT)
        response_text = client.chat(prompt)
        confidence    = 0.9 if inventory_data else 0.5
    except Exception as exc:
        logger.error("[InventoryAgent] LLM call failed: %s", exc)
        response_text = (
            "Unable to retrieve inventory information right now. "
            "Please check the handheld scanner or ask a department manager."
        )
        confidence = 0.0

    result = AgentResult(
        agent_type = AgentType.INVENTORY,
        content    = response_text,
        confidence = confidence,
        sources    = ["real-time-inventory-api"] if inventory_data else ["rag-fallback"],
        metadata   = {
            "store_id":       store_id,
            "sku_hint":       sku_hint,
            "api_available":  bool(inventory_data),
            "circuit_state":  _circuit_breaker._state,
        },
    )

    return {
        "agent_results":   [result],
        "current_agent":   AgentType.INVENTORY,
        "agent_status":    "complete",
        "final_answer":    response_text,
        "confidence_score": confidence,
    }


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _fetch_inventory(store_id: str, sku: str | None) -> dict:
    """Call the inventory microservice REST API."""
    params: dict = {"storeId": store_id}
    if sku:
        params["sku"] = sku

    response = requests.get(
        f"{INVENTORY_API_URL}/inventory/check",
        params=params,
        timeout=5,
    )
    response.raise_for_status()
    return response.json()


def _extract_sku(query: str) -> str | None:
    """Extract SKU-like patterns from the query (e.g. SKU-12345, #12345, part 12345)."""
    import re
    patterns = [
        r"\bSKU[-:]?\s*(\w{4,12})\b",
        r"#(\d{4,10})\b",
        r"\bpart\s+(?:number\s+)?(\w{4,12})\b",
        r"\bitem\s+(?:number\s+)?(\d{4,10})\b",
        r"\bmodel\s+(\w{4,12})\b",
    ]
    for pat in patterns:
        m = re.search(pat, query, re.IGNORECASE)
        if m:
            return m.group(1)
    return None


def _build_context_block(
    rag_context: list[ContextEntry],
    inventory_data: dict,
    api_error: str | None,
) -> str:
    parts = []

    if inventory_data:
        parts.append(
            f"LIVE INVENTORY API:\n"
            f"  SKU:       {inventory_data.get('sku', 'N/A')}\n"
            f"  Product:   {inventory_data.get('productName', 'N/A')}\n"
            f"  Quantity:  {inventory_data.get('quantity', 'unknown')}\n"
            f"  Location:  Aisle {inventory_data.get('aisle', '?')}, Bay {inventory_data.get('bay', '?')}\n"
            f"  Status:    {inventory_data.get('status', 'unknown')}"
        )
    elif api_error:
        parts.append(f"LIVE INVENTORY API: Unavailable ({api_error})")

    if rag_context:
        rag_block = "\n\n".join(
            f"[RAG-{i}] {entry.source}: {entry.content}"
            for i, entry in enumerate(rag_context[:3], 1)
        )
        parts.append(f"PRODUCT KNOWLEDGE BASE:\n{rag_block}")

    return "\n\n".join(parts) if parts else "(No inventory data available)"

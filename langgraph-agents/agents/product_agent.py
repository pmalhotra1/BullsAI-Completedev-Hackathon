"""
Product Agent — Specialist for product specifications, pricing, and location.

Capabilities (role-gated):
  - All roles:              product specs, dimensions, materials, aisle location
  - senior_associate+:     pricing, margin information
  - store_manager+:        cost analysis, supplier info

Uses Deploy AI as LLM backend.
"""

from __future__ import annotations

import logging
from typing import Any

from state import (
    GraphState, AgentResult, AgentType, SafetyAction, RoleId, ContextEntry
)
from deploy_ai_client import DeployAIClient

logger = logging.getLogger(__name__)

# ─── Role-gated permission levels ─────────────────────────────────────────────

_PRICING_ROLES = {
    RoleId.SENIOR_ASSOCIATE,
    RoleId.DEPARTMENT_MANAGER,
    RoleId.STORE_MANAGER,
    RoleId.REGIONAL_MANAGER,
    RoleId.SYSTEM_ADMIN,
}

_COST_ROLES = {
    RoleId.STORE_MANAGER,
    RoleId.REGIONAL_MANAGER,
    RoleId.SYSTEM_ADMIN,
}

# ─── System prompt ─────────────────────────────────────────────────────────────

PRODUCT_SYSTEM_PROMPT = """You are a Product Specialist Agent for a retail store associate knowledge system
(think Home Depot / Lowe's). Your role is to provide accurate, concise product information.

STRICT RULES:
1. NEVER invent product specifications, load ratings, or measurements.
   Always say "please verify on the product label or manufacturer spec sheet" for critical specs.
2. For weight/load specifications, ALWAYS include: "⚠️ Verify load rating from manufacturer specs."
3. Keep answers brief and associate-friendly (they are helping customers on the floor).
4. If you don't have specific product data, say so clearly — don't hallucinate SKUs or specs.
5. Include aisle/bay location when available in the context.

Format responses as:
- Product name and SKU
- Key specs relevant to the question
- Aisle/location (if known)
- Any safety warnings
"""


# ─── Node function ─────────────────────────────────────────────────────────────

def product_agent_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: handles product-related queries.
    Returns partial state update with agent_results appended.
    """
    query    = state.sanitized_query or state.original_query
    role_id  = state.role_id
    store_id = state.store_id

    logger.info("[ProductAgent] Processing query for role=%s store=%s", role_id, store_id)

    # ── Build context from RAG results ────────────────────────────────────────
    context_block = _build_context_block(state.rag_context)

    # ── Role-based instruction modifier ───────────────────────────────────────
    role_modifier = _get_role_modifier(role_id)

    # ── Compose prompt ────────────────────────────────────────────────────────
    prompt = f"""Store: {store_id}
Associate Role: {role_id.value}
{role_modifier}

RETRIEVED PRODUCT CONTEXT:
{context_block}

ASSOCIATE QUESTION:
{query}

Provide a helpful, accurate response following the rules above."""

    # ── Call Deploy AI ─────────────────────────────────────────────────────────
    try:
        client = DeployAIClient(system_prompt=PRODUCT_SYSTEM_PROMPT)
        response_text = client.chat(prompt)
        confidence    = _estimate_confidence(response_text, state.rag_context)
    except Exception as exc:
        logger.error("[ProductAgent] LLM call failed: %s", exc)
        response_text = (
            "I'm unable to retrieve product information right now. "
            "Please check the product label directly or ask your department manager."
        )
        confidence = 0.0

    result = AgentResult(
        agent_type  = AgentType.PRODUCT,
        content     = response_text,
        confidence  = confidence,
        sources     = [c.source for c in state.rag_context if c.document_type == "product_spec"],
        metadata    = {
            "store_id":     store_id,
            "role_id":      role_id.value,
            "pricing_shown": role_id in _PRICING_ROLES,
            "costs_shown":   role_id in _COST_ROLES,
        },
    )

    logger.info("[ProductAgent] Completed. confidence=%.2f", confidence)

    return {
        "agent_results":  [result],
        "current_agent":  AgentType.PRODUCT,
        "agent_status":   "complete",
        "final_answer":   response_text,
        "confidence_score": confidence,
    }


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _build_context_block(rag_context: list[ContextEntry]) -> str:
    if not rag_context:
        return "(No product context retrieved — answer from general knowledge only)"
    parts = []
    for i, entry in enumerate(rag_context[:5], 1):  # top-5 chunks
        parts.append(
            f"[{i}] Source: {entry.source} (score={entry.score:.2f})\n{entry.content}"
        )
    return "\n\n".join(parts)


def _get_role_modifier(role_id: RoleId) -> str:
    if role_id in _COST_ROLES:
        return "ROLE NOTE: Include pricing, cost, and margin information if relevant."
    if role_id in _PRICING_ROLES:
        return "ROLE NOTE: Include pricing information if relevant. Do NOT include cost/margin."
    return "ROLE NOTE: Do NOT include pricing, cost, or margin information."


def _estimate_confidence(response: str, rag_context: list[ContextEntry]) -> float:
    """Rough confidence estimate based on context quality and response length."""
    if not rag_context:
        return 0.4  # No RAG → lower confidence
    avg_score = sum(c.score for c in rag_context) / len(rag_context)
    length_bonus = min(len(response) / 500, 0.2)
    return min(round(avg_score * 0.8 + length_bonus, 2), 1.0)

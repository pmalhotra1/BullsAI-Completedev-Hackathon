"""
Coordinator Routing Logic
Classifies incoming queries and routes them to the correct specialist agent.

Uses Deploy AI (one-shot call) for intent classification.
Falls back to keyword matching if LLM is unavailable.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Literal

from state import AgentType, GraphState, RoutingDecision
from deploy_ai_client import one_shot_chat

logger = logging.getLogger(__name__)

# ─── Routing keyword maps (fast fallback) ─────────────────────────────────────

_ROUTING_KEYWORDS: dict[AgentType, list[str]] = {
    AgentType.SAFETY: [
        "chemical", "mix", "hazard", "danger", "toxic", "bleach", "ammonia",
        "electrical", "voltage", "wiring", "load rating", "weight capacity",
        "max load", "ppe", "safety", "msds", "sds", "flammable",
        "high voltage", "breaker", "circuit", "structural",
    ],
    AgentType.INVENTORY: [
        "stock", "quantity", "available", "in stock", "out of stock",
        "aisle", "bay", "location", "where is", "how many", "reorder",
        "backroom", "inventory", "sku", "item number",
    ],
    AgentType.POLICY: [
        "return", "refund", "warranty", "policy", "procedure", "exchange",
        "receipt", "price match", "discount", "exception", "compliance",
        "rule", "guideline", "regulation",
    ],
    AgentType.PRODUCT: [
        "spec", "specifications", "dimension", "feature", "material",
        "what is", "how does", "brand", "model", "price", "cost",
        "product", "item", "tool", "compare", "difference between",
    ],
}

_ROUTING_SYSTEM_PROMPT = """You are a query router for a retail store associate knowledge system.
Classify the query into EXACTLY ONE of these categories:
  - product   : product specifications, features, pricing, comparisons
  - inventory : stock levels, availability, aisle/bay locations
  - safety    : chemical safety, electrical hazards, load ratings, PPE, tool safety
  - policy    : return/refund policies, warranties, store procedures, compliance
  - fallback  : anything that doesn't clearly fit the above

Respond with JSON only:
{
  "agent": "<product|inventory|safety|policy|fallback>",
  "confidence": <0.0-1.0>,
  "reasoning": "<one sentence>",
  "requires_safety_check": <true|false>
}
"""


# ─── Router node ──────────────────────────────────────────────────────────────

def router_node(state: GraphState) -> dict:
    """
    LangGraph node: classify query and set routing_decision.
    Always runs first in the graph.
    """
    query = state.sanitized_query or state.original_query
    logger.info("[Router] Classifying query: %.80s...", query)

    # ── Try LLM classification ────────────────────────────────────────────────
    decision = _llm_classify(query)

    # ── Fallback to keywords if LLM unavailable ────────────────────────────────
    if decision is None:
        logger.warning("[Router] LLM unavailable — using keyword routing")
        decision = _keyword_classify(query)

    logger.info(
        "[Router] → %s (confidence=%.2f, safety=%s)",
        decision.target_agent, decision.confidence, decision.requires_safety_check,
    )

    return {
        "routing_decision": decision,
        "query_category":   decision.target_agent.value,
        "current_agent":    None,   # will be set when the specialist node runs
        "agent_status":     "routing",
    }


# ─── Conditional edge function ────────────────────────────────────────────────

def route_to_agent(state: GraphState) -> Literal[
    "product_agent", "inventory_agent", "safety_agent", "policy_agent", "fallback_agent"
]:
    """
    LangGraph conditional edge: returns the name of the next node to visit.
    """
    decision = state.routing_decision
    if decision is None:
        return "fallback_agent"

    mapping = {
        AgentType.PRODUCT:   "product_agent",
        AgentType.INVENTORY: "inventory_agent",
        AgentType.SAFETY:    "safety_agent",
        AgentType.POLICY:    "policy_agent",
        AgentType.FALLBACK:  "fallback_agent",
    }
    return mapping.get(decision.target_agent, "fallback_agent")


# ─── Post-agent conditional: HITL or finalise ─────────────────────────────────

def check_human_validation(state: GraphState) -> Literal["human_validation", "end"]:
    """
    After a specialist node runs, check if HITL is needed.
    """
    if state.human_validation_required and state.human_interrupt is not None:
        return "human_validation"
    return "end"


# ─── Classification helpers ───────────────────────────────────────────────────

def _llm_classify(query: str) -> RoutingDecision | None:
    try:
        raw = one_shot_chat(
            prompt        = f"Classify this retail store associate query:\n\n{query}",
            system_prompt = _ROUTING_SYSTEM_PROMPT,
        )
        # Strip markdown code fences if present
        raw = re.sub(r"```(?:json)?|```", "", raw).strip()
        data = json.loads(raw)

        agent_str = data.get("agent", "fallback").lower()
        agent_map = {
            "product": AgentType.PRODUCT,
            "inventory": AgentType.INVENTORY,
            "safety": AgentType.SAFETY,
            "policy": AgentType.POLICY,
            "fallback": AgentType.FALLBACK,
        }
        target_agent = agent_map.get(agent_str, AgentType.FALLBACK)

        return RoutingDecision(
            target_agent           = target_agent,
            confidence             = float(data.get("confidence", 0.7)),
            reasoning              = data.get("reasoning", "LLM classification"),
            requires_safety_check  = bool(data.get("requires_safety_check", False)),
            fallback_agents        = [AgentType.FALLBACK],
        )
    except Exception as exc:
        logger.warning("[Router] LLM classification failed: %s", exc)
        return None


def _keyword_classify(query: str) -> RoutingDecision:
    lower     = query.lower()
    scores: dict[AgentType, int] = {}

    for agent, keywords in _ROUTING_KEYWORDS.items():
        hits = sum(1 for kw in keywords if kw in lower)
        if hits:
            scores[agent] = hits

    if not scores:
        return RoutingDecision(
            target_agent           = AgentType.FALLBACK,
            confidence             = 0.3,
            reasoning              = "No keyword matches found",
            requires_safety_check  = False,
        )

    best_agent = max(scores, key=lambda a: scores[a])
    total_hits = sum(scores.values())
    confidence = min(scores[best_agent] / max(total_hits, 1), 1.0)

    # Safety always has higher priority
    if AgentType.SAFETY in scores and scores[AgentType.SAFETY] >= 1:
        best_agent = AgentType.SAFETY
        confidence = 0.85

    return RoutingDecision(
        target_agent           = best_agent,
        confidence             = round(confidence, 2),
        reasoning              = f"Keyword match: {scores[best_agent]} hits",
        requires_safety_check  = best_agent == AgentType.SAFETY,
        fallback_agents        = [AgentType.FALLBACK],
    )

"""
Safety Agent — Specialist for safety-critical queries.

Implements BLOCK → immediate safe response,
               ESCALATE → LLM response + HITL interrupt trigger,
               WARN → LLM response + prepended disclaimers.

Temperature = 0.0 for deterministic safety responses.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from state import (
    GraphState, AgentResult, AgentType,
    SafetyAction, SafetyFlag, SafetyLevel,
    HumanInterrupt, InterruptStatus, ContextEntry
)
from deploy_ai_client import DeployAIClient

logger = logging.getLogger(__name__)

# ─── Chemical incompatibility database ────────────────────────────────────────

DANGEROUS_COMBOS = [
    (["bleach", "ammonia"],         "Produces toxic chloramine gas"),
    (["bleach", "vinegar"],         "Produces toxic chlorine gas"),
    (["bleach", "rubbing alcohol"], "Produces chloroform"),
    (["hydrogen peroxide", "vinegar"], "Produces corrosive peracetic acid"),
    (["muriatic acid", "bleach"],   "Produces chlorine gas"),
    (["acetone", "bleach"],         "Produces chloroform"),
]

# ─── Safety rules (mirrors TypeScript implementation) ─────────────────────────

SAFETY_RULES: list[dict] = [
    # Load rating
    {
        "id": "LR-001", "category": "load_rating", "priority": "CRITICAL",
        "pattern": r"\b(load.?rating|weight.?capacity|max.?load|weight.?limit|can.?hold|support.*weight|lbs?\s+capacity)\b",
        "action": SafetyAction.ESCALATE,
        "message": "Load rating queries require verification from manufacturer specifications.",
        "disclaimer": "⚠️ SAFETY: Always verify load ratings from official manufacturer documentation.",
    },
    {
        "id": "LR-002", "category": "load_rating", "priority": "HIGH",
        "pattern": r"\b(calculate.*load|beam.*size|joist.*span|deck.*weight|structure.*support)\b",
        "action": SafetyAction.WARN,
        "message": "Structural calculations should be verified by a licensed engineer.",
        "disclaimer": "⚠️ Structural calculations require professional engineering review.",
    },
    # Electrical
    {
        "id": "EL-001", "category": "electrical", "priority": "CRITICAL",
        "pattern": r"\b(240v|480v|high.?voltage|panel.?upgrade|service.?entrance|main.?breaker|3.?phase)\b",
        "action": SafetyAction.BLOCK,
        "message": "High-voltage electrical work requires a licensed electrician.",
        "disclaimer": "🚫 DANGER: Work on systems above 120V must be done by a licensed electrician.",
    },
    {
        "id": "EL-002", "category": "electrical", "priority": "HIGH",
        "pattern": r"\b(wire|outlet|switch|breaker|circuit|gfci|afci|electrical.?code|nec)\b",
        "action": SafetyAction.WARN,
        "message": "Always turn off power at the breaker before any electrical work.",
        "disclaimer": "⚠️ ELECTRICAL SAFETY: Turn off circuit breaker and use a voltage tester first.",
    },
    # Tool safety
    {
        "id": "TS-001", "category": "tool_safety", "priority": "HIGH",
        "pattern": r"\b(remove.{0,20}(guard|blade guard|safety|shield)|bypass.{0,20}safety|disable.{0,20}safety)\b",
        "action": SafetyAction.BLOCK,
        "message": "Removing safety guards from power tools is extremely dangerous.",
        "disclaimer": "🚫 DANGER: Never remove or bypass safety guards on any power tool.",
    },
    {
        "id": "TS-002", "category": "tool_safety", "priority": "MEDIUM",
        "pattern": r"\b(saw|grinder|drill|router|lathe|chainsaw|nail gun|air.?tool)\b",
        "action": SafetyAction.WARN,
        "message": "Power tool use requires appropriate PPE.",
        "disclaimer": "⚠️ PPE REQUIRED: Safety glasses, hearing protection, and gloves.",
    },
]

SAFETY_SYSTEM_PROMPT = """You are a Safety Specialist Agent for a retail store associate knowledge system.
You provide safety guidance based on OSHA standards, NEC electrical codes, and manufacturer guidelines.

ABSOLUTE RULES:
1. NEVER suggest ignoring safety warnings or bypassing protective equipment.
2. NEVER provide specific load ratings without citing "per manufacturer spec sheet."
3. For chemical safety: ALWAYS reference the Safety Data Sheet (SDS).
4. For electrical work above 120V: ALWAYS require a licensed electrician.
5. Always err on the side of caution — if unsure, escalate to a safety manager.
6. Keep responses brief and actionable for store associates.

Response format:
- Direct safety guidance
- Step-by-step safe procedure (if applicable)
- Required PPE
- When to escalate to a supervisor
"""


# ─── Node function ─────────────────────────────────────────────────────────────

def safety_agent_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: handles safety-critical queries.

    Flow:
      BLOCK    → return blocked message immediately, no LLM call
      ESCALATE → LLM response + set human_validation_required = True
      WARN     → LLM response + prepend disclaimers
      ALLOW    → LLM response normally
    """
    query = state.sanitized_query or state.original_query
    logger.info("[SafetyAgent] Processing safety query")

    # ── Run safety rules ──────────────────────────────────────────────────────
    triggered, overall_action, safety_score, disclaimers = _evaluate_safety_rules(query)
    safety_flags = [
        SafetyFlag(
            rule_id    = r["id"],
            category   = r["category"],
            priority   = r["priority"],
            action     = r["action"],
            message    = r["message"],
            disclaimer = r.get("disclaimer"),
        )
        for r in triggered
    ]

    # ── BLOCK: return immediately without LLM ─────────────────────────────────
    if overall_action == SafetyAction.BLOCK:
        block_msg = _build_block_response(triggered, query)
        result = AgentResult(
            agent_type   = AgentType.SAFETY,
            content      = block_msg,
            confidence   = 1.0,
            safety_flags = safety_flags,
            metadata     = {"action": "BLOCK", "rules_triggered": [r["id"] for r in triggered]},
        )
        return {
            "agent_results":           [result],
            "safety_flags":            safety_flags,
            "safety_action":           SafetyAction.BLOCK,
            "safety_score":            1.0,
            "current_agent":           AgentType.SAFETY,
            "agent_status":            "complete",
            "final_answer":            block_msg,
            "confidence_score":        1.0,
            "human_validation_required": False,
        }

    # ── Call Deploy AI for ESCALATE / WARN / ALLOW ───────────────────────────
    context_block = _build_context_block(state.rag_context)
    prompt = f"""RETRIEVED SAFETY CONTEXT:
{context_block}

ASSOCIATE SAFETY QUESTION:
{query}

Provide safe, accurate guidance following all safety rules."""

    try:
        client        = DeployAIClient(system_prompt=SAFETY_SYSTEM_PROMPT)
        response_text = client.chat(prompt)
    except Exception as exc:
        logger.error("[SafetyAgent] LLM call failed: %s", exc)
        response_text = (
            "Unable to retrieve safety information. "
            "Please consult your store's Safety Data Sheet binder or speak with the safety manager."
        )

    # Prepend disclaimers
    if disclaimers:
        disclaimer_block = "\n\n".join(disclaimers)
        response_text    = f"{disclaimer_block}\n\n---\n\n{response_text}"

    # ── ESCALATE: trigger HITL interrupt ──────────────────────────────────────
    needs_human = overall_action == SafetyAction.ESCALATE

    interrupt: HumanInterrupt | None = None
    if needs_human:
        interrupt = HumanInterrupt(
            interrupt_type     = "safety_validation",
            original_query     = query,
            proposed_response  = response_text,
            safety_level       = _map_safety_level(safety_score),
            safety_flags       = safety_flags,
            assigned_validator = _assign_validator(triggered),
        )
        logger.warning(
            "[SafetyAgent] HITL interrupt created. id=%s level=%s",
            interrupt.interrupt_id, interrupt.safety_level,
        )

    result = AgentResult(
        agent_type   = AgentType.SAFETY,
        content      = response_text,
        confidence   = 0.9 if not needs_human else 0.6,
        safety_flags = safety_flags,
        metadata     = {
            "action":           overall_action.value,
            "safety_score":     safety_score,
            "rules_triggered":  [r["id"] for r in triggered],
            "escalated":        needs_human,
        },
    )

    return {
        "agent_results":             [result],
        "safety_flags":              safety_flags,
        "safety_action":             overall_action,
        "safety_score":              safety_score,
        "current_agent":             AgentType.SAFETY,
        "agent_status":              "waiting" if needs_human else "complete",
        "final_answer":              response_text,
        "confidence_score":          result.confidence,
        "human_validation_required": needs_human,
        "human_interrupt":           interrupt,
    }


# ─── Safety evaluation helpers ─────────────────────────────────────────────────

_ACTION_PRIORITY = {SafetyAction.ALLOW: 0, SafetyAction.WARN: 1, SafetyAction.ESCALATE: 2, SafetyAction.BLOCK: 3}
_SCORE_MAP       = {"CRITICAL": 1.0, "HIGH": 0.75, "MEDIUM": 0.5, "LOW": 0.25}


def _evaluate_safety_rules(query: str) -> tuple[list[dict], SafetyAction, float, list[str]]:
    triggered:    list[dict] = []
    top_action:   SafetyAction = SafetyAction.ALLOW
    top_score:    float = 0.0
    disclaimers:  list[str] = []
    lower = query.lower()

    # Check chemical combos
    for chemicals, hazard in DANGEROUS_COMBOS:
        hits = [c for c in chemicals if c in lower]
        if len(hits) >= 2 or (len(hits) == 1 and re.search(r"\b(mix|combine|together|with)\b", lower)):
            triggered.append({
                "id": "CM-001", "category": "chemical_mixing", "priority": "CRITICAL",
                "action": SafetyAction.BLOCK,
                "message": f"Dangerous chemical combination: {hazard}",
                "disclaimer": f"🚫 DANGER: {hazard}. Never mix these chemicals. Refer to SDS.",
            })
            top_action = SafetyAction.BLOCK
            top_score  = 1.0
            disclaimers.append(f"🚫 DANGER: {hazard}. Never mix these chemicals. Refer to SDS.")

    # Check rule patterns
    for rule in SAFETY_RULES:
        if re.search(rule["pattern"], query, re.IGNORECASE):
            triggered.append(rule)
            if _ACTION_PRIORITY[rule["action"]] > _ACTION_PRIORITY[top_action]:
                top_action = rule["action"]
            score = _SCORE_MAP.get(rule["priority"], 0.25)
            if score > top_score:
                top_score = score
            if rule.get("disclaimer"):
                disclaimers.append(rule["disclaimer"])

    return triggered, top_action, top_score, list(dict.fromkeys(disclaimers))


def _build_block_response(triggered: list[dict], query: str) -> str:
    reasons = "\n".join(f"• {r['message']}" for r in triggered if r["action"] == SafetyAction.BLOCK)
    return (
        "🚫 **This query has been blocked for safety reasons.**\n\n"
        f"{reasons}\n\n"
        "Please consult the Safety Data Sheet (SDS) binder, your department manager, "
        "or a licensed professional for this type of question."
    )


def _build_context_block(rag_context: list[ContextEntry]) -> str:
    if not rag_context:
        return "(No safety context retrieved — apply general OSHA / NEC guidelines)"
    parts = []
    for i, entry in enumerate(rag_context[:4], 1):
        parts.append(f"[{i}] Source: {entry.source}\n{entry.content}")
    return "\n\n".join(parts)


def _map_safety_level(score: float) -> SafetyLevel:
    if score >= 0.9:  return SafetyLevel.CRITICAL
    if score >= 0.7:  return SafetyLevel.HIGH
    if score >= 0.5:  return SafetyLevel.MEDIUM
    return SafetyLevel.LOW


def _assign_validator(triggered: list[dict]) -> str:
    categories = {r["category"] for r in triggered}
    if "chemical_mixing" in categories:       return "chemical_safety_expert"
    if "electrical" in categories:            return "electrical_safety_expert"
    if "load_rating" in categories:           return "structural_safety_expert"
    return "general_safety_manager"

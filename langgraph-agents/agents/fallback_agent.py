"""
Fallback Agent — Handles unclassified or low-confidence queries.

Activated when:
  - No specialist agent matches with confidence >= 0.5
  - Routing fails or times out
  - All specialist agents return errors

Provides a graceful, helpful response that directs the associate
to the right resource without leaving them stranded.
"""

from __future__ import annotations

import logging
from typing import Any

from state import GraphState, AgentResult, AgentType
from deploy_ai_client import DeployAIClient

logger = logging.getLogger(__name__)

FALLBACK_SYSTEM_PROMPT = """You are a helpful retail store assistant. When a store associate's question
doesn't fit neatly into product, inventory, safety, or policy categories, you help them find the right resource.

RULES:
1. Be honest if you don't have specific information.
2. Always suggest a specific next step (who to ask, where to look).
3. For product questions: suggest the product label, manufacturer website, or department manager.
4. For safety questions: always default to "ask the safety manager" or "refer to SDS."
5. For policy questions: "the Policy Manual at the service desk."
6. Keep responses brief and action-oriented.
"""


def fallback_agent_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: graceful degradation when no specialist can handle the query.
    """
    query   = state.sanitized_query or state.original_query
    history = state.agent_results

    logger.info(
        "[FallbackAgent] Activated. Prior agents tried: %s",
        [r.agent_type.value for r in history],
    )

    # Build context from any prior agent results
    prior_context = _summarize_prior_results(history)

    prompt = f"""A store associate asked: "{query}"

Prior agent attempts:
{prior_context}

Please provide a helpful response and suggest the best next step."""

    try:
        client        = DeployAIClient(system_prompt=FALLBACK_SYSTEM_PROMPT)
        response_text = client.chat(prompt)
    except Exception as exc:
        logger.error("[FallbackAgent] LLM call failed: %s", exc)
        response_text = _static_fallback(query)

    result = AgentResult(
        agent_type = AgentType.FALLBACK,
        content    = response_text,
        confidence = 0.4,
        metadata   = {"prior_agents": [r.agent_type.value for r in history]},
    )

    return {
        "agent_results":   [result],
        "current_agent":   AgentType.FALLBACK,
        "agent_status":    "complete",
        "final_answer":    response_text,
        "confidence_score": 0.4,
    }


def _summarize_prior_results(results: list[AgentResult]) -> str:
    if not results:
        return "None — this is the first agent to handle the query."
    lines = [f"• {r.agent_type.value}: {r.error or 'low confidence / no match'}" for r in results]
    return "\n".join(lines)


def _static_fallback(query: str) -> str:
    return (
        "I wasn't able to find a specific answer to your question. "
        "Here are some resources that can help:\n\n"
        "• **Product questions**: Check the product label or ask your department manager\n"
        "• **Safety questions**: Refer to the SDS binder or contact the safety manager\n"
        "• **Policy questions**: Refer to the Policy Manual at the service desk\n"
        "• **Inventory questions**: Use the handheld scanner or check with receiving\n\n"
        "_If this is an urgent matter, please contact your store manager immediately._"
    )

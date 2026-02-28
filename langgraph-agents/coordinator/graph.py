"""
LangGraph Coordinator — Main Graph Definition
Store Associate Knowledge System

Graph topology:

  START
    │
    ▼
  [router_node]               ← classifies query → routing_decision
    │
    ▼  (conditional edge: route_to_agent)
    ├──► [product_agent_node]
    ├──► [inventory_agent_node]
    ├──► [safety_agent_node]
    ├──► [policy_agent_node]
    └──► [fallback_agent_node]
         │
         ▼  (conditional edge: check_human_validation)
         ├──► [human_validation_node]   ← interrupt() / resume
         │         │
         │         ▼
         │    [timeout_escalation_node] (if timed out)
         │
         └──► END

State persistence: MemorySaver (in-process) for dev,
                   RedisSaver checkpointer for production.
"""

from __future__ import annotations

import logging
import os
from typing import Any

from langgraph.graph import END, START, StateGraph
from langgraph.checkpoint.memory import MemorySaver

from state import GraphState

from agents.product_agent   import product_agent_node
from agents.safety_agent    import safety_agent_node
from agents.inventory_agent import inventory_agent_node
from agents.policy_agent    import policy_agent_node
from agents.fallback_agent  import fallback_agent_node

from coordinator.routing          import router_node, route_to_agent, check_human_validation
from coordinator.human_validation import (
    human_validation_node,
    timeout_escalation_node,
    check_interrupt_timeout,
)
from coordinator.session_manager  import session_manager

logger = logging.getLogger(__name__)


# ─── Graph builder ────────────────────────────────────────────────────────────

def build_graph(use_memory_checkpointer: bool = True) -> Any:
    """
    Construct and compile the LangGraph StateGraph.

    Args:
        use_memory_checkpointer: True → in-memory (dev/test),
                                 False → no checkpointing (stateless mode)
    Returns:
        Compiled LangGraph app.
    """
    graph = StateGraph(GraphState)

    # ── Add nodes ─────────────────────────────────────────────────────────────
    graph.add_node("router",               router_node)
    graph.add_node("product_agent",        product_agent_node)
    graph.add_node("inventory_agent",      inventory_agent_node)
    graph.add_node("safety_agent",         safety_agent_node)
    graph.add_node("policy_agent",         policy_agent_node)
    graph.add_node("fallback_agent",       fallback_agent_node)
    graph.add_node("human_validation",     human_validation_node)
    graph.add_node("timeout_escalation",   timeout_escalation_node)

    # ── Entry point ────────────────────────────────────────────────────────────
    graph.add_edge(START, "router")

    # ── Router → specialist agents (conditional) ──────────────────────────────
    graph.add_conditional_edges(
        "router",
        route_to_agent,
        {
            "product_agent":   "product_agent",
            "inventory_agent": "inventory_agent",
            "safety_agent":    "safety_agent",
            "policy_agent":    "policy_agent",
            "fallback_agent":  "fallback_agent",
        },
    )

    # ── All specialist agents → HITL check ───────────────────────────────────
    for agent_node in [
        "product_agent", "inventory_agent",
        "safety_agent",  "policy_agent", "fallback_agent",
    ]:
        graph.add_conditional_edges(
            agent_node,
            check_human_validation,
            {
                "human_validation": "human_validation",
                "end":              END,
            },
        )

    # ── Human validation → timeout check → escalation or end ─────────────────
    graph.add_conditional_edges(
        "human_validation",
        check_interrupt_timeout,
        {
            "human_validation":   "human_validation",
            "timeout_escalation": "timeout_escalation",
        },
    )
    graph.add_edge("timeout_escalation", END)

    # ── Compile ───────────────────────────────────────────────────────────────
    checkpointer = MemorySaver() if use_memory_checkpointer else None
    compiled = graph.compile(
        checkpointer       = checkpointer,
        interrupt_before   = ["human_validation"],   # pause BEFORE entering HITL node
    )

    logger.info("[Graph] LangGraph coordinator compiled successfully")
    return compiled


# ─── Query runner ─────────────────────────────────────────────────────────────

class SAKSCoordinator:
    """
    High-level coordinator interface.
    Manages LangGraph invocation, session persistence, and HITL resume.
    """

    def __init__(self, use_memory_checkpointer: bool = True) -> None:
        self._graph = build_graph(use_memory_checkpointer)

    # ── Process query ─────────────────────────────────────────────────────────

    def process_query(
        self,
        query:      str,
        user_id:    str,
        store_id:   str,
        role_id:    str,
        session_id: str | None = None,
        permissions: list[str] | None = None,
    ) -> dict[str, Any]:
        """
        Process a user query through the full agent graph.

        Returns a dict with:
          - final_answer:     str
          - confidence_score: float
          - agent_used:       str
          - safety_action:    str
          - human_required:   bool
          - interrupt_id:     str | None
          - session_id:       str
        """
        from state import GraphState, RoleId
        import uuid

        sid = session_id or str(uuid.uuid4())

        # ── Load existing session state from Redis if available ───────────────
        existing = session_manager.load_state(sid)

        initial_state = GraphState(
            session_id      = sid,
            user_id         = user_id,
            store_id        = store_id,
            role_id         = RoleId(role_id),
            permissions     = permissions or [],
            original_query  = query,
            sanitized_query = _sanitize(query),
        )

        config = {"configurable": {"thread_id": sid}}

        try:
            result_state = self._graph.invoke(initial_state.model_dump(), config)
        except Exception as exc:
            logger.error("[Coordinator] Graph execution failed: %s", exc)
            return self._error_response(query, sid, str(exc))

        # ── Persist updated state ─────────────────────────────────────────────
        try:
            updated = GraphState(**result_state)
            session_manager.save_state(updated)
            session_manager.refresh_ttl(sid)
        except Exception as exc:
            logger.warning("[Coordinator] State persistence failed: %s", exc)

        return self._format_response(result_state, sid)

    # ── Resume after HITL ─────────────────────────────────────────────────────

    def resume_after_validation(
        self,
        session_id:         str,
        validator_response: str,
    ) -> dict[str, Any]:
        """
        Resume a paused graph after human validator provides a decision.

        validator_response format:
          APPROVE             — use original proposed response
          REJECT              — block, ask associate to contact manager
          MODIFY:<new text>   — use the corrected response text
        """
        from langgraph.types import Command

        config = {"configurable": {"thread_id": session_id}}

        try:
            result_state = self._graph.invoke(
                Command(resume=validator_response),
                config,
            )
        except Exception as exc:
            logger.error("[Coordinator] Resume failed: %s", exc)
            return self._error_response("", session_id, str(exc))

        return self._format_response(result_state, session_id)

    # ── End session ───────────────────────────────────────────────────────────

    def end_session(self, session_id: str) -> None:
        """Clear session from Redis (call on logout)."""
        session_manager.delete_state(session_id)
        logger.info("[Coordinator] Session ended: %s", session_id)

    # ── Helpers ───────────────────────────────────────────────────────────────

    def _format_response(self, state: dict, session_id: str) -> dict[str, Any]:
        hi = state.get("human_interrupt")
        return {
            "final_answer":    state.get("final_answer", ""),
            "confidence_score": state.get("confidence_score", 0.0),
            "agent_used":      state.get("current_agent") or "unknown",
            "safety_action":   state.get("safety_action", "ALLOW"),
            "human_required":  bool(state.get("human_validation_required", False)),
            "interrupt_id":    hi.interrupt_id if hi and hasattr(hi, "interrupt_id") else None,
            "session_id":      session_id,
        }

    def _error_response(self, query: str, session_id: str, error: str) -> dict[str, Any]:
        return {
            "final_answer":     (
                "I encountered an issue processing your request. "
                "Please try again or contact your store manager."
            ),
            "confidence_score": 0.0,
            "agent_used":       "error",
            "safety_action":    "ALLOW",
            "human_required":   False,
            "interrupt_id":     None,
            "session_id":       session_id,
            "error":            error,
        }


# ─── Sanitization helper ──────────────────────────────────────────────────────

def _sanitize(query: str) -> str:
    """Basic query sanitization: strip HTML, SQL patterns, normalize whitespace."""
    import re
    query = re.sub(r"<[^>]+>", "", query)        # strip HTML tags
    query = re.sub(r"\s+", " ", query).strip()   # normalize whitespace
    # Block SQL injection patterns
    if re.search(r"(?:SELECT|INSERT|UPDATE|DELETE|DROP|UNION|--\s|;)", query, re.IGNORECASE):
        return "[sanitized query]"
    return query

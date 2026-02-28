"""
Human-in-the-Loop (HITL) System
Implements LangGraph interrupt/resume for safety-critical queries.

Flow:
  1. safety_agent_node sets human_validation_required=True + human_interrupt
  2. LangGraph hits interrupt() → pauses graph, saves checkpoint
  3. External validator reviews via API endpoint
  4. resume_graph() is called with validation decision
  5. Graph resumes from checkpoint with updated state

Interrupt timeout: 5 minutes → auto-escalate to store manager
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Literal

from langgraph.types import interrupt

from state import (
    GraphState, HumanInterrupt, InterruptStatus, SafetyAction
)

logger = logging.getLogger(__name__)

INTERRUPT_TIMEOUT_SECONDS = 300  # 5 minutes


# ─── Human validation node ────────────────────────────────────────────────────

def human_validation_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: pauses execution and waits for human validator input.

    Uses LangGraph's interrupt() primitive — the graph saves its checkpoint
    and resumes when resume_graph() is called externally (e.g. via API).

    The interrupt payload is a dict describing what the validator needs to review.
    On resume, the validator's response is injected back via Command(resume=...).
    """
    hi = state.human_interrupt
    if hi is None:
        logger.error("[HITL] human_validation_node called but no interrupt object in state")
        return {"agent_status": "error", "human_validation_required": False}

    logger.warning(
        "[HITL] Interrupting graph for human validation. interrupt_id=%s safety_level=%s",
        hi.interrupt_id, hi.safety_level,
    )

    # ── LangGraph interrupt() ─────────────────────────────────────────────────
    # This call raises an Interrupt exception internally.
    # The graph is paused here and resumes when the external caller provides
    # a resume value via: graph.invoke(Command(resume=validator_response), config)
    validator_response: str = interrupt({
        "interrupt_id":      hi.interrupt_id,
        "interrupt_type":    hi.interrupt_type,
        "query":             hi.original_query,
        "proposed_response": hi.proposed_response,
        "safety_level":      hi.safety_level.value,
        "safety_flags":      [f.model_dump() for f in hi.safety_flags],
        "assigned_validator": hi.assigned_validator,
        "instructions": (
            "Review the proposed response for safety accuracy. "
            "Reply with: APPROVE, REJECT, or MODIFY:<your corrected response>"
        ),
    })

    # ── Process validator response ─────────────────────────────────────────────
    logger.info("[HITL] Validator responded: %.120s", validator_response)
    decision, final_response = _parse_validator_response(
        validator_response, hi.proposed_response
    )

    updated_interrupt = hi.model_copy(update={
        "status":             decision,
        "validator_response": validator_response,
        "resolved_at":        datetime.now(timezone.utc),
    })

    if decision == InterruptStatus.REJECTED:
        final_response = (
            "⚠️ This response has been reviewed and requires specialist input. "
            "Please contact your store's safety manager for this question."
        )

    logger.info("[HITL] Validation complete. decision=%s", decision.value)

    return {
        "human_interrupt":           updated_interrupt,
        "human_validation_required": False,
        "human_validation_response": validator_response,
        "final_answer":              final_response,
        "agent_status":              "complete",
    }


# ─── Timeout handler ──────────────────────────────────────────────────────────

def check_interrupt_timeout(state: GraphState) -> Literal["human_validation", "timeout_escalation"]:
    """
    Conditional edge: check whether the interrupt has timed out.
    Called after re-entering the graph on a resume attempt.
    """
    hi = state.human_interrupt
    if hi is None:
        return "timeout_escalation"

    elapsed = (datetime.now(timezone.utc) - hi.created_at).total_seconds()
    if elapsed > INTERRUPT_TIMEOUT_SECONDS:
        logger.warning("[HITL] Interrupt timed out after %.0fs", elapsed)
        return "timeout_escalation"

    return "human_validation"


def timeout_escalation_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: called when a human validation interrupt times out.
    Auto-escalates to store manager and returns a safe response.
    """
    hi = state.human_interrupt

    escalation_msg = (
        "⚠️ **This question requires specialist review and has been escalated to your store manager.**\n\n"
        "The automated safety system could not obtain a timely validation response.\n"
        "Please speak with your department manager or safety coordinator directly."
    )

    logger.warning(
        "[HITL] Auto-escalating to store manager. interrupt_id=%s",
        hi.interrupt_id if hi else "unknown",
    )

    updated_interrupt = (
        hi.model_copy(update={
            "status":      InterruptStatus.ESCALATED,
            "resolved_at": datetime.now(timezone.utc),
        })
        if hi else None
    )

    return {
        "human_interrupt":           updated_interrupt,
        "human_validation_required": False,
        "final_answer":              escalation_msg,
        "agent_status":              "escalated",
        "safety_action":             SafetyAction.ESCALATE,
    }


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _parse_validator_response(
    raw: str,
    original_proposed: str,
) -> tuple[InterruptStatus, str]:
    """
    Parse the validator's reply into (InterruptStatus, final_response_text).

    Expected formats:
      APPROVE              → use original proposed response
      REJECT               → block response, ask associate to contact manager
      MODIFY:<new text>    → use the corrected text
    """
    upper = raw.strip().upper()

    if upper.startswith("APPROVE"):
        return InterruptStatus.APPROVED, original_proposed

    if upper.startswith("REJECT"):
        return InterruptStatus.REJECTED, ""

    if raw.strip().upper().startswith("MODIFY:"):
        modified = raw.strip()[len("MODIFY:"):].strip()
        if modified:
            return InterruptStatus.APPROVED, modified

    # Default: treat unknown response as approval with note
    logger.warning("[HITL] Unrecognised validator response format — treating as APPROVE")
    return InterruptStatus.APPROVED, original_proposed

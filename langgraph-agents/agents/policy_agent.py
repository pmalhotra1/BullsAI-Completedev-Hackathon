"""
Policy Agent — Return policies, warranties, procedures, and compliance.

Uses RAG to retrieve policy documents and answers questions about:
  - Return and refund policies
  - Product warranties
  - Store operating procedures
  - Safety compliance policies
"""

from __future__ import annotations

import logging
from typing import Any

from state import (
    GraphState, AgentResult, AgentType, ContextEntry
)
from deploy_ai_client import DeployAIClient

logger = logging.getLogger(__name__)

POLICY_SYSTEM_PROMPT = """You are a Policy Specialist Agent for a retail store associate knowledge system.
You provide accurate, up-to-date policy information to help associates serve customers correctly.

RULES:
1. Always cite the specific policy or procedure name when answering.
2. For return policies: always include the time window, receipt requirements, and exceptions.
3. For warranty questions: specify what is/isn't covered and the claims process.
4. If a policy has been recently updated, note that the associate should verify with a manager.
5. For compliance questions: give the clear policy requirement, not personal interpretation.
6. If a procedure requires manager approval, clearly state that.

Response format:
- Policy name / reference
- Key requirements / steps
- Exceptions or special cases
- Who to contact if unsure
"""


def policy_agent_node(state: GraphState) -> dict[str, Any]:
    """
    LangGraph node: handles policy, return, warranty, and procedure queries.
    """
    query    = state.sanitized_query or state.original_query
    role_id  = state.role_id
    store_id = state.store_id

    logger.info("[PolicyAgent] Processing policy query role=%s", role_id)

    context_block = _build_context_block(state.rag_context)

    prompt = f"""Store ID: {store_id}
Associate Role: {role_id.value}

RETRIEVED POLICY CONTEXT:
{context_block}

ASSOCIATE QUESTION:
{query}

Provide accurate policy guidance."""

    try:
        client        = DeployAIClient(system_prompt=POLICY_SYSTEM_PROMPT)
        response_text = client.chat(prompt)
        confidence    = _estimate_confidence(state.rag_context)
    except Exception as exc:
        logger.error("[PolicyAgent] LLM call failed: %s", exc)
        response_text = (
            "Unable to retrieve policy information right now. "
            "Please refer to the Policy Manual binder at the service desk or ask your store manager."
        )
        confidence = 0.0

    # Add compliance disclaimer for policy responses
    if _requires_manager_approval(query):
        response_text += (
            "\n\n_ℹ️ Note: This action may require manager approval. "
            "Verify with your department or store manager before proceeding._"
        )

    result = AgentResult(
        agent_type = AgentType.POLICY,
        content    = response_text,
        confidence = confidence,
        sources    = [c.source for c in state.rag_context if "policy" in c.document_type.lower()],
        metadata   = {
            "store_id": store_id,
            "role_id":  role_id.value,
        },
    )

    return {
        "agent_results":   [result],
        "current_agent":   AgentType.POLICY,
        "agent_status":    "complete",
        "final_answer":    response_text,
        "confidence_score": confidence,
    }


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _build_context_block(rag_context: list[ContextEntry]) -> str:
    if not rag_context:
        return "(No policy documents retrieved — answer from general retail policy knowledge)"
    parts = [
        f"[{i}] Policy: {entry.source} (relevance={entry.score:.2f})\n{entry.content}"
        for i, entry in enumerate(rag_context[:5], 1)
    ]
    return "\n\n".join(parts)


def _estimate_confidence(rag_context: list[ContextEntry]) -> float:
    if not rag_context:
        return 0.4
    avg = sum(c.score for c in rag_context) / len(rag_context)
    return round(min(avg, 1.0), 2)


def _requires_manager_approval(query: str) -> bool:
    """Flag queries that likely require supervisor sign-off."""
    import re
    approval_patterns = r"\b(override|exception|price.?match|refund.*without|return.*expired|comp(ensation)?|loss.?prevention)\b"
    return bool(re.search(approval_patterns, query, re.IGNORECASE))

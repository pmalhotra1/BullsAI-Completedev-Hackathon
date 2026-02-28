"""
LangGraph State Definition
Store Associate Knowledge System — Multi-Agent Graph State

Defines the typed state schema that flows through every node in the graph.
Follows the dual-layer memory design: L1 session context carried in-graph,
L2 store memory loaded externally and injected at query time.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import Enum
from typing import Annotated, Any, Optional
from operator import add

from langgraph.graph.message import add_messages
from langchain_core.messages import BaseMessage
from pydantic import BaseModel, Field


# ─── Enums ────────────────────────────────────────────────────────────────────

class AgentType(str, Enum):
    COORDINATOR   = "coordinator"
    PRODUCT       = "product"
    INVENTORY     = "inventory"
    SAFETY        = "safety"
    POLICY        = "policy"
    TRAINING      = "training"
    FALLBACK      = "fallback"
    HUMAN_VALIDATOR = "human_validator"


class SafetyAction(str, Enum):
    ALLOW    = "ALLOW"
    WARN     = "WARN"
    ESCALATE = "ESCALATE"
    BLOCK    = "BLOCK"


class SafetyLevel(str, Enum):
    LOW      = "low"
    MEDIUM   = "medium"
    HIGH     = "high"
    CRITICAL = "critical"


class InterruptStatus(str, Enum):
    PENDING   = "pending"
    APPROVED  = "approved"
    REJECTED  = "rejected"
    ESCALATED = "escalated"
    TIMED_OUT = "timed_out"


class RoleId(str, Enum):
    TRAINEE            = "trainee"
    ASSOCIATE          = "associate"
    SENIOR_ASSOCIATE   = "senior_associate"
    DEPARTMENT_MANAGER = "department_manager"
    STORE_MANAGER      = "store_manager"
    REGIONAL_MANAGER   = "regional_manager"
    SYSTEM_ADMIN       = "system_admin"


# ─── Sub-Models ───────────────────────────────────────────────────────────────

class SafetyFlag(BaseModel):
    rule_id:    str
    category:   str
    priority:   str  # CRITICAL | HIGH | MEDIUM | LOW
    action:     SafetyAction
    message:    str
    disclaimer: Optional[str] = None


class RoutingDecision(BaseModel):
    target_agent: AgentType
    confidence:   float          # 0.0–1.0
    reasoning:    str
    requires_safety_check: bool = False
    fallback_agents: list[AgentType] = Field(default_factory=list)


class AgentResult(BaseModel):
    agent_type:   AgentType
    content:      str
    confidence:   float
    sources:      list[str] = Field(default_factory=list)
    safety_flags: list[SafetyFlag] = Field(default_factory=list)
    metadata:     dict[str, Any] = Field(default_factory=dict)
    error:        Optional[str] = None


class HumanInterrupt(BaseModel):
    interrupt_id:       str = Field(default_factory=lambda: str(uuid.uuid4()))
    interrupt_type:     str  # safety_validation | policy_check | escalation
    original_query:     str
    proposed_response:  str
    safety_level:       SafetyLevel
    safety_flags:       list[SafetyFlag] = Field(default_factory=list)
    assigned_validator: Optional[str] = None
    status:             InterruptStatus = InterruptStatus.PENDING
    validator_response: Optional[str] = None
    validator_notes:    Optional[str] = None
    created_at:         datetime = Field(default_factory=datetime.utcnow)
    resolved_at:        Optional[datetime] = None
    timeout_seconds:    int = 300  # 5 minutes default


class ContextEntry(BaseModel):
    """A retrieved RAG chunk injected as context."""
    chunk_id:      str
    document_type: str
    content:       str
    score:         float
    source:        str
    safety_flags:  list[str] = Field(default_factory=list)
    metadata:      dict[str, Any] = Field(default_factory=dict)


class GraphMetadata(BaseModel):
    start_time:         datetime = Field(default_factory=datetime.utcnow)
    total_latency_ms:   Optional[float] = None
    nodes_visited:      list[str] = Field(default_factory=list)
    retry_count:        int = 0
    store_context_used: bool = False
    pii_detected:       bool = False
    pii_scrubbed:       bool = False


# ─── Main Graph State ─────────────────────────────────────────────────────────

class GraphState(BaseModel):
    """
    Central state object threaded through every LangGraph node.

    Reducers:
      - messages:     add_messages  (append-only LangChain messages)
      - rag_context:  list append   (accumulate retrieved chunks)
      - safety_flags: list append   (accumulate triggered rules)
      - agent_results:list append   (accumulate per-agent outputs)
    """

    # ── Core identifiers ──────────────────────────────────────────────────────
    session_id:     str = Field(default_factory=lambda: str(uuid.uuid4()))
    conversation_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id:        str = ""
    store_id:       str = ""
    role_id:        RoleId = RoleId.ASSOCIATE
    permissions:    list[str] = Field(default_factory=list)

    # ── LangChain messages (accumulate via add_messages reducer) ──────────────
    messages: Annotated[list[BaseMessage], add_messages] = Field(default_factory=list)

    # ── Query ─────────────────────────────────────────────────────────────────
    original_query:   str = ""
    sanitized_query:  str = ""
    query_category:   str = ""

    # ── Routing ───────────────────────────────────────────────────────────────
    routing_decision:  Optional[RoutingDecision] = None
    current_agent:     Optional[AgentType] = None
    agent_status:      str = "idle"  # idle | processing | waiting | complete | error

    # ── Agent results (append across turns) ──────────────────────────────────
    agent_results: Annotated[list[AgentResult], add] = Field(default_factory=list)

    # ── RAG context (append across agents) ───────────────────────────────────
    rag_context: Annotated[list[ContextEntry], add] = Field(default_factory=list)

    # ── Safety (append across agents) ────────────────────────────────────────
    safety_flags: Annotated[list[SafetyFlag], add] = Field(default_factory=list)
    safety_action:  SafetyAction = SafetyAction.ALLOW
    safety_score:   float = 0.0

    # ── Human-in-the-Loop ─────────────────────────────────────────────────────
    human_validation_required: bool = False
    human_interrupt:           Optional[HumanInterrupt] = None
    human_validation_response: Optional[str] = None

    # ── Final response ────────────────────────────────────────────────────────
    final_answer:    Optional[str] = None
    confidence_score: float = 0.0

    # ── Metadata ──────────────────────────────────────────────────────────────
    metadata: GraphMetadata = Field(default_factory=GraphMetadata)

    class Config:
        arbitrary_types_allowed = True


# ─── Serialization helpers ────────────────────────────────────────────────────

def state_to_dict(state: GraphState) -> dict:
    """Serialize state to Redis-safe dict (excludes LangChain message objects)."""
    d = state.model_dump(exclude={"messages"})
    d["messages"] = [
        {"type": m.type, "content": m.content if isinstance(m.content, str) else str(m.content)}
        for m in state.messages
    ]
    return d


def state_from_dict(data: dict) -> dict:
    """Deserialize state from Redis. Messages left as dicts for re-hydration."""
    return data

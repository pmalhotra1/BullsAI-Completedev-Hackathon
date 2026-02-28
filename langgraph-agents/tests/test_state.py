"""
Unit tests — state.py
Covers: GraphState defaults, Enums, HumanInterrupt, RoutingDecision,
        SafetyFlag, AgentResult, state_to_dict()
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

import uuid
from datetime import datetime

import pytest
from pydantic import ValidationError

from state import (
    GraphState,
    AgentType,
    SafetyAction,
    SafetyLevel,
    InterruptStatus,
    RoleId,
    SafetyFlag,
    RoutingDecision,
    AgentResult,
    HumanInterrupt,
    ContextEntry,
    GraphMetadata,
    state_to_dict,
)


# ─── Enum sanity checks ───────────────────────────────────────────────────────

class TestEnums:
    def test_agent_type_values(self):
        assert AgentType.SAFETY.value == "safety"
        assert AgentType.PRODUCT.value == "product"
        assert AgentType.FALLBACK.value == "fallback"

    def test_safety_action_ordering(self):
        # Just verify all expected members exist
        actions = {SafetyAction.ALLOW, SafetyAction.WARN, SafetyAction.ESCALATE, SafetyAction.BLOCK}
        assert len(actions) == 4

    def test_safety_level_values(self):
        assert SafetyLevel.CRITICAL.value == "critical"
        assert SafetyLevel.LOW.value == "low"

    def test_role_id_all_7_tiers(self):
        expected = {
            "trainee", "associate", "senior_associate",
            "department_manager", "store_manager",
            "regional_manager", "system_admin",
        }
        actual = {r.value for r in RoleId}
        assert actual == expected

    def test_interrupt_status_values(self):
        assert InterruptStatus.PENDING.value == "pending"
        assert InterruptStatus.APPROVED.value == "approved"
        assert InterruptStatus.TIMED_OUT.value == "timed_out"


# ─── SafetyFlag ───────────────────────────────────────────────────────────────

class TestSafetyFlag:
    def test_create_safety_flag(self):
        flag = SafetyFlag(
            rule_id="LR-001",
            category="load_rating",
            priority="CRITICAL",
            action=SafetyAction.ESCALATE,
            message="Load rating requires verification",
        )
        assert flag.rule_id == "LR-001"
        assert flag.action == SafetyAction.ESCALATE
        assert flag.disclaimer is None

    def test_safety_flag_with_disclaimer(self):
        flag = SafetyFlag(
            rule_id="EL-001",
            category="electrical",
            priority="CRITICAL",
            action=SafetyAction.BLOCK,
            message="High voltage work",
            disclaimer="🚫 Licensed electrician required",
        )
        assert flag.disclaimer == "🚫 Licensed electrician required"


# ─── RoutingDecision ──────────────────────────────────────────────────────────

class TestRoutingDecision:
    def test_create_routing_decision(self):
        dec = RoutingDecision(
            target_agent=AgentType.SAFETY,
            confidence=0.95,
            reasoning="Safety keywords detected",
            requires_safety_check=True,
        )
        assert dec.target_agent == AgentType.SAFETY
        assert dec.confidence == 0.95
        assert dec.requires_safety_check is True

    def test_routing_decision_default_fallback_agents(self):
        dec = RoutingDecision(
            target_agent=AgentType.PRODUCT,
            confidence=0.8,
            reasoning="Product specs query",
        )
        assert dec.fallback_agents == []

    def test_routing_decision_with_fallback_agents(self):
        dec = RoutingDecision(
            target_agent=AgentType.INVENTORY,
            confidence=0.7,
            reasoning="Inventory check",
            fallback_agents=[AgentType.FALLBACK],
        )
        assert AgentType.FALLBACK in dec.fallback_agents


# ─── AgentResult ──────────────────────────────────────────────────────────────

class TestAgentResult:
    def test_create_agent_result(self):
        result = AgentResult(
            agent_type=AgentType.PRODUCT,
            content="The DEWALT drill has a 20V motor.",
            confidence=0.9,
        )
        assert result.agent_type == AgentType.PRODUCT
        assert result.error is None
        assert result.safety_flags == []

    def test_agent_result_with_error(self):
        result = AgentResult(
            agent_type=AgentType.FALLBACK,
            content="Service unavailable",
            confidence=0.0,
            error="LLM timeout",
        )
        assert result.error == "LLM timeout"


# ─── HumanInterrupt ───────────────────────────────────────────────────────────

class TestHumanInterrupt:
    def test_create_human_interrupt(self):
        hi = HumanInterrupt(
            interrupt_type="safety_validation",
            original_query="What is the load rating?",
            proposed_response="The shelf holds 500 lbs.",
            safety_level=SafetyLevel.HIGH,
        )
        assert hi.status == InterruptStatus.PENDING
        assert hi.timeout_seconds == 300
        assert hi.interrupt_id is not None
        # Should be a valid UUID
        uuid.UUID(hi.interrupt_id)

    def test_human_interrupt_uuid_unique(self):
        hi1 = HumanInterrupt(
            interrupt_type="safety_validation",
            original_query="q1",
            proposed_response="r1",
            safety_level=SafetyLevel.LOW,
        )
        hi2 = HumanInterrupt(
            interrupt_type="safety_validation",
            original_query="q2",
            proposed_response="r2",
            safety_level=SafetyLevel.LOW,
        )
        assert hi1.interrupt_id != hi2.interrupt_id

    def test_human_interrupt_default_status(self):
        hi = HumanInterrupt(
            interrupt_type="policy_check",
            original_query="return policy?",
            proposed_response="90 days return.",
            safety_level=SafetyLevel.LOW,
        )
        assert hi.status == InterruptStatus.PENDING
        assert hi.resolved_at is None


# ─── GraphState ───────────────────────────────────────────────────────────────

class TestGraphState:
    def test_default_state_creation(self):
        state = GraphState()
        assert state.role_id == RoleId.ASSOCIATE
        assert state.safety_action == SafetyAction.ALLOW
        assert state.safety_score == 0.0
        assert state.human_validation_required is False
        assert state.agent_status == "idle"
        assert state.messages == []
        assert state.rag_context == []
        assert state.safety_flags == []
        assert state.agent_results == []

    def test_session_id_auto_generated(self):
        state1 = GraphState()
        state2 = GraphState()
        assert state1.session_id != state2.session_id
        # Must be valid UUID
        uuid.UUID(state1.session_id)

    def test_state_with_explicit_values(self):
        state = GraphState(
            user_id="emp-001",
            store_id="store-042",
            role_id=RoleId.SENIOR_ASSOCIATE,
            original_query="What is the load rating?",
            safety_action=SafetyAction.ESCALATE,
            safety_score=1.0,
            human_validation_required=True,
        )
        assert state.user_id == "emp-001"
        assert state.role_id == RoleId.SENIOR_ASSOCIATE
        assert state.safety_action == SafetyAction.ESCALATE

    def test_state_role_id_accepts_string(self):
        """RoleId is a str Enum — should accept string value."""
        state = GraphState(role_id="trainee")
        assert state.role_id == RoleId.TRAINEE

    def test_state_invalid_role_raises(self):
        with pytest.raises((ValidationError, ValueError)):
            GraphState(role_id="super_admin")

    def test_metadata_auto_created(self):
        state = GraphState()
        assert isinstance(state.metadata, GraphMetadata)
        assert isinstance(state.metadata.start_time, datetime)


# ─── state_to_dict ────────────────────────────────────────────────────────────

class TestStateToDict:
    def test_returns_dict(self):
        state = GraphState(user_id="emp-001", store_id="store-042")
        d = state_to_dict(state)
        assert isinstance(d, dict)

    def test_dict_excludes_langgraph_messages_directly(self):
        """messages key should be present but serialized as simple dicts."""
        state = GraphState(user_id="emp-001")
        d = state_to_dict(state)
        assert "messages" in d
        # Should be a list (empty for default state)
        assert isinstance(d["messages"], list)

    def test_dict_preserves_core_fields(self):
        state = GraphState(
            user_id="emp-001",
            store_id="store-042",
            original_query="test query",
        )
        d = state_to_dict(state)
        assert d["user_id"] == "emp-001"
        assert d["store_id"] == "store-042"
        assert d["original_query"] == "test query"

    def test_dict_is_json_serializable(self):
        """Verify the dict can be serialized to JSON (critical for Redis storage)."""
        import json
        state = GraphState(
            user_id="emp-001",
            role_id=RoleId.ASSOCIATE,
            safety_action=SafetyAction.ALLOW,
        )
        d = state_to_dict(state)
        # Should not raise
        serialized = json.dumps(d, default=str)
        assert isinstance(serialized, str)

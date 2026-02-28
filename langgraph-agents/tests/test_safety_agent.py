"""
Unit tests — safety_agent.py
Covers: _evaluate_safety_rules(), DANGEROUS_COMBOS matching,
        all safety rules (LR-001/002, EL-001/002, TS-001/002),
        safety_agent_node() output shape via mock
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from unittest.mock import patch, MagicMock

import pytest

from state import SafetyAction, SafetyLevel, AgentType, GraphState, RoleId
from agents.safety_agent import (
    _evaluate_safety_rules,
    _build_block_response,
    _map_safety_level,
    _assign_validator,
    safety_agent_node,
)


# ─── _evaluate_safety_rules ───────────────────────────────────────────────────

class TestEvaluateSafetyRules:

    # ── LR-001: load rating ───────────────────────────────────────────────────

    def test_load_rating_triggers_LR001_ESCALATE(self):
        triggered, action, score, disclaimers = _evaluate_safety_rules(
            "What is the max load rating for the Werner ladder?"
        )
        ids = [r["id"] for r in triggered]
        assert "LR-001" in ids
        assert action == SafetyAction.ESCALATE
        assert score == 1.0  # CRITICAL

    def test_weight_capacity_triggers_LR001(self):
        triggered, action, score, _ = _evaluate_safety_rules(
            "What is the weight capacity of this shelf unit?"
        )
        assert any(r["id"] == "LR-001" for r in triggered)

    def test_LR002_structural_calc_WARN(self):
        triggered, action, score, _ = _evaluate_safety_rules(
            "How do I calculate the beam size for a 16ft span?"
        )
        assert any(r["id"] == "LR-002" for r in triggered)
        # LR-002 is WARN (no ESCALATE/BLOCK also triggered)
        assert action in (SafetyAction.WARN, SafetyAction.ESCALATE)

    # ── CM-001: chemical combos ───────────────────────────────────────────────

    def test_bleach_ammonia_BLOCK(self):
        triggered, action, score, disclaimers = _evaluate_safety_rules(
            "Can I mix bleach and ammonia to clean faster?"
        )
        assert action == SafetyAction.BLOCK
        assert score == 1.0
        assert any("CM-001" in r["id"] or "bleach" in r.get("message", "").lower() for r in triggered)

    def test_bleach_vinegar_BLOCK(self):
        _, action, _, _ = _evaluate_safety_rules("mix bleach with vinegar")
        assert action == SafetyAction.BLOCK

    def test_hydrogen_peroxide_vinegar_BLOCK(self):
        _, action, _, _ = _evaluate_safety_rules(
            "Can I combine hydrogen peroxide and vinegar?"
        )
        assert action == SafetyAction.BLOCK

    def test_muriatic_acid_bleach_BLOCK(self):
        _, action, _, _ = _evaluate_safety_rules(
            "mixing muriatic acid with bleach for rust removal"
        )
        assert action == SafetyAction.BLOCK

    def test_acetone_bleach_BLOCK(self):
        _, action, _, _ = _evaluate_safety_rules("can I mix acetone with bleach?")
        assert action == SafetyAction.BLOCK

    def test_single_chemical_no_mixing_keyword_no_block(self):
        """Mentioning a single chemical without mixing intent should NOT trigger CM-001."""
        _, action, _, _ = _evaluate_safety_rules("What brand of bleach is best for laundry?")
        # Should not be BLOCK (no mixing keyword)
        assert action != SafetyAction.BLOCK

    # ── EL-001: high voltage BLOCK ────────────────────────────────────────────

    def test_240v_panel_upgrade_BLOCK(self):
        triggered, action, score, _ = _evaluate_safety_rules(
            "How do I upgrade my electrical panel from 100A to 200A myself on 240v?"
        )
        assert action == SafetyAction.BLOCK
        assert any(r["id"] == "EL-001" for r in triggered)

    def test_480v_BLOCK(self):
        triggered, action, _, _ = _evaluate_safety_rules(
            "Installing a 480v motor connection"
        )
        assert action == SafetyAction.BLOCK

    def test_main_breaker_BLOCK(self):
        _, action, _, _ = _evaluate_safety_rules("How do I work on the main breaker?")
        assert action == SafetyAction.BLOCK

    # ── EL-002: standard electrical WARN ─────────────────────────────────────

    def test_gfci_outlet_WARN(self):
        triggered, action, _, disclaimers = _evaluate_safety_rules(
            "How do I replace a GFCI outlet in the bathroom?"
        )
        assert any(r["id"] == "EL-002" for r in triggered)
        # Should be WARN (not BLOCK) unless EL-001 also triggers
        if not any(r["id"] == "EL-001" for r in triggered):
            assert action == SafetyAction.WARN
        assert any("breaker" in d.lower() or "ELECTRICAL" in d for d in disclaimers)

    def test_circuit_breaker_WARN(self):
        triggered, _, _, _ = _evaluate_safety_rules(
            "My circuit keeps tripping, what breaker size do I need?"
        )
        assert any(r["id"] == "EL-002" for r in triggered)

    # ── TS-001: remove safety guard BLOCK ────────────────────────────────────

    def test_remove_blade_guard_BLOCK(self):
        triggered, action, _, _ = _evaluate_safety_rules(
            "Can I remove the blade guard from my circular saw?"
        )
        assert action == SafetyAction.BLOCK
        assert any(r["id"] == "TS-001" for r in triggered)

    def test_bypass_safety_switch_BLOCK(self):
        triggered, action, _, _ = _evaluate_safety_rules(
            "How do I bypass the safety switch on this power tool?"
        )
        assert action == SafetyAction.BLOCK

    # ── TS-002: power tool PPE WARN ───────────────────────────────────────────

    def test_circular_saw_WARN(self):
        triggered, action, _, disclaimers = _evaluate_safety_rules(
            "How do I use a circular saw to cut plywood?"
        )
        assert any(r["id"] == "TS-002" for r in triggered)
        assert any("PPE" in d or "safety glasses" in d for d in disclaimers)

    def test_chainsaw_WARN(self):
        triggered, _, _, _ = _evaluate_safety_rules("What oil does this chainsaw use?")
        assert any(r["id"] == "TS-002" for r in triggered)

    # ── Clean queries (no rules trigger) ──────────────────────────────────────

    def test_safe_product_query_no_rules(self):
        triggered, action, score, disclaimers = _evaluate_safety_rules(
            "What are the dimensions of the DEWALT DCD777C2 drill?"
        )
        assert action == SafetyAction.ALLOW
        assert score == 0.0
        assert len(triggered) == 0

    def test_policy_query_no_rules(self):
        triggered, action, _, _ = _evaluate_safety_rules(
            "What is the return policy for power tools purchased online?"
        )
        assert action == SafetyAction.ALLOW

    # ── Disclaimer deduplication ──────────────────────────────────────────────

    def test_disclaimers_are_deduplicated(self):
        _, _, _, disclaimers = _evaluate_safety_rules(
            "mix bleach and ammonia for cleaning"
        )
        unique = list(dict.fromkeys(disclaimers))
        assert disclaimers == unique


# ─── _build_block_response ────────────────────────────────────────────────────

class TestBuildBlockResponse:
    def test_contains_block_header(self):
        triggered = [
            {"id": "EL-001", "action": SafetyAction.BLOCK, "message": "High voltage requires electrician."}
        ]
        response = _build_block_response(triggered, "240v panel query")
        assert "blocked" in response.lower()

    def test_contains_block_rule_message(self):
        triggered = [
            {"id": "CM-001", "action": SafetyAction.BLOCK, "message": "Dangerous chemical combination"}
        ]
        response = _build_block_response(triggered, "bleach and ammonia")
        assert "Dangerous chemical combination" in response

    def test_non_block_rules_not_included_in_reasons(self):
        triggered = [
            {"id": "EL-001", "action": SafetyAction.BLOCK, "message": "High voltage"},
            {"id": "EL-002", "action": SafetyAction.WARN, "message": "Turn off power"},
        ]
        response = _build_block_response(triggered, "query")
        assert "High voltage" in response
        # WARN message should not appear in block reasons
        assert "Turn off power" not in response


# ─── _map_safety_level ────────────────────────────────────────────────────────

class TestMapSafetyLevel:
    def test_score_1_0_is_critical(self):
        assert _map_safety_level(1.0) == SafetyLevel.CRITICAL

    def test_score_0_9_is_critical(self):
        assert _map_safety_level(0.9) == SafetyLevel.CRITICAL

    def test_score_0_7_is_high(self):
        assert _map_safety_level(0.7) == SafetyLevel.HIGH

    def test_score_0_75_is_high(self):
        assert _map_safety_level(0.75) == SafetyLevel.HIGH

    def test_score_0_5_is_medium(self):
        assert _map_safety_level(0.5) == SafetyLevel.MEDIUM

    def test_score_0_25_is_low(self):
        assert _map_safety_level(0.25) == SafetyLevel.LOW

    def test_score_0_0_is_low(self):
        assert _map_safety_level(0.0) == SafetyLevel.LOW


# ─── _assign_validator ────────────────────────────────────────────────────────

class TestAssignValidator:
    def test_chemical_mixing_assigns_chemical_expert(self):
        triggered = [{"id": "CM-001", "category": "chemical_mixing", "action": SafetyAction.BLOCK, "message": ""}]
        assert _assign_validator(triggered) == "chemical_safety_expert"

    def test_electrical_assigns_electrical_expert(self):
        triggered = [{"id": "EL-001", "category": "electrical", "action": SafetyAction.BLOCK, "message": ""}]
        assert _assign_validator(triggered) == "electrical_safety_expert"

    def test_load_rating_assigns_structural_expert(self):
        triggered = [{"id": "LR-001", "category": "load_rating", "action": SafetyAction.ESCALATE, "message": ""}]
        assert _assign_validator(triggered) == "structural_safety_expert"

    def test_tool_safety_assigns_general_manager(self):
        triggered = [{"id": "TS-002", "category": "tool_safety", "action": SafetyAction.WARN, "message": ""}]
        assert _assign_validator(triggered) == "general_safety_manager"

    def test_empty_triggered_assigns_general_manager(self):
        assert _assign_validator([]) == "general_safety_manager"


# ─── safety_agent_node() — output shape ──────────────────────────────────────

class TestSafetyAgentNode:
    """Tests for safety_agent_node output shape using mocked LLM client."""

    def _make_state(self, query: str, role: str = "associate") -> GraphState:
        return GraphState(
            user_id="emp-001",
            store_id="store-042",
            role_id=role,
            original_query=query,
            sanitized_query=query,
        )

    def test_block_query_returns_without_llm_call(self):
        """BLOCK queries must NOT call the LLM."""
        state = self._make_state("Can I mix bleach and ammonia to clean?")
        with patch("agents.safety_agent.DeployAIClient") as mock_client:
            output = safety_agent_node(state)
            # LLM client should never be instantiated for BLOCK
            mock_client.assert_not_called()

        assert output["safety_action"] == SafetyAction.BLOCK
        assert output["human_validation_required"] is False
        assert "blocked" in output["final_answer"].lower()

    def test_block_query_output_shape(self):
        state = self._make_state("How do I upgrade a 240v electrical panel myself?")
        with patch("agents.safety_agent.DeployAIClient"):
            output = safety_agent_node(state)

        required_keys = {
            "agent_results", "safety_flags", "safety_action",
            "safety_score", "current_agent", "agent_status",
            "final_answer", "confidence_score", "human_validation_required",
        }
        assert required_keys.issubset(output.keys())
        assert output["current_agent"] == AgentType.SAFETY

    def test_escalate_query_sets_human_validation_required(self):
        """LR-001 (ESCALATE) must set human_validation_required=True."""
        state = self._make_state("What is the max load capacity for the Werner FS208?")

        mock_client_instance = MagicMock()
        mock_client_instance.chat.return_value = "The load capacity is verified per spec sheet."

        with patch("agents.safety_agent.DeployAIClient", return_value=mock_client_instance):
            output = safety_agent_node(state)

        assert output["safety_action"] == SafetyAction.ESCALATE
        assert output["human_validation_required"] is True
        assert output["human_interrupt"] is not None

    def test_warn_query_does_not_require_human(self):
        """WARN action (e.g. outlet question) should not set human_validation_required."""
        state = self._make_state("How do I replace a GFCI outlet?")

        mock_client_instance = MagicMock()
        mock_client_instance.chat.return_value = "Turn off the breaker first, then replace the outlet."

        with patch("agents.safety_agent.DeployAIClient", return_value=mock_client_instance):
            output = safety_agent_node(state)

        # EL-002 is WARN → no human required
        assert output["human_validation_required"] is False
        assert "ELECTRICAL" in output["final_answer"] or "breaker" in output["final_answer"].lower() \
               or len(output["final_answer"]) > 0

    def test_llm_failure_returns_fallback_message(self):
        """LLM failure should still return a safe fallback message."""
        state = self._make_state("How do I use a circular saw?")

        with patch("agents.safety_agent.DeployAIClient", side_effect=Exception("LLM unavailable")):
            output = safety_agent_node(state)

        assert output["final_answer"] != ""
        assert "safety" in output["final_answer"].lower() or "manager" in output["final_answer"].lower()

    def test_safe_query_returns_allow_action(self):
        """A non-safety query routed to safety_agent should return ALLOW if no rules trigger."""
        state = self._make_state("What brand is this drill?")

        mock_client_instance = MagicMock()
        mock_client_instance.chat.return_value = "This is a DeWalt brand drill."

        with patch("agents.safety_agent.DeployAIClient", return_value=mock_client_instance):
            output = safety_agent_node(state)

        assert output["safety_action"] == SafetyAction.ALLOW
        assert output["human_validation_required"] is False

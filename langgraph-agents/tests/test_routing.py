"""
Unit tests — coordinator/routing.py
Covers: _keyword_classify(), route_to_agent(), check_human_validation()
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from unittest.mock import patch

import pytest

from state import AgentType, GraphState, RoutingDecision, HumanInterrupt, SafetyLevel, InterruptStatus
from coordinator.routing import (
    _keyword_classify,
    route_to_agent,
    check_human_validation,
)


# ─── _keyword_classify ────────────────────────────────────────────────────────

class TestKeywordClassify:

    def test_safety_keywords_route_to_safety(self):
        decision = _keyword_classify("Can I mix bleach and ammonia for cleaning?")
        assert decision.target_agent == AgentType.SAFETY

    def test_safety_has_priority_over_product(self):
        """Even if product and safety keywords both appear, safety wins."""
        decision = _keyword_classify("What is the load rating and spec of this drill?")
        assert decision.target_agent == AgentType.SAFETY

    def test_inventory_keywords_route_to_inventory(self):
        decision = _keyword_classify("How many units of SKU-48291 are in stock in aisle 5?")
        assert decision.target_agent == AgentType.INVENTORY

    def test_policy_keywords_route_to_policy(self):
        decision = _keyword_classify("What is the return policy for power tools bought online?")
        assert decision.target_agent == AgentType.POLICY

    def test_product_keywords_route_to_product(self):
        decision = _keyword_classify("What are the specs and dimensions of the DEWALT drill model DCD777?")
        assert decision.target_agent == AgentType.PRODUCT

    def test_no_keywords_route_to_fallback(self):
        decision = _keyword_classify("zzz completely unrelated nonsense query qxqxq")
        assert decision.target_agent == AgentType.FALLBACK

    def test_fallback_has_low_confidence(self):
        decision = _keyword_classify("xyzzy frobozz")
        assert decision.confidence == 0.3

    def test_safety_decision_has_requires_safety_check(self):
        decision = _keyword_classify("What is the weight capacity of this ladder?")
        assert decision.requires_safety_check is True

    def test_product_decision_requires_safety_check_false(self):
        decision = _keyword_classify("What is the price of this drill model DCD777?")
        assert decision.requires_safety_check is False

    def test_confidence_bounded_0_to_1(self):
        decision = _keyword_classify("in stock available quantity aisle bay inventory")
        assert 0.0 <= decision.confidence <= 1.0

    def test_returns_routing_decision_model(self):
        decision = _keyword_classify("What is the cost of this product?")
        assert isinstance(decision, RoutingDecision)
        assert decision.reasoning is not None

    def test_electrical_keywords_route_to_safety(self):
        decision = _keyword_classify("how to wire a GFCI breaker circuit?")
        assert decision.target_agent == AgentType.SAFETY

    def test_warranty_keywords_route_to_policy(self):
        decision = _keyword_classify("Is this item covered under warranty policy?")
        assert decision.target_agent == AgentType.POLICY


# ─── route_to_agent ───────────────────────────────────────────────────────────

class TestRouteToAgent:

    def _make_state_with_decision(self, target: AgentType) -> GraphState:
        state = GraphState(user_id="emp-001", store_id="store-042")
        state = state.model_copy(update={
            "routing_decision": RoutingDecision(
                target_agent=target,
                confidence=0.9,
                reasoning="test",
            )
        })
        return state

    def test_routes_to_product_agent(self):
        state = self._make_state_with_decision(AgentType.PRODUCT)
        assert route_to_agent(state) == "product_agent"

    def test_routes_to_inventory_agent(self):
        state = self._make_state_with_decision(AgentType.INVENTORY)
        assert route_to_agent(state) == "inventory_agent"

    def test_routes_to_safety_agent(self):
        state = self._make_state_with_decision(AgentType.SAFETY)
        assert route_to_agent(state) == "safety_agent"

    def test_routes_to_policy_agent(self):
        state = self._make_state_with_decision(AgentType.POLICY)
        assert route_to_agent(state) == "policy_agent"

    def test_routes_to_fallback_agent(self):
        state = self._make_state_with_decision(AgentType.FALLBACK)
        assert route_to_agent(state) == "fallback_agent"

    def test_none_decision_routes_to_fallback(self):
        """If routing_decision is None, must fall back to fallback_agent."""
        state = GraphState(user_id="emp-001", store_id="store-042")
        assert state.routing_decision is None
        assert route_to_agent(state) == "fallback_agent"

    def test_unknown_agent_type_defaults_to_fallback(self):
        """Any unmapped AgentType should still route to fallback."""
        state = self._make_state_with_decision(AgentType.HUMAN_VALIDATOR)
        assert route_to_agent(state) == "fallback_agent"


# ─── check_human_validation ───────────────────────────────────────────────────

class TestCheckHumanValidation:

    def _make_state(self, human_required: bool, has_interrupt: bool) -> GraphState:
        interrupt = None
        if has_interrupt:
            interrupt = HumanInterrupt(
                interrupt_type="safety_validation",
                original_query="What is the load rating?",
                proposed_response="The shelf holds 500 lbs.",
                safety_level=SafetyLevel.HIGH,
            )
        state = GraphState(user_id="emp-001")
        state = state.model_copy(update={
            "human_validation_required": human_required,
            "human_interrupt": interrupt,
        })
        return state

    def test_returns_human_validation_when_both_flags_set(self):
        state = self._make_state(human_required=True, has_interrupt=True)
        assert check_human_validation(state) == "human_validation"

    def test_returns_end_when_not_required(self):
        state = self._make_state(human_required=False, has_interrupt=False)
        assert check_human_validation(state) == "end"

    def test_returns_end_when_required_but_no_interrupt_object(self):
        """human_validation_required=True but no interrupt object → end."""
        state = self._make_state(human_required=True, has_interrupt=False)
        assert check_human_validation(state) == "end"

    def test_returns_end_when_interrupt_but_not_required(self):
        """Interrupt exists but flag is False → end."""
        state = self._make_state(human_required=False, has_interrupt=True)
        assert check_human_validation(state) == "end"

    def test_returns_end_for_default_state(self):
        """Fresh state should always route to end."""
        state = GraphState()
        assert check_human_validation(state) == "end"

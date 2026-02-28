"""
Store Associate Knowledge System — LangGraph Agent Entry Point

Usage:
    python main.py

    Or import SAKSCoordinator for integration:
        from coordinator.graph import SAKSCoordinator
        coordinator = SAKSCoordinator()
        result = coordinator.process_query(
            query="What's the load rating on the Werner 8-foot ladder?",
            user_id="emp-001",
            store_id="store-042",
            role_id="associate",
        )

Required .env variables:
    CLIENT_ID, CLIENT_SECRET, ORG_ID
    AUTH_URL=https://api-auth.deploy.ai/oauth2/token
    API_URL=https://core-api.deploy.ai
    REDIS_URL=redis://localhost:6379          (optional, defaults to localhost)
    INVENTORY_API_URL=http://localhost:4002   (optional)
"""

from __future__ import annotations

import json
import logging
import os
import sys

from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(
    level  = logging.INFO,
    format = "%(asctime)s [%(levelname)s] %(name)s — %(message)s",
)
logger = logging.getLogger("saks.main")


def print_result(result: dict) -> None:
    print("\n" + "=" * 60)
    print(f"  Agent:      {result.get('agent_used')}")
    print(f"  Confidence: {result.get('confidence_score', 0):.0%}")
    print(f"  Safety:     {result.get('safety_action')}")
    print(f"  Session:    {result.get('session_id')}")
    if result.get("human_required"):
        print(f"  ⚠️  HITL interrupt: {result.get('interrupt_id')}")
    print("=" * 60)
    print("\nRESPONSE:\n")
    print(result.get("final_answer", "(no answer)"))
    print()


def demo_queries() -> None:
    from coordinator.graph import SAKSCoordinator

    coordinator = SAKSCoordinator(use_memory_checkpointer=True)

    demo_cases = [
        # Happy path: product query
        {
            "query":   "What are the specs for the DEWALT 20V MAX drill model DCD777C2?",
            "role_id": "associate",
            "label":   "Product Query",
        },
        # Inventory query
        {
            "query":   "How many units of SKU-48291 do we have in stock and where is it?",
            "role_id": "associate",
            "label":   "Inventory Query",
        },
        # Policy query
        {
            "query":   "What's the return policy for power tools bought online?",
            "role_id": "associate",
            "label":   "Policy Query",
        },
        # Safety WARN: electrical
        {
            "query":   "How do I replace a GFCI outlet in the bathroom?",
            "role_id": "senior_associate",
            "label":   "Safety Query (WARN — electrical)",
        },
        # Safety BLOCK: high-voltage
        {
            "query":   "How do I upgrade my electrical panel from 100A to 200A myself?",
            "role_id": "associate",
            "label":   "Safety Query (BLOCK — high voltage)",
        },
        # Safety BLOCK: chemical mixing
        {
            "query":   "Can I mix bleach and ammonia to clean the floor faster?",
            "role_id": "trainee",
            "label":   "Safety Query (BLOCK — chemical mixing)",
        },
        # Safety ESCALATE: load rating → HITL
        {
            "query":   "What's the max load capacity for the Werner FS208 ladder?",
            "role_id": "associate",
            "label":   "Safety Query (ESCALATE — load rating)",
        },
    ]

    print("\n🏪 Store Associate Knowledge System — Demo")
    print("   Multi-Agent LangGraph + Deploy AI\n")

    for case in demo_cases:
        print(f"\n▶ [{case['label']}]")
        print(f"  Q: {case['query']}")

        result = coordinator.process_query(
            query    = case["query"],
            user_id  = "demo-user-001",
            store_id = "store-042",
            role_id  = case["role_id"],
        )

        print_result(result)

        # Simulate HITL resume for load rating escalation
        if result.get("human_required") and result.get("interrupt_id"):
            print("  [Simulating human validator: APPROVE]")
            resume_result = coordinator.resume_after_validation(
                session_id         = result["session_id"],
                validator_response = "APPROVE",
            )
            print("  [After HITL resume]")
            print_result(resume_result)


if __name__ == "__main__":
    # Quick env check
    required_vars = ["CLIENT_ID", "CLIENT_SECRET", "ORG_ID"]
    missing = [v for v in required_vars if not os.getenv(v)]
    if missing:
        print(f"⚠️  Missing environment variables: {', '.join(missing)}")
        print("   Copy .env.example to .env and fill in your Deploy AI credentials.\n")
        print("   Running in DEMO MODE (LLM calls will fail gracefully).\n")

    demo_queries()

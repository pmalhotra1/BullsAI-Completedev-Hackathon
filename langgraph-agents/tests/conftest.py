"""
Pytest configuration for LangGraph agent unit tests.
Sets up sys.path and shared fixtures.
"""
import sys
import os

# Ensure langgraph-agents root is on path for all test modules
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

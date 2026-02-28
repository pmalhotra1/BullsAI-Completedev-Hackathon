"""
Deploy AI LLM Client
Wraps the Deploy AI REST API (OAuth2 client-credentials + chat API)
and exposes a synchronous `chat()` helper used by all agents.

Environment variables required (.env):
  CLIENT_ID       — OAuth2 client ID
  CLIENT_SECRET   — OAuth2 client secret
  ORG_ID          — Deploy AI organisation ID
  AUTH_URL        — https://api-auth.deploy.ai/oauth2/token
  API_URL         — https://core-api.deploy.ai
"""

from __future__ import annotations

import os
import time
import logging
from functools import lru_cache
from typing import Optional

import requests
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

AUTH_URL = os.getenv("AUTH_URL", "https://api-auth.deploy.ai/oauth2/token")
API_URL  = os.getenv("API_URL",  "https://core-api.deploy.ai")
ORG_ID   = os.getenv("ORG_ID",  "")

# Token cache: (access_token, expiry_epoch)
_token_cache: tuple[str, float] | None = None


# ─── Authentication ────────────────────────────────────────────────────────────

def get_access_token(force_refresh: bool = False) -> str:
    """
    Obtain (or return cached) OAuth2 access token using client_credentials flow.
    Token is cached for its validity period minus a 60-second safety margin.
    """
    global _token_cache

    if not force_refresh and _token_cache:
        token, expiry = _token_cache
        if time.time() < expiry:
            return token

    client_id     = os.getenv("CLIENT_ID", "")
    client_secret = os.getenv("CLIENT_SECRET", "")

    if not client_id or not client_secret:
        raise EnvironmentError(
            "CLIENT_ID and CLIENT_SECRET must be set in environment / .env file"
        )

    response = requests.post(
        AUTH_URL,
        data={
            "grant_type":    "client_credentials",
            "client_id":     client_id,
            "client_secret": client_secret,
        },
        timeout=15,
    )
    response.raise_for_status()

    payload      = response.json()
    access_token = payload["access_token"]
    expires_in   = payload.get("expires_in", 3600)

    _token_cache = (access_token, time.time() + expires_in - 60)
    return access_token


# ─── Chat Management ───────────────────────────────────────────────────────────

def create_chat(access_token: str, agent_id: str = "GPT_4O", stream: bool = False) -> str:
    """Create a new Deploy AI chat session and return the chat ID."""
    headers = {
        "accept":        "application/json",
        "Content-Type":  "application/json",
        "Authorization": f"Bearer {access_token}",
        "X-Org":         ORG_ID,
    }
    payload = {"agentId": agent_id, "stream": stream}

    response = requests.post(
        f"{API_URL}/chats",
        headers=headers,
        json=payload,
        timeout=15,
    )
    if response.status_code != 200:
        raise RuntimeError(
            f"Failed to create chat: {response.status_code} {response.text}"
        )
    return response.json()["id"]


def send_message(
    access_token: str,
    chat_id: str,
    content: str,
    stream: bool = False,
) -> str:
    """Send a message to an existing Deploy AI chat and return the text reply."""
    headers = {
        "X-Org":         ORG_ID,
        "Authorization": f"Bearer {access_token}",
        "Content-Type":  "application/json",
    }
    payload = {
        "chatId": chat_id,
        "stream": stream,
        "content": [{"type": "text", "value": content}],
    }

    response = requests.post(
        f"{API_URL}/messages",
        headers=headers,
        json=payload,
        timeout=60,
    )
    if response.status_code != 200:
        raise RuntimeError(
            f"Failed to send message: {response.status_code} {response.text}"
        )
    return response.json()["content"][0]["value"]


# ─── High-Level Helper ─────────────────────────────────────────────────────────

class DeployAIClient:
    """
    Stateful client that maintains one chat session per agent instance.
    Automatically handles token refresh and chat session lifecycle.

    Usage:
        client = DeployAIClient(agent_id="GPT_4O")
        reply  = client.chat("What is the load rating for SKU-12345?")
    """

    def __init__(
        self,
        agent_id: str = "GPT_4O",
        system_prompt: Optional[str] = None,
    ) -> None:
        self.agent_id      = agent_id
        self.system_prompt = system_prompt
        self._chat_id: Optional[str] = None

    def _ensure_session(self) -> tuple[str, str]:
        """Return (access_token, chat_id), creating session if needed."""
        token = get_access_token()

        if self._chat_id is None:
            self._chat_id = create_chat(token, agent_id=self.agent_id)
            logger.debug("Created Deploy AI chat session: %s", self._chat_id)

            # Inject system prompt as first message if provided
            if self.system_prompt:
                send_message(token, self._chat_id, self.system_prompt)

        return token, self._chat_id

    def chat(self, user_message: str) -> str:
        """Send a message and return the assistant reply."""
        try:
            token, chat_id = self._ensure_session()
            return send_message(token, chat_id, user_message)
        except Exception as exc:
            logger.error("Deploy AI call failed: %s", exc)
            raise

    def new_session(self) -> None:
        """Force a new chat session (e.g. after a context reset)."""
        self._chat_id = None


# ─── One-shot helper (stateless) ──────────────────────────────────────────────

def one_shot_chat(prompt: str, system_prompt: Optional[str] = None) -> str:
    """
    Single-turn chat: creates a fresh session, sends prompt, returns reply.
    Use for routing / classification calls that don't need conversation memory.
    """
    token   = get_access_token()
    chat_id = create_chat(token)

    if system_prompt:
        send_message(token, chat_id, system_prompt)

    return send_message(token, chat_id, prompt)

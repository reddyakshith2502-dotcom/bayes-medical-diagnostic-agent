"""Expose root_agent for Google ADK CLI/Web discovery (`adk web`, `adk run`)."""

from . import agent
from .agent import root_agent

__all__ = ["agent", "root_agent"]

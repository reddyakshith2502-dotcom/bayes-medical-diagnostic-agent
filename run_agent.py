"""Standalone CLI runner for the Bayesian Medical Diagnostic Agent (Google ADK).

Usage:
    python run_agent.py
    python run_agent.py "A test has 99% sensitivity, 95% specificity, and 1% prevalence. Patient tested positive."
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types

# Ensure .env is loaded before importing root_agent
load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

from bayes_agent import root_agent  # noqa: E402

APP_NAME = "bayes_medical_diagnostic_app"
USER_ID = "student_user"
SESSION_ID = "practical_2_session"


def _check_api_key() -> None:
    api_key = os.getenv("GOOGLE_API_KEY", "").strip()
    if not api_key or api_key == "your_google_api_key_here":
        print(
            "ERROR: GOOGLE_API_KEY is not set.\n"
            "Open bayes_medical_agent/.env and replace 'your_google_api_key_here' "
            "with your Gemini API key from https://aistudio.google.com/app/apikey\n"
            "Or set it in PowerShell:  $env:GOOGLE_API_KEY='your_key'"
        )
        sys.exit(1)


async def _ask_once(runner: Runner, prompt: str) -> None:
    message = types.Content(role="user", parts=[types.Part(text=prompt)])
    async for event in runner.run_async(
        user_id=USER_ID,
        session_id=SESSION_ID,
        new_message=message,
    ):
        if event.is_final_response() and event.content and event.content.parts:
            for part in event.content.parts:
                if getattr(part, "text", None):
                    print(f"\nAgent:\n{part.text}\n")


async def main() -> None:
    _check_api_key()

    session_service = InMemorySessionService()
    await session_service.create_session(
        app_name=APP_NAME,
        user_id=USER_ID,
        session_id=SESSION_ID,
    )
    runner = Runner(
        agent=root_agent,
        app_name=APP_NAME,
        session_service=session_service,
    )

    if len(sys.argv) > 1:
        query = " ".join(sys.argv[1:])
        print(f"You: {query}")
        await _ask_once(runner, query)
        return

    print("=" * 68)
    print("Bayesian Medical Diagnostic Agent (Google ADK)")
    print(f"Model: {root_agent.model}")
    print("Type your question (or 'exit' to quit).")
    print("Example: Sensitivity 99%, Specificity 95%, Prevalence 1%, tested positive.")
    print("=" * 68)

    while True:
        try:
            prompt = input("\nYou: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nExiting.")
            break

        if not prompt:
            continue
        if prompt.lower() in {"exit", "quit", "q"}:
            print("Goodbye.")
            break

        await _ask_once(runner, prompt)


if __name__ == "__main__":
    asyncio.run(main())

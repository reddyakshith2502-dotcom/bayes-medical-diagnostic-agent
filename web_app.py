"""FastAPI web server for the Bayesian Medical Diagnostic Agent (Google ADK)."""

from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

load_dotenv(BASE_DIR / ".env", override=False)

from bayes_agent import root_agent  # noqa: E402
from bayes_agent.bayes_tools import (  # noqa: E402
    calculate_bayesian_diagnosis,
    calculate_sequential_tests,
    sensitivity_analysis,
)
from google.adk.runners import Runner  # noqa: E402
from google.adk.sessions import InMemorySessionService  # noqa: E402
from google.genai import types  # noqa: E402

APP_NAME = "bayes_medical_web_app"
_session_service = InMemorySessionService()
_runner = Runner(
    agent=root_agent,
    app_name=APP_NAME,
    session_service=_session_service,
)
_adk_env_lock = asyncio.Lock()

app = FastAPI(
    title="Bayesian Medical Diagnostic Agent",
    description="Interactive Bayes' theorem diagnostic studio powered by Google ADK and Gemini.",
    version="1.0.0",
)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def _has_env_api_key() -> bool:
    key = os.getenv("GOOGLE_API_KEY", "").strip()
    return bool(key and key != "your_google_api_key_here")


class CalculateRequest(BaseModel):
    sensitivity: float = Field(..., ge=0.0, le=100.0)
    specificity: float = Field(..., ge=0.0, le=100.0)
    prevalence: float = Field(..., ge=0.0, le=100.0)
    test_result: str = Field(default="positive")
    population_size: int = Field(default=10000, ge=1, le=10_000_000)
    is_percentage: bool = Field(default=True)
    disease_name: str = Field(default="the condition")


class SequentialRequest(BaseModel):
    sensitivity: float = Field(..., ge=0.0, le=100.0)
    specificity: float = Field(..., ge=0.0, le=100.0)
    prior_prevalence: float = Field(..., ge=0.0, le=100.0)
    test_results: list[str] = Field(default_factory=lambda: ["positive", "positive"])
    is_percentage: bool = Field(default=True)


class CurveRequest(BaseModel):
    sensitivity: float = Field(..., ge=0.0, le=100.0)
    specificity: float = Field(..., ge=0.0, le=100.0)
    prevalence_values: list[float] | None = None
    is_percentage: bool = Field(default=True)


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    session_id: str | None = None
    api_key: str | None = None


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "agent_name": root_agent.name,
        "model": str(root_agent.model),
        "env_api_key_configured": _has_env_api_key(),
    }


@app.post("/api/calculate")
async def api_calculate(req: CalculateRequest) -> dict[str, Any]:
    result = calculate_bayesian_diagnosis(
        sensitivity=req.sensitivity,
        specificity=req.specificity,
        prevalence=req.prevalence,
        test_result=req.test_result,
        population_size=req.population_size,
        is_percentage=req.is_percentage,
        disease_name=req.disease_name.strip() or "the condition",
    )
    if result.get("status") != "success":
        raise HTTPException(status_code=400, detail=result.get("error", "Invalid input"))
    return result


@app.post("/api/sequential")
async def api_sequential(req: SequentialRequest) -> dict[str, Any]:
    result = calculate_sequential_tests(
        sensitivity=req.sensitivity,
        specificity=req.specificity,
        prior_prevalence=req.prior_prevalence,
        test_results=req.test_results,
        is_percentage=req.is_percentage,
    )
    if result.get("status") != "success":
        raise HTTPException(status_code=400, detail=result.get("error", "Invalid input"))
    return result


@app.post("/api/curve")
async def api_curve(req: CurveRequest) -> dict[str, Any]:
    default_pcts = [
        0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 3.0, 5.0, 7.5, 10.0, 15.0,
        20.0, 25.0, 30.0, 40.0, 50.0, 60.0, 70.0, 80.0, 90.0, 95.0, 100.0,
    ]
    values = req.prevalence_values if req.prevalence_values else (
        default_pcts if req.is_percentage else [v / 100.0 for v in default_pcts]
    )
    result = sensitivity_analysis(
        sensitivity=req.sensitivity,
        specificity=req.specificity,
        prevalence_values=values,
        is_percentage=req.is_percentage,
    )
    if result.get("status") != "success":
        raise HTTPException(status_code=400, detail=result.get("error", "Invalid input"))
    return result


async def _ensure_session(user_id: str, session_id: str) -> None:
    existing = await _session_service.get_session(
        app_name=APP_NAME,
        user_id=user_id,
        session_id=session_id,
    )
    if existing is None:
        await _session_service.create_session(
            app_name=APP_NAME,
            user_id=user_id,
            session_id=session_id,
        )


@app.post("/api/chat")
async def api_chat(req: ChatRequest) -> dict[str, Any]:
    override_key = (req.api_key or "").strip()
    if not override_key and not _has_env_api_key():
        raise HTTPException(
            status_code=400,
            detail=(
                "Missing GOOGLE_API_KEY. Paste your Gemini API key in the top-right "
                "API Key box (session-only) or set GOOGLE_API_KEY in bayes_medical_agent/.env."
            ),
        )

    session_id = (req.session_id or "").strip() or f"web_{uuid.uuid4().hex[:10]}"
    user_id = "web_user"
    await _ensure_session(user_id, session_id)

    message = types.Content(role="user", parts=[types.Part(text=req.message.strip())])
    tool_calls: list[dict[str, Any]] = []
    final_texts: list[str] = []

    async with _adk_env_lock:
        previous_key = os.environ.get("GOOGLE_API_KEY")
        if override_key:
            os.environ["GOOGLE_API_KEY"] = override_key
        try:
            async for event in _runner.run_async(
                user_id=user_id,
                session_id=session_id,
                new_message=message,
            ):
                if event.content and event.content.parts:
                    for part in event.content.parts:
                        fn_call = getattr(part, "function_call", None)
                        if fn_call is not None:
                            tool_calls.append(
                                {
                                    "type": "call",
                                    "name": getattr(fn_call, "name", "tool"),
                                    "args": dict(getattr(fn_call, "args", {}) or {}),
                                }
                            )
                        fn_resp = getattr(part, "function_response", None)
                        if fn_resp is not None:
                            tool_calls.append(
                                {
                                    "type": "response",
                                    "name": getattr(fn_resp, "name", "tool"),
                                    "response": getattr(fn_resp, "response", None),
                                }
                            )
                        if event.is_final_response() and getattr(part, "text", None):
                            final_texts.append(part.text)
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Agent execution failed: {exc}",
            ) from exc
        finally:
            if override_key:
                if previous_key is None:
                    os.environ.pop("GOOGLE_API_KEY", None)
                else:
                    os.environ["GOOGLE_API_KEY"] = previous_key

    reply = "\n\n".join(t.strip() for t in final_texts if t.strip())
    if not reply:
        reply = "The agent completed without returning a text response. Please try rephrasing your question."

    return {
        "status": "success",
        "session_id": session_id,
        "reply": reply,
        "tool_calls": tool_calls,
        "model": str(root_agent.model),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000, reload=False)

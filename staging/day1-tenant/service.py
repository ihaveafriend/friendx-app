"""Isolated staging Day1 tenant worker.
Reuses /opt/friend-day1/backend/app/advisor.py model call path read-only,
without touching live /opt/friend-day1 or live friend_day1.db.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
import sys
from pathlib import Path
from typing import Any, Literal, Optional

DAY1_BACKEND = Path(os.environ.get("DAY1_BACKEND_DIR", "/opt/friend-day1/backend"))
if str(DAY1_BACKEND) not in sys.path:
    sys.path.insert(0, str(DAY1_BACKEND))

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from app.advisor import (
    _build_system_prompt,
    _invoke_provider,
    _parse_chat_response,
    _strip_search_bluff,
    default_advisor_provider,
    resolve_provider,
)
from app.config import Settings
from app.models import AdvisorChatRequest, AdvisorHistoryItem, Memory
from app.web_search import build_search_query, search_web_snippets, should_search_web

logger = logging.getLogger("day1-tenant-staging")
app = FastAPI(title="FriendX Day1 Tenant Staging Worker", version="0.1.0-staging")

INTERNAL_TOKEN_ENV = "DAY1_TENANT_INTERNAL_TOKEN"


def _load_settings() -> Settings:
    env_file = DAY1_BACKEND / ".env"
    s = Settings(_env_file=str(env_file)) if env_file.is_file() else Settings()
    ds = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if ds:
        s.deepseek_api_key = ds
        if os.environ.get("DAY1_FORCE_PROVIDER", "").strip().lower() == "deepseek":
            s.gemini_api_key = ""
            s.anthropic_api_key = ""
            s.openai_api_key = "" 
    dm = os.environ.get("DEEPSEEK_MODEL", "").strip()
    if dm:
        s.deepseek_model = dm
    return s


def require_internal_token(
    x_internal_service_token: Optional[str] = Header(default=None),
) -> None:
    expected = os.environ.get(INTERNAL_TOKEN_ENV, "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="internal service token not configured")
    if not x_internal_service_token or not hmac.compare_digest(x_internal_service_token, expected):
        raise HTTPException(status_code=401, detail="unauthorized internal call")


class HistoryMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8000)


class TenantMemoryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=128)
    category: Literal["profile", "project", "pitfall", "rule"] = "profile"
    fact: str = Field(min_length=1, max_length=500)


class TenantChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=8000)
    history: list[HistoryMessage] = Field(default_factory=list, max_length=40)
    memories: list[TenantMemoryIn] = Field(default_factory=list, max_length=40)
    advisor_name: Optional[str] = Field(default="Day1 教练", max_length=40)


@app.get("/health")
def health() -> dict[str, Any]:
    settings = _load_settings()
    forced = os.environ.get("DAY1_FORCE_PROVIDER", "").strip().lower()
    if forced == "deepseek" and settings.deepseek_api_key.strip():
        provider, ready = ("deepseek", True)
    else:
        provider, ready = default_advisor_provider(settings)
    mock = os.environ.get("DAY1_STAGING_MOCK_MODEL") == "1"
    return {
        "status": "ok",
        "mode": "mock" if mock else "live-model-path",
        "advisor_provider": "mock" if mock else provider,
        "advisor_ready": True if mock else ready,
    }


async def _run_tenant_chat(payload: TenantChatRequest, emit) -> dict[str, Any]:
    mock = os.environ.get("DAY1_STAGING_MOCK_MODEL") == "1"
    await emit("memory", "正在读取你的个人记忆…")

    if mock:
        await emit("thinking", "正在思考回复…")
        mem_facts = [m.fact for m in payload.memories]
        reply = f"收到你的消息：{payload.message[:120]}"
        if mem_facts:
            reply += f"（已参考 {len(mem_facts)} 条个人记忆）"
        new_mems: list[dict[str, str]] = []
        if "记住：" in payload.message:
            fact = payload.message.split("记住：", 1)[1].strip()[:80]
            if fact:
                new_mems.append({"category": "profile", "fact": fact})
        return {
            "provider": "mock",
            "model": "staging-mock-v1",
            "reply": reply,
            "captured_memories": new_mems,
            "search_sources": [],
        }

    settings = _load_settings()
    forced = os.environ.get("DAY1_FORCE_PROVIDER", "").strip().lower()
    req = AdvisorChatRequest(
        mode="evaluate",
        message=payload.message.strip(),
        advisor_name=(payload.advisor_name or "Day1 教练").strip(),
        history=[AdvisorHistoryItem(role=h.role, content=h.content) for h in payload.history],
        provider=forced if forced in ("deepseek", "openai", "groq") else None,
        model=settings.deepseek_model if forced == "deepseek" else None,
    )
    resolved = resolve_provider(settings, req)
    mem_objs = [
        Memory(
            id=m.id,
            text=m.fact,
            fact=m.fact,
            category=m.category,
            status="active",
            created_at="",
            updated_at="",
        )
        for m in payload.memories
    ]

    web_snippets: list[dict[str, str]] = []
    search_attempted = False
    searched_query = ""
    if should_search_web(req.message, req.history):
        search_attempted = True
        searched_query = build_search_query(req.message, req.history, "")
        await emit("search", f"正在联网搜索「{searched_query}」…", query=searched_query)
        try:
            web_snippets = await search_web_snippets(searched_query, limit=5, timeout=6.0)
        except Exception as exc:
            logger.warning("tenant web search failed: %s", exc)
            web_snippets = []
        await emit(
            "search_done",
            f"已查到 {len(web_snippets)} 条资料，正在整理回复…" if web_snippets else "未查到最新网页资料，正在基于经验回复…",
            source_count=len(web_snippets),
        )
    else:
        await emit("thinking", "正在结合你的情况思考…")

    system_prompt = _build_system_prompt(
        req,
        memories=mem_objs,
        knowledge_hits=[],
        intel_hits=[],
        web_snippets=web_snippets,
        search_attempted=search_attempted,
        searched_query=searched_query,
    ) + "\n\n【多用户模式】当前对话对象是普通个人用户，请自然称呼对方为「你」，不要称呼「老板」。"

    history_dicts = [{"role": h.role, "content": h.content} for h in req.history]
    raw_output, used_model = await _invoke_provider(
        resolved=resolved,
        system_prompt=system_prompt,
        history=history_dicts,
        user_text=req.message,
        image_base64=None,
        image_mime_type="image/jpeg",
        max_tokens=1536,
    )
    (
        reply,
        _card_prompt,
        _quick_options,
        _suggested_first_step,
        _suggested_mission,
        new_memories,
        _new_small_task,
    ) = _parse_chat_response(raw_output, req)
    reply = _strip_search_bluff(reply, searched=search_attempted, sources=web_snippets)

    return {
        "provider": resolved.provider,
        "model": used_model,
        "reply": reply,
        "captured_memories": [{"category": cat, "fact": fact} for cat, fact in new_memories],
        "search_sources": [
            {"title": s.get("title", ""), "url": s.get("url", "")}
            for s in web_snippets
        ],
    }


@app.post("/internal/v1/tenant/chat/stream", dependencies=[Depends(require_internal_token)])
async def tenant_chat_stream(payload: TenantChatRequest, request: Request) -> StreamingResponse:
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

    async def emit(stage: str, text: str, **extra: Any) -> None:
        await queue.put({"type": "status", "stage": stage, "text": text, **extra})

    async def runner() -> None:
        try:
            result = await _run_tenant_chat(payload, emit)
            await queue.put({"type": "done", "payload": result})
        except ValueError as exc:
            await queue.put({"type": "error", "status": 400, "detail": str(exc)})
        except Exception as exc:
            logger.warning("tenant chat failed: %s", type(exc).__name__)
            await queue.put({"type": "error", "status": 502, "detail": "模型服务暂时不可用，请稍后重试。"})
        finally:
            await queue.put(None)

    async def event_stream():
        task = asyncio.create_task(runner())
        yield ": connected\n\n"
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                if item is None:
                    break
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )

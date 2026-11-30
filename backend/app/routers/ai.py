"""AI router — natural-language weather intelligence powered by OpenAI GPT-6 Luna and Fabric Lakehouse.

Provides conversational weather insights, entity-extracted analytics,
period comparisons, and structured chart recommendations.
"""

from datetime import date
from typing import Any, Dict, Optional
import structlog
from fastapi import APIRouter, HTTPException, Request

from app.schemas.ai import AIChatRequest, AIChatResponse
from app.services.ai_service import AIService
from app.services.rate_limiter import ai_rate_limiter
from app.services.session_memory import session_manager
from app.utils.district_extractor import canonical_district_name
from app.utils.security import sanitize_query

router = APIRouter(prefix="/ai", tags=["ai"])
log = structlog.get_logger()
ai_service = AIService()


@router.post("/query", response_model=AIChatResponse)
@router.post("/chat", response_model=AIChatResponse)
async def ai_query_endpoint(request: AIChatRequest, raw_request: Request):
    """Process a natural-language weather query using the AI Intelligence Agent.

    Extracts user intent, resolves districts and date windows,
    retrieves verified Fabric Lakehouse data, and returns a grounded response.
    Enforces rate limits and input sanitization.
    """
    # 1. Rate limiting check per client IP
    client_ip = (
        raw_request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        or (raw_request.client.host if raw_request.client else "127.0.0.1")
    )
    allowed, remaining, retry_after = ai_rate_limiter.is_allowed(
        client_ip, limit=ai_service.settings.ai_rate_limit_per_minute
    )
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded. Maximum {ai_service.settings.ai_rate_limit_per_minute} AI requests per minute.",
            headers={
                "Retry-After": str(int(retry_after) + 1),
                "X-RateLimit-Limit": str(ai_service.settings.ai_rate_limit_per_minute),
                "X-RateLimit-Remaining": "0",
            },
        )

    # 2. Input validation and length check
    raw_prompt = request.prompt_text
    if not raw_prompt:
        raise HTTPException(status_code=400, detail="AI query message cannot be empty.")

    if len(raw_prompt) > 1000:
        raise HTTPException(
            status_code=400,
            detail=f"AI query length ({len(raw_prompt)}) exceeds limit of 1000 characters.",
        )

    clean_prompt = sanitize_query(raw_prompt) or raw_prompt

    log.info(
        "ai_agent_query_received",
        prompt=clean_prompt[:80],
        conversation_id=request.conversation_id,
        client_ip=client_ip,
        remaining_quota=remaining,
    )

    # 3. Resolve filters & overrides
    filters = request.filters or {}
    district_override = request.district
    if not district_override and filters.get("district") and str(filters.get("district")).lower() not in ("all", "all districts"):
        district_override = str(filters.get("district"))
    district_override = canonical_district_name(district_override)

    districts_override = None
    if isinstance(filters.get("districts"), list) and filters.get("districts"):
        raw_list = [str(d) for d in filters.get("districts") if str(d).lower() not in ("all", "all districts")]
        districts_override = [canonical_district_name(d) for d in raw_list if canonical_district_name(d)]

    start_date_override = request.start_date
    end_date_override = request.end_date
    if not start_date_override and filters.get("start_date"):
        try:
            start_date_override = date.fromisoformat(str(filters["start_date"]))
        except Exception:
            pass
    if not end_date_override and filters.get("end_date"):
        try:
            end_date_override = date.fromisoformat(str(filters["end_date"]))
        except Exception:
            pass

    res = await ai_service.generate_response(
        query=clean_prompt,
        context=request.context,
        conversation_id=request.conversation_id,
        district_override=district_override,
        start_date_override=start_date_override,
        end_date_override=end_date_override,
        districts_override=districts_override,
        filters=filters,
    )
    return res


@router.delete("/session/{conversation_id}")
async def clear_session_endpoint(conversation_id: str):
    """Clear memory context for a specific conversation session."""
    session_manager.clear_session(conversation_id)
    return {"status": "success", "message": f"Session {conversation_id} cleared"}


@router.get("/health")
async def ai_health_endpoint():
    """Health check for AI engine, OpenAI GPT-6 Luna, and Fabric connectivity."""
    active_provider, provider_reason = await ai_service.generator.resolve_ai_provider()
    configured_provider = (ai_service.settings.ai_provider or "openai").strip().lower()
    openai_health = ai_service.openai_provider.get_health_status()

    fallback_active = active_provider == "deterministic" and configured_provider == "openai"

    if active_provider == "openai":
        model_name = ai_service.openai_provider.model
        provider_status = openai_health.get("status", "ready")
    else:
        model_name = "deterministic-rules"
        provider_status = "fallback_active" if fallback_active else "deterministic"

    is_healthy = not fallback_active

    return {
        "status": "healthy" if is_healthy else "degraded",
        "service": "AI Weather Intelligence Agent",
        "configured_provider": configured_provider,
        "active_provider": active_provider,
        "model_name": model_name,
        "provider_status": provider_status,
        "fallback_active": fallback_active,
        "fallback_reason": provider_reason if fallback_active else None,
        "last_successful_request": openai_health.get("last_successful_request"),
        "request_count": openai_health.get("total_requests", 0),
        "error_count": openai_health.get("failed_requests", 0),
        "token_usage": openai_health.get("token_usage", {}),
        "provider_reason": provider_reason,
        "openai": openai_health,
        "active_sessions": session_manager.active_sessions_count(),
    }

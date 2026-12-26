"""POST /api/chat."""

from fastapi import APIRouter, HTTPException, Request

from app.llm import ChatRequest, ChatResponse, LLMError, LLMNotConfiguredError, handle_chat

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("")
async def chat(body: ChatRequest, request: Request) -> ChatResponse:
    """Send a message to the assistant and run the actions it requests."""
    try:
        return await handle_chat(body.message, request.app.state.trading_service)
    except LLMNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except LLMError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

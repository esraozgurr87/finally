"""Handles one chat turn: context, model call, action execution, history."""

import asyncio
import logging
import threading
from typing import TYPE_CHECKING

import db
from app.services import ServiceError

from .client import complete
from .mock import is_mock_enabled, mock_complete
from .models import (
    ChatResponse,
    RequestedAction,
    TradeResult,
    WatchlistResult,
    parse_output,
)
from .prompt import build_messages

if TYPE_CHECKING:
    from app.services import TradingService

logger = logging.getLogger(__name__)

HISTORY_LIMIT = 20
UNEXPECTED_ERROR = "Unexpected error. Check your portfolio and watchlist before retrying."

# Keeps the two messages of a turn adjacent when chats overlap.
_store_lock = threading.Lock()


async def handle_chat(user_message: str, service: "TradingService") -> ChatResponse:
    """Run one chat turn.

    Raises LLMError if the model gives no usable reply. In that case nothing runs and nothing is
    stored: an unanswered "buy 10 AAPL" left in history could be acted on a second time when the
    user retries.
    """
    # Database reads can wait on a lock, so they run outside the event loop.
    portfolio = await asyncio.to_thread(service.get_portfolio)
    if is_mock_enabled():
        content = mock_complete(user_message, portfolio)
    else:
        watchlist = await asyncio.to_thread(service.get_watchlist)
        history = await asyncio.to_thread(db.get_chat_messages, limit=HISTORY_LIMIT)
        content = await complete(build_messages(portfolio, watchlist, history, user_message))
    output = parse_output(content)

    changes = [await _change_watchlist(service, c) for c in output.watchlist_changes]
    trades = [await _trade(service, t) for t in output.trades]
    response = ChatResponse(
        message=output.message + _failure_note(changes, trades),
        trades=trades,
        watchlist_changes=changes,
    )
    await asyncio.to_thread(_store_turn, user_message, response)
    return response


async def _change_watchlist(service: "TradingService", change: RequestedAction) -> WatchlistResult:
    ticker, error = change.ticker, change.error
    if error is None:
        try:
            if change.verb == "add":
                ticker = (await service.add_ticker(ticker))["ticker"]
            elif change.verb == "remove":
                result = await service.remove_ticker(ticker)
                ticker = result["ticker"]
                if not result["removed"]:
                    error = f"{ticker} is not on the watchlist."
            else:
                error = f"Unsupported watchlist action '{change.verb}'."
        except Exception as exc:
            error = _error_text(exc)
    return WatchlistResult(
        ticker=ticker,
        action=change.verb,
        status="failed" if error else "applied",
        error=error,
    )


async def _trade(service: "TradingService", trade: RequestedAction) -> TradeResult:
    error = trade.error
    if error is None:
        try:
            result = await service.execute_trade(trade.ticker, trade.verb, trade.quantity)
            return TradeResult(
                ticker=result["ticker"],
                side=result["side"],
                quantity=result["quantity"],
                price=result["price"],
                status="executed",
            )
        except Exception as exc:
            error = _error_text(exc)
    return TradeResult(
        ticker=trade.ticker,
        side=trade.verb,
        quantity=trade.quantity,
        status="failed",
        error=error,
    )


def _error_text(exc: Exception) -> str:
    """User-readable text for a failed action. Unexpected errors are logged, not shown."""
    if isinstance(exc, (ServiceError, db.TradeError)):
        return str(exc)
    logger.error("Unexpected error running a chat action", exc_info=exc)
    return UNEXPECTED_ERROR


def _failure_note(changes: list[WatchlistResult], trades: list[TradeResult]) -> str:
    """List failures in the message, which the model wrote before knowing the outcome."""
    lines = [
        f"- {c.action or 'change'} {c.ticker or '(no ticker)'} (watchlist): {c.error}"
        for c in changes
        if c.status == "failed"
    ]
    lines += [
        f"- {t.side or 'trade'} {t.quantity:.10g} {t.ticker or '(no ticker)'}: {t.error}"
        for t in trades
        if t.status == "failed"
    ]
    return "\n\nNot completed:\n" + "\n".join(lines) if lines else ""


def _store_turn(user_message: str, response: ChatResponse) -> None:
    """Save both messages. Actions have already run, so a storage error must not hide them."""
    actions = response.model_dump(include={"trades", "watchlist_changes"})
    try:
        with _store_lock:
            db.add_chat_message("user", user_message)
            db.add_chat_message("assistant", response.message, actions=actions)
    except Exception:
        logger.exception("Could not store the chat turn")

"""Portfolio endpoints."""

import asyncio
from typing import Annotated

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

import db

router = APIRouter(prefix="/api/portfolio", tags=["portfolio"])


class TradeRequest(BaseModel):
    ticker: str
    quantity: Annotated[float, Field(strict=True)]  # Rejects "10" and true
    side: str


@router.get("")
def get_portfolio(request: Request) -> dict:
    return request.app.state.trading_service.get_portfolio()


@router.post("/trade")
async def trade(body: TradeRequest, request: Request) -> dict:
    service = request.app.state.trading_service
    result = await service.execute_trade(body.ticker, body.side, body.quantity)
    return {"trade": result, "portfolio": await asyncio.to_thread(service.get_portfolio)}


@router.get("/history")
def get_history() -> list[dict]:
    return [
        {"total_value": row["total_value"], "recorded_at": row["recorded_at"]}
        for row in db.get_snapshots()
    ]

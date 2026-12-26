"""Watchlist endpoints."""

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

router = APIRouter(prefix="/api/watchlist", tags=["watchlist"])


class WatchlistRequest(BaseModel):
    ticker: str


@router.get("")
def get_watchlist(request: Request) -> list[dict]:
    return request.app.state.trading_service.get_watchlist()


@router.post("")
async def add_ticker(body: WatchlistRequest, request: Request, response: Response) -> dict:
    result = await request.app.state.trading_service.add_ticker(body.ticker)
    response.status_code = 201 if result["added"] else 200
    return result


@router.delete("/{ticker}")
async def remove_ticker(ticker: str, request: Request) -> dict:
    result = await request.app.state.trading_service.remove_ticker(ticker)
    if not result["removed"]:
        raise HTTPException(404, f"{result['ticker']} is not on the watchlist.")
    return result

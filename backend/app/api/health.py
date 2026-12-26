"""Health check for Docker and deployment platforms."""

from fastapi import APIRouter

router = APIRouter(prefix="/api/health", tags=["system"])


@router.get("")
async def health() -> dict:
    return {"status": "ok"}

"""Error handlers. Every error response is {"detail": "<readable string>"}."""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

import db
from app.services import ServiceError


async def _business_error(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, status_code=400)


async def _validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    problems = []
    for error in exc.errors():
        # Drop the leading "body"; what remains is the field, or an offset for broken JSON
        field = ".".join(part for part in error["loc"][1:] if isinstance(part, str))
        problems.append(f"{field}: {error['msg']}" if field else error["msg"])
    return JSONResponse({"detail": "; ".join(problems)}, status_code=422)


async def _unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    # Starlette re-raises after this, so the server logs the traceback
    return JSONResponse({"detail": "Internal server error"}, status_code=500)


def add_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ServiceError, _business_error)
    app.add_exception_handler(db.TradeError, _business_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(Exception, _unexpected_error)

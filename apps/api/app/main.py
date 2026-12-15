from __future__ import annotations

import logging
import time
from collections import defaultdict, deque

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.routers import cities, health, timeseries, views

logging.basicConfig(level=logging.INFO)
settings = get_settings()

app = FastAPI(
    title="Urban AQI API",
    version="1.0.0",
    description="Current, historical and forecast air quality for configured cities.",
)

app.add_middleware(GZipMiddleware, minimum_size=800)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.web_origin.split(",")] + [
        "http://localhost:3000", "http://localhost:5173", "http://127.0.0.1:3000",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

RATE_LIMIT = settings.rate_limit_per_minute
_hits: dict[str, deque] = defaultdict(lambda: deque(maxlen=RATE_LIMIT * 2))


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    ip = (request.headers.get("x-forwarded-for") or request.client.host or "?").split(",")[0].strip()
    now = time.time()
    bucket = _hits[ip]
    while bucket and bucket[0] < now - 60:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT:
        return JSONResponse({"error": "rate_limited", "message": "Too many requests; slow down."},
                            status_code=429)
    bucket.append(now)
    return await call_next(request)


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception):
    logging.exception("unhandled API error")
    return JSONResponse({"error": "internal_error", "message": "Something went wrong on the server."},
                        status_code=500)


@app.exception_handler(422)
async def validation_error(request: Request, exc):
    detail = getattr(exc, "detail", None)
    if isinstance(detail, tuple) and len(detail) == 2:
        err, msg = detail
        return JSONResponse({"error": err, "message": msg}, status_code=422)
    return JSONResponse({"error": "invalid_request", "message": str(detail or "Invalid request")},
                        status_code=422)


def _http_error_handler(status_code: int):
    async def handler(request: Request, exc):
        detail = exc.detail
        if isinstance(detail, tuple) and len(detail) == 2:
            err, msg = detail
        else:
            err, msg = {404: "not_found", 502: "upstream_error", 503: "unavailable"}.get(status_code, "error"), str(detail)
        return JSONResponse({"error": err, "message": msg}, status_code=status_code)
    return handler


app.add_exception_handler(404, _http_error_handler(404))
app.add_exception_handler(502, _http_error_handler(502))
app.add_exception_handler(503, _http_error_handler(503))

CACHE_LIVE = f"public, max-age={settings.cache_live}"
CACHE_HISTORY = f"public, max-age={settings.cache_history}"


@app.middleware("http")
async def cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/api/v1/"):
        if any(p in path for p in ("/history", "/stripes", "/patterns", "/weather-relation", "/export")):
            response.headers.setdefault("Cache-Control", CACHE_HISTORY)
        elif path.startswith("/api/v1/"):
            response.headers.setdefault("Cache-Control", CACHE_LIVE)
    return response


app.include_router(cities.router, prefix="/api/v1")
app.include_router(timeseries.router, prefix="/api/v1")
app.include_router(views.router, prefix="/api/v1")
app.include_router(health.router, prefix="/api/v1")
# Note: /api/v1/health/ingestion (PRD 17) is served by the health router but kept
# out of the primary docs by design; it is listed in docs/API.md for operators.


@app.get("/")
def root():
    return {"name": "Urban AQI API", "docs": "/docs", "health": "/api/v1/health"}

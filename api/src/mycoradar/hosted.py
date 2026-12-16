"""Private FastAPI origin. Running this module never migrates or seeds the database."""

import json
import os
import re
from hmac import compare_digest
from time import monotonic

import uvicorn
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from mycoradar.database import database_is_ready, get_engine
from mycoradar.main import app
from mycoradar.settings import get_settings


class Gateway:
    def __init__(self, application: ASGIApp, key: str) -> None:
        self.app = application
        if not re.fullmatch("[0-9a-f]{64}", key):
            raise ValueError("Invalid origin key")
        self.authorization = b"Bearer " + key.encode("ascii")

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = monotonic()
        path = scope["path"]
        credentials = Headers(scope=scope).getlist("authorization")
        trusted = len(credentials) == 1 and compare_digest(
            credentials[0].encode("latin-1"), self.authorization
        )
        status = 0

        async def respond(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                if path in ("/health", "/ready") or status >= 400:
                    MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        if scope["method"] != "GET" or (path != "/health" and not trusted):
            await JSONResponse({"status": "unavailable"}, status_code=403)(scope, receive, respond)
        else:
            try:
                await self.app(scope, receive, respond)
            except Exception:
                # Starlette re-raises after sending a 500. Avoid logging private parameters.
                if not status:
                    error = JSONResponse({"status": "unavailable"}, status_code=500)
                    await error(scope, receive, respond)
                elif status < 500:
                    raise RuntimeError("Origin response interrupted") from None
        # Aggregate by route template only. Unknown paths, query strings and IPs are private.
        route = getattr(scope.get("route"), "path", "unmatched")
        print(
            json.dumps(
                {
                    "event": "http",
                    "route": route,
                    "status": status,
                    "duration_ms": round((monotonic() - started) * 1000),
                }
            ),
            flush=True,
        )


def serve() -> None:
    try:
        if not get_settings().hosted:
            raise ValueError
        gateway = Gateway(app, os.environ["MYCORADAR_ORIGIN_KEY"])
        port = int(os.environ.get("PORT", "8000"))
        if not 1 <= port <= 65535:
            raise ValueError
    except (ValueError, KeyError):
        raise SystemExit("Hosted configuration rejected") from None
    if not database_is_ready(get_engine()):
        raise SystemExit("Database unavailable or migrations pending")
    uvicorn.run(
        gateway,
        host="0.0.0.0",
        port=port,
        proxy_headers=False,
        access_log=False,
        ws="none",
        server_header=False,
        limit_concurrency=64,
    )


if __name__ == "__main__":
    serve()

"""Private TLS endpoint. Configuration and model files come from the operator."""
import asyncio
import hmac
import json
import os
from pathlib import Path
import re

import uvicorn

from encoder import BATCH_LIMIT, Encoder, FINGERPRINT, TEXT_BYTES

BODY_LIMIT = 131072


def load_request(raw):
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or set(data) != {"fingerprint", "items"} or data["fingerprint"] != FINGERPRINT:
        raise ValueError()
    items = data["items"]
    if not isinstance(items, list) or not 1 <= len(items) <= BATCH_LIMIT:
        raise ValueError()
    for item in items:
        if not isinstance(item, dict) or set(item) != {"kind", "text"}:
            raise ValueError()
        text = item["text"]
        if item["kind"] not in ("query", "passage") or not isinstance(text, str) or not text.strip():
            raise ValueError()
        if len(text.encode("utf-8")) > TEXT_BYTES or (item["kind"] == "query" and len(text.encode("utf-16-le")) > 512):
            raise ValueError()
    return items


async def respond(send, status, body=b'{"error":"unavailable"}'):
    await send({"type": "http.response.start", "status": status, "headers": [
        (b"content-type", b"application/json"), (b"cache-control", b"no-store"), (b"connection", b"close")]})
    await send({"type": "http.response.body", "body": body})


class Endpoint:
    def __init__(self, encoder, token):
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", token):
            raise ValueError("Missing private inference token")
        self.authorization = b"Bearer " + token.encode("ascii")
        self.encoder = encoder
        self.busy = False

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST" or scope["raw_path"] != b"/v1/embed" or scope["query_string"]:
            return await respond(send, 404)
        headers = dict(scope["headers"])
        if not hmac.compare_digest(headers.get(b"authorization", b""), self.authorization):
            return await respond(send, 401)
        if headers.get(b"content-type") != b"application/json" or b"content-encoding" in headers:
            return await respond(send, 415)
        if not headers.get(b"content-length", b"").isdigit() or len(headers[b"content-length"]) > 6:
            return await respond(send, 400)
        if int(headers[b"content-length"]) > BODY_LIMIT:
            return await respond(send, 413)
        raw = bytearray()
        try:
            async with asyncio.timeout(3):
                while True:
                    event = await receive()
                    if event["type"] == "http.disconnect":
                        return
                    raw.extend(event["body"])
                    if len(raw) > BODY_LIMIT:
                        return await respond(send, 413)
                    if not event.get("more_body"):
                        break
            items = load_request(raw)
        except (ValueError, TimeoutError, RecursionError):
            return await respond(send, 400)
        if self.busy:
            return await respond(send, 429)
        self.busy = True
        try:
            result = await asyncio.to_thread(self.encoder.encode, items)
            body = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
        except Exception:
            return await respond(send, 503)
        finally:
            self.busy = False
        return await respond(send, 200, body)


if __name__ == "__main__":
    token = Path(os.environ["DISCOVERY_TOKEN_FILE"]).read_text(encoding="ascii").strip()
    app = Endpoint(Encoder(os.environ["DISCOVERY_MODEL_DIR"]), token)
    uvicorn.run(app, host=os.getenv("DISCOVERY_BIND", "127.0.0.1"), port=int(os.getenv("DISCOVERY_PORT", "8443")),
                ssl_keyfile=os.environ["DISCOVERY_KEY_FILE"], ssl_certfile=os.environ["DISCOVERY_CERT_FILE"],
                http="h11", interface="asgi3", ws="none", lifespan="off", proxy_headers=False,
                access_log=False, log_level="critical", server_header=False, date_header=False,
                limit_concurrency=8, backlog=8, timeout_keep_alive=2, h11_max_incomplete_event_size=8192)

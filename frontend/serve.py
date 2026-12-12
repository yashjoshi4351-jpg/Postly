"""Lightweight static + same-origin proxy server for the Postly frontend."""

from __future__ import annotations

import http.server
import os
import socketserver
import urllib.error
import urllib.request
from pathlib import Path

FRONTEND_DIR = Path(__file__).resolve().parent
BACKEND_ORIGIN = os.environ.get("POSTLY_BACKEND", "http://127.0.0.1:8000").rstrip("/")
PORT = int(os.environ.get("POSTLY_FRONTEND_PORT", "3000"))

PROXY_PREFIXES = ("/api/", "/posts", "/token", "/me", "/media/", "/static/")


class PostlyFrontendHandler(http.server.SimpleHTTPRequestHandler):
    """Serves static frontend assets and proxies backend API routes same-origin."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(FRONTEND_DIR), **kwargs)

    def _should_proxy(self) -> bool:
        path = self.path.split("?", 1)[0]
        for prefix in PROXY_PREFIXES:
            if prefix.endswith("/"):
                if path.startswith(prefix):
                    return True
            elif path == prefix or path.startswith(f"{prefix}/"):
                return True
        return False

    def _proxy_request(self, method: str) -> None:
        target_url = f"{BACKEND_ORIGIN}{self.path}"
        content_length = int(self.headers.get("Content-Length", "0") or "0")
        body = self.rfile.read(content_length) if content_length > 0 else None

        headers: dict[str, str] = {}
        for key in ("Content-Type", "Authorization", "Accept"):
            val = self.headers.get(key)
            if val:
                headers[key] = val

        req = urllib.request.Request(target_url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                self._write_proxy_response(resp.status, resp.headers, resp.read())
        except urllib.error.HTTPError as err:
            self._write_proxy_response(err.code, err.headers, err.read())
        except urllib.error.URLError:
            payload = b'{"detail":"Backend server is not reachable."}'
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    def _write_proxy_response(self, status: int, resp_headers, payload: bytes) -> None:
        self.send_response(status)
        content_type = resp_headers.get("Content-Type")
        if content_type:
            self.send_header("Content-Type", content_type)
        if status != 204:
            self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if status != 204 and payload:
            self.wfile.write(payload)

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if self._should_proxy():
            self._proxy_request("GET")
            return
        if path == "/reset-password":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        if self._should_proxy():
            self._proxy_request("POST")
        else:
            self.send_error(404)

    def do_PUT(self) -> None:  # noqa: N802
        if self._should_proxy():
            self._proxy_request("PUT")
        else:
            self.send_error(404)

    def do_PATCH(self) -> None:  # noqa: N802
        if self._should_proxy():
            self._proxy_request("PATCH")
        else:
            self.send_error(404)

    def do_DELETE(self) -> None:  # noqa: N802
        if self._should_proxy():
            self._proxy_request("DELETE")
        else:
            self.send_error(404)


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    with ReusableTCPServer(("127.0.0.1", PORT), PostlyFrontendHandler) as httpd:
        print(f"Postly frontend running at http://127.0.0.1:{PORT} (proxying to {BACKEND_ORIGIN})")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass

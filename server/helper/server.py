"""Margin helper.

POST /convert   multipart form with one file (ppt, pptx, key, odp, doc, docx...) -> PDF bytes.
                Only works for people signed in to the app: the CouchDB session cookie is checked.
GET  /health    "ok"

Also starts the nightly backup loop (backup.py) in a background thread.
Standard library only.
"""
import email.parser
import email.policy
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import tempfile
import threading
import urllib.request

COUCH = os.environ.get("COUCH_URL", "http://couchdb:5984").rstrip("/")
MAX_UPLOAD = 300 * 1024 * 1024
ALLOWED = {"ppt", "pptx", "pps", "ppsx", "key", "odp", "doc", "docx", "odt", "rtf", "xls", "xlsx", "ods"}
convert_lock = threading.Semaphore(2)  # LibreOffice is heavy; at most two at once


def signed_in(cookie: str) -> bool:
    """Ask CouchDB whether this cookie belongs to a signed-in user."""
    if not cookie:
        return False
    req = urllib.request.Request(COUCH + "/_session", headers={"Cookie": cookie})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            info = json.load(r)
        return bool(info.get("userCtx", {}).get("name"))
    except Exception:
        return False


def parse_upload(headers, body: bytes):
    ctype = headers.get("Content-Type", "")
    msg = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(
        b"Content-Type: " + ctype.encode() + b"\r\n\r\n" + body
    )
    for part in msg.iter_parts():
        name = part.get_filename()
        if name:
            return os.path.basename(name), part.get_payload(decode=True)
    return None, None


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "MarginHelper/1.0"

    def log_message(self, fmt, *args):
        print("[helper]", self.address_string(), fmt % args)

    def send(self, code, body=b"", ctype="text/plain; charset=utf-8", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.rstrip("/") in ("/health", ""):
            return self.send(200, b"ok")
        self.send(404, b"not found")

    def do_POST(self):
        if self.path.rstrip("/") != "/convert":
            return self.send(404, b"not found")
        if not signed_in(self.headers.get("Cookie", "")):
            return self.send(401, b"sign in to the app first")
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_UPLOAD:
            return self.send(413, b"file too large")
        name, data = parse_upload(self.headers, self.rfile.read(length))
        if not name or not data:
            return self.send(400, b"no file")
        ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if ext not in ALLOWED:
            return self.send(415, b"unsupported file type")
        work = tempfile.mkdtemp(prefix="conv-")
        try:
            src = os.path.join(work, "input." + ext)
            with open(src, "wb") as f:
                f.write(data)
            with convert_lock:
                r = subprocess.run(
                    ["soffice", "--headless", "--norestore", f"-env:UserInstallation=file://{work}/profile",
                     "--convert-to", "pdf", "--outdir", work, src],
                    capture_output=True, timeout=240,
                )
            out = os.path.join(work, "input.pdf")
            if r.returncode != 0 or not os.path.exists(out):
                print("[helper] convert failed:", r.stderr.decode(errors="replace")[-800:])
                return self.send(500, b"conversion failed")
            with open(out, "rb") as f:
                pdf = f.read()
            base = name.rsplit(".", 1)[0]
            self.send(200, pdf, "application/pdf", {"Content-Disposition": f'inline; filename="{base}.pdf"'})
        except subprocess.TimeoutExpired:
            self.send(504, b"conversion took too long")
        finally:
            shutil.rmtree(work, ignore_errors=True)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


if __name__ == "__main__":
    import backup
    threading.Thread(target=backup.loop, daemon=True).start()
    print("[helper] listening on :8000")
    Server(("0.0.0.0", 8000), Handler).serve_forever()

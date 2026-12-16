"""Margin helper.

POST /convert   multipart form with one file (ppt, pptx, key, odp, doc, docx...) -> PDF bytes.
GET  /version   installed version + newest release on GitHub (checked at most every 6 hours)
POST /update    download the newest release and replace the app files (the web container serves them)
GET  /health    "ok"
Everything except /health only works for people signed in to the app (the CouchDB session cookie is checked).

Also starts the nightly backup loop (backup.py) in a background thread.
Standard library only.
"""
import email.parser
import email.policy
import http.server
import io
import json
import os
import re
import shutil
import socketserver
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.request

COUCH = os.environ.get("COUCH_URL", "http://couchdb:5984").rstrip("/")
MAX_UPLOAD = 300 * 1024 * 1024
ALLOWED = {"ppt", "pptx", "pps", "ppsx", "key", "odp", "doc", "docx", "odt", "rtf", "xls", "xlsx", "ods"}
convert_lock = threading.Semaphore(2)  # LibreOffice is heavy; at most two at once

# ---------- updates ----------
REPO = os.environ.get("MARGIN_REPO", "PinkElephantWithPurpleWings/margin")
SITE = os.environ.get("MARGIN_SITE", "/site")      # the app folder, shared with the web container
SERVER_VERSION = 1                                  # bump when docker-compose / nginx / helper change
KEEP = {"vendor"}                                   # optional local library copies survive updates
_latest = {"t": 0, "data": None}
update_lock = threading.Lock()


def vtuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v))[:3]) or (0,)


def installed():
    try:
        with open(os.path.join(SITE, "version.json"), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"version": "0.0.0", "server": SERVER_VERSION}


def github(url):
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": "margin-helper"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read()


def latest_release(force=False):
    if not force and _latest["data"] and time.time() - _latest["t"] < 6 * 3600:
        return _latest["data"]
    j = json.loads(github(f"https://api.github.com/repos/{REPO}/releases/latest"))
    data = {"tag": j["tag_name"], "version": j["tag_name"].lstrip("v"), "notes": j.get("body") or "",
            "url": j.get("html_url"), "published": j.get("published_at")}
    _latest.update(t=time.time(), data=data)
    return data


def version_info(force=False):
    cur = installed()
    info = {"current": cur.get("version", "0.0.0"), "server": SERVER_VERSION, "repo": REPO}
    try:
        rel = latest_release(force)
        info.update(latest=rel["version"], tag=rel["tag"], notes=rel["notes"], url=rel["url"],
                    available=vtuple(rel["version"]) > vtuple(info["current"]))
    except Exception as e:
        info.update(error=f"could not reach GitHub: {e}", available=False)
    return info


def apply_update():
    """Download the newest release and replace the app files. Returns a dict for the app."""
    with update_lock:
        rel = latest_release(force=True)
        if vtuple(rel["version"]) <= vtuple(installed().get("version", "0")):
            return {"ok": True, "version": installed().get("version"), "note": "already up to date"}
        data = github(f"https://codeload.github.com/{REPO}/tar.gz/refs/tags/{rel['tag']}")
        work = tempfile.mkdtemp(prefix="upd-")
        try:
            with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
                t.extractall(work, filter="data")       # refuses absolute paths and links outside
            roots = [d for d in os.listdir(work) if os.path.isdir(os.path.join(work, d))]
            new_app = os.path.join(work, roots[0], "app") if roots else ""
            if not os.path.isfile(os.path.join(new_app, "index.html")):
                return {"ok": False, "error": "the download did not contain the app"}
            with open(os.path.join(new_app, "version.json"), encoding="utf-8") as f:
                meta = json.load(f)
            if int(meta.get("server", 1)) > SERVER_VERSION:
                return {"ok": False, "needsServer": True, "version": rel["version"],
                        "error": "this update also changes the server, so it has to be installed with the install command"}
            sync_tree(new_app, SITE)
            print(f"[helper] updated app to {rel['version']}")
            return {"ok": True, "version": rel["version"]}
        finally:
            shutil.rmtree(work, ignore_errors=True)


def sync_tree(src, dst):
    """Make dst match src: copy new/changed files (index.html and version.json last), remove old ones."""
    wanted, last = set(), []
    for root, dirs, files in os.walk(src):
        rel_root = os.path.relpath(root, src)
        for name in files:
            rel = os.path.normpath(os.path.join(rel_root, name))
            wanted.add(rel)
            if rel in ("index.html", "version.json"):
                last.append(rel); continue
            os.makedirs(os.path.join(dst, os.path.dirname(rel)), exist_ok=True)
            shutil.copyfile(os.path.join(src, rel), os.path.join(dst, rel))
    for rel in last:
        shutil.copyfile(os.path.join(src, rel), os.path.join(dst, rel) + ".tmp")
        os.replace(os.path.join(dst, rel) + ".tmp", os.path.join(dst, rel))
    for root, dirs, files in os.walk(dst, topdown=False):
        rel_root = os.path.relpath(root, dst)
        if rel_root.split(os.sep)[0] in KEEP:
            continue
        for name in files:
            rel = os.path.normpath(os.path.join(rel_root, name))
            if rel not in wanted and rel.split(os.sep)[0] not in KEEP:
                os.remove(os.path.join(dst, rel))
        if rel_root != "." and not os.listdir(root):
            os.rmdir(root)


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

    def send_json(self, code, obj):
        self.send(code, json.dumps(obj).encode(), "application/json")

    def same_origin(self):
        # the sign-in cookie is SameSite=strict already; this also refuses requests made from other sites
        origin = self.headers.get("Origin")
        if not origin:
            return True
        host = self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or ""
        return origin.split("://", 1)[-1] == host

    def do_GET(self):
        path = self.path.split("?")[0].rstrip("/")
        if path in ("/health", ""):
            return self.send(200, b"ok")
        if path == "/version":
            if not signed_in(self.headers.get("Cookie", "")):
                return self.send(401, b"sign in to the app first")
            return self.send_json(200, version_info(force="force" in self.path))
        self.send(404, b"not found")

    def do_POST(self):
        path = self.path.split("?")[0].rstrip("/")
        if path == "/update":
            if not signed_in(self.headers.get("Cookie", "")) or not self.same_origin():
                return self.send(401, b"sign in to the app first")
            try:
                r = apply_update()
            except Exception as e:
                print("[helper] update failed:", e)
                r = {"ok": False, "error": str(e)}
            return self.send_json(200 if r.get("ok") else 409, r)
        if path != "/convert":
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

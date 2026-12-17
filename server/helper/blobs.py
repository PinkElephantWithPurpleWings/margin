"""Margin file store on the server's hard drives.

Files are cut into 2 MB pieces named by their SHA-256 (the same pieces the app makes). Pieces live in
/files/blobs/<first 2 letters>/<hash>. On Unraid /files is a share on the array (hard drives), so big
things never sit on the cache SSD:

  * photos, videos and other big uploads go straight here from the app;
  * every night, pieces that are "cold" are moved here out of CouchDB (which lives on the SSD):
      - pictures, videos and audio in the drive (not used by a notebook)
      - other drive files nobody changed for COLD_DAYS days
      - PDFs / slides of notebooks nobody touched for COLD_DAYS days
      - old versions of files (after 7 days) and files in the trash
    Your handwriting itself stays in CouchDB: it is tiny and needs to sync fast.

Moving a piece = copy it here, check its hash, then delete it from CouchDB. The app asks the helper for
pieces it doesn't have, so nothing changes for you except that cold things load over the network.
Standard library only.
"""
import base64
import hashlib
import shutil
import json
import os
import tempfile
import threading
import time
import urllib.parse
import urllib.request

FILES = os.environ.get("MARGIN_FILES_DIR", "/files")
BLOBS = os.path.join(FILES, "blobs")
COUCH = os.environ.get("COUCH_URL", "http://couchdb:5984").rstrip("/")
DB = os.environ.get("COUCH_DB", "notes")
COLD_DAYS = float(os.environ.get("COLD_DAYS", "45"))
TIER_HOUR = int(os.environ.get("TIER_HOUR", str((int(os.environ.get("BACKUP_HOUR", "3")) + 1) % 24)))
CHUNK = 2 * 1024 * 1024
MEDIA = ("image/", "video/", "audio/")
_auth = "Basic " + base64.b64encode(
    f"{os.environ.get('COUCHDB_ADMIN_USER', '')}:{os.environ.get('COUCHDB_ADMIN_PASSWORD', '')}".encode()
).decode()
status = {"last": None, "moved": 0, "bytes": 0, "error": None, "running": False}
tier_lock = threading.Lock()


def valid(h):
    return isinstance(h, str) and len(h) == 64 and all(c in "0123456789abcdef" for c in h)


def path_of(h):
    return os.path.join(BLOBS, h[:2], h)


def have(h):
    return valid(h) and os.path.exists(path_of(h))


def save(h, data: bytes) -> bool:
    """Store one piece; refuses data whose hash doesn't match its name."""
    if not valid(h) or hashlib.sha256(data).hexdigest() != h:
        return False
    p = path_of(h)
    if os.path.exists(p):
        return True
    os.makedirs(os.path.dirname(p), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=".up-")
    with os.fdopen(fd, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, p)
    return True


def save_stream(data: bytes):
    """Cut bytes into pieces like the app does; returns the list of hashes."""
    out = []
    for off in range(0, max(1, len(data)), CHUNK):
        part = data[off:off + CHUNK]
        h = hashlib.sha256(part).hexdigest()
        save(h, part)
        out.append(h)
    return out


# ---------- CouchDB (admin) ----------
def couch(method, path, body=None, raw=False, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(COUCH + "/" + DB + path, data=data, method=method,
                                 headers={"Authorization": _auth, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        b = r.read()
    return b if raw else json.loads(b or b"null")


def couch_piece(h):
    """A piece that is still inside CouchDB (not moved yet)."""
    try:
        return couch("GET", "/" + urllib.parse.quote("ch:" + h, safe="") + "/d", raw=True)
    except Exception:
        return None


def read_piece(h):
    if have(h):
        with open(path_of(h), "rb") as f:
            return f.read()
    return couch_piece(h)


def size_of(h):
    if have(h):
        return os.path.getsize(path_of(h))
    b = couch_piece(h)
    return len(b) if b is not None else None


def docs(prefix):
    r = couch("GET", "/_all_docs?include_docs=true&startkey=" + urllib.parse.quote(json.dumps(prefix))
              + "&endkey=" + urllib.parse.quote(json.dumps(prefix + "￰")), timeout=300)
    return [row["doc"] for row in r.get("rows", []) if row.get("doc") and not row["doc"].get("_deleted")]


def file_doc(fid):
    try:
        return couch("GET", "/" + urllib.parse.quote("fi:" + fid, safe=""))
    except Exception:
        return None


# ---------- nightly move of cold pieces ----------
def _ms_age(ms):
    return (time.time() * 1000 - (ms or 0)) / 86400000.0


def tier(force=False):
    if not tier_lock.acquire(blocking=False):
        return status
    status.update(running=True, error=None)
    moved = 0
    nbytes = 0
    try:
        files = docs("fi:")
        notebooks = {d["_id"][3:]: d for d in docs("nb:")}
        pages = docs("pg:")
        # when was each notebook last used
        nb_last = {k: max(d.get("mt") or 0, d.get("t") or 0) for k, d in notebooks.items()}
        for p in pages:
            nb = p.get("nb")
            if nb in nb_last:
                nb_last[nb] = max(nb_last[nb], p.get("mt") or 0, p.get("t") or 0)
        # which notebooks use which file
        used_by = {}
        for p in pages:
            if p.get("del"):
                continue
            for k in ("doc", "slide"):
                f = (p.get(k) or {}).get("f")
                if f:
                    used_by.setdefault(f, set()).add(p.get("nb"))
        for k, d in notebooks.items():
            if d.get("src"):
                used_by.setdefault(d["src"], set()).add(k)
        hot = set()
        for f in files:
            fid = f["_id"][3:]
            cur = f.get("cur") or {}
            mime = f.get("mime") or cur.get("mime") or ""
            if f.get("trashedAt") or f.get("del"):
                cold = _ms_age(f.get("trashedAt") or f.get("mt")) > 1
            elif fid in used_by or f.get("att"):
                nbs = used_by.get(fid, set()) | ({f["att"]} if f.get("att") else set())
                last = max([nb_last.get(n, 0) for n in nbs] + [f.get("mt") or 0])
                cold = _ms_age(last) > COLD_DAYS
            elif mime.startswith(MEDIA):
                cold = _ms_age(f.get("mt") or f.get("t")) > 0.02   # about half an hour after upload
            else:
                cold = _ms_age(f.get("mt") or f.get("t")) > COLD_DAYS
            if not cold:
                hot.update(cur.get("ch") or [])
            for v in f.get("vers") or []:
                if _ms_age(v.get("t")) <= 7:
                    hot.update(v.get("ch") or [])
        # pictures placed inside notes stay in the database (small, needed offline)
        for it in docs("it:"):
            if not it.get("del") and it.get("img"):
                hot.update(it["img"].get("ch") or [])
        for row in couch("GET", "/_all_docs?startkey=%22ch%3A%22&endkey=%22ch%3A%EF%BF%B0%22", timeout=300).get("rows", []):
            h = row["id"][3:]
            if h in hot or not valid(h):
                continue
            data = couch_piece(h)
            if data is None or not save(h, data):
                continue   # unreadable or damaged: leave it where it is
            with open(path_of(h), "rb") as fh:
                if hashlib.sha256(fh.read()).hexdigest() != h:
                    continue
            couch("DELETE", "/" + urllib.parse.quote(row["id"], safe="") + "?rev=" + urllib.parse.quote(row["value"]["rev"]))
            moved += 1
            nbytes += len(data)
        if moved:
            couch("POST", "/_compact", body={})   # gives the space back on the SSD
        status.update(last=time.time(), moved=moved, bytes=nbytes)
        print(f"[files] moved {moved} pieces ({nbytes / 1e6:.1f} MB) to the hard drives")
    except Exception as e:
        status["error"] = str(e)
        print("[files] move failed:", e)
    finally:
        status["running"] = False
        tier_lock.release()
    return status


def loop():
    os.makedirs(BLOBS, exist_ok=True)
    time.sleep(120)
    done_day = None
    while True:
        lt = time.localtime()
        if lt.tm_hour == TIER_HOUR and done_day != lt.tm_yday:
            done_day = lt.tm_yday
            tier()
        time.sleep(300)


def usage():
    n = 0
    total = 0
    if os.path.isdir(BLOBS):
        for root, _, names in os.walk(BLOBS):
            for x in names:
                if not x.startswith("."):
                    n += 1
                    total += os.path.getsize(os.path.join(root, x))
    out = {"pieces": n, "bytes": total, "dir": FILES, "coldDays": COLD_DAYS, "tier": status}
    try:
        du = shutil.disk_usage(FILES if os.path.isdir(FILES) else BLOBS)
        out.update(free=du.free, total=du.total)
    except Exception:
        pass
    return out

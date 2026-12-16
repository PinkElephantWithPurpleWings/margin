"""Claude → Margin relay through one Google Drive folder.

Claude (with its Google Drive connector) saves files into a folder you choose, e.g. "Margin Inbox".
Subfolders count too: their files arrive in the same folders inside Margin's "From Claude".
You share ONLY that folder with a Google "service account" (a robot account that has no access to anything
else). Every few minutes the helper lists that folder, downloads new or changed files onto the hard drives
(blobs.py) and the app adds them to Margin ("From Claude" folder). A changed file becomes a new version of
the same Margin file, so notes you wrote on it stay.

Google Docs/Slides/Sheets are saved as PDF. Word/PowerPoint files are turned into PDF with LibreOffice so you
can write on them. Read-only access (drive.readonly). Standard library only (RSA signing done by hand).
"""
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import blobs

DIR = os.environ.get("MARGIN_RELAY_DIR", "/relay")
CONF = os.path.join(DIR, "config.json")
STATE = os.path.join(DIR, "state.json")
EVERY = int(os.environ.get("RELAY_MINUTES", "3")) * 60
MAX_FILE = 200 * 1024 * 1024
MAX_DEPTH = 8        # subfolders inside subfolders, at most this deep
MAX_FOLDERS = 500    # folders looked at per check
GOOGLE_PDF = {
    "application/vnd.google-apps.document": "application/pdf",
    "application/vnd.google-apps.presentation": "application/pdf",
    "application/vnd.google-apps.spreadsheet": "application/pdf",
    "application/vnd.google-apps.drawing": "application/pdf",
}
OFFICE = {"doc", "docx", "odt", "rtf", "ppt", "pptx", "odp", "key", "xls", "xlsx", "ods"}
lock = threading.Lock()
wake = threading.Event()
_token = {"v": None, "exp": 0}


# ---------- tiny RSA / JWT (RS256) ----------
def _der(b, i):
    tag = b[i]
    n = b[i + 1]
    i += 2
    if n & 0x80:
        k = n & 0x7F
        n = int.from_bytes(b[i:i + k], "big")
        i += k
    return tag, b[i:i + n], i + n


def _rsa_key(pem: str):
    body = "".join(l for l in pem.strip().splitlines() if "-----" not in l)
    der = base64.b64decode(body)
    _, seq, _ = _der(der, 0)              # PrivateKeyInfo
    _, _, i = _der(seq, 0)                # version
    _, _, i = _der(seq, i)                # algorithm
    _, octets, _ = _der(seq, i)           # privateKey (RSAPrivateKey)
    _, rsa, _ = _der(octets, 0)
    vals = []
    i = 0
    while i < len(rsa) and len(vals) < 4:
        _, v, i = _der(rsa, i)
        vals.append(int.from_bytes(v, "big"))
    _, n, _, d = vals
    return n, d


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _sign(msg: bytes, pem: str) -> bytes:
    n, d = _rsa_key(pem)
    k = (n.bit_length() + 7) // 8
    t = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(msg).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    return pow(int.from_bytes(em, "big"), d, n).to_bytes(k, "big")


def token(key):
    if _token["v"] and _token["exp"] > time.time() + 60 and _token.get("who") == key["client_email"]:
        return _token["v"]
    now = int(time.time())
    head = _b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64(json.dumps({"iss": key["client_email"], "scope": "https://www.googleapis.com/auth/drive.readonly",
                              "aud": "https://oauth2.googleapis.com/token", "iat": now, "exp": now + 3600}).encode())
    jwt = head + "." + claims + "." + _b64(_sign((head + "." + claims).encode(), key["private_key"]))
    body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt}).encode()
    with urllib.request.urlopen(urllib.request.Request("https://oauth2.googleapis.com/token", data=body), timeout=30) as r:
        j = json.load(r)
    _token.update(v=j["access_token"], exp=now + int(j.get("expires_in", 3600)), who=key["client_email"])
    return _token["v"]


def gapi(key, url, raw=False):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token(key)})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read() if raw else json.load(r)


# ---------- config / state ----------
def _read(p, default):
    try:
        with open(p) as f:
            return json.load(f)
    except Exception:
        return default


def _write(p, obj, private=False):
    os.makedirs(DIR, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=DIR, prefix=".w-")
    with os.fdopen(fd, "w") as f:
        json.dump(obj, f)
    if private:
        os.chmod(tmp, 0o600)
    os.replace(tmp, p)


def folder_id(text):
    text = (text or "").strip()
    m = re.search(r"/folders/([A-Za-z0-9_-]{10,})", text) or re.search(r"[?&]id=([A-Za-z0-9_-]{10,})", text)
    if m:
        return m.group(1)
    return text if re.fullmatch(r"[A-Za-z0-9_-]{10,}", text) else None


def configure(key_json, folder_text):
    """Check the key and the folder really work, then save them (key file readable only by the helper)."""
    try:
        key = json.loads(key_json) if isinstance(key_json, str) else key_json
        assert key.get("type") == "service_account" and key.get("private_key") and key.get("client_email")
    except Exception:
        return {"ok": False, "error": "That doesn't look like a service account key (the .json file from Google Cloud)."}
    fid = folder_id(folder_text)
    if not fid:
        return {"ok": False, "error": "Paste the folder's link from Google Drive (it contains /folders/…)."}
    _token["v"] = None
    try:
        meta = gapi(key, f"https://www.googleapis.com/drive/v3/files/{fid}?fields=id,name,mimeType&supportsAllDrives=true")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {"ok": False, "error": f"The robot account can't see that folder yet. In Google Drive, share the folder with {key['client_email']} (Viewer)."}
        return {"ok": False, "error": f"Google said {e.code}. Check the key and that the Google Drive API is turned on."}
    except Exception as e:
        return {"ok": False, "error": f"Could not reach Google: {e}"}
    if meta.get("mimeType") != "application/vnd.google-apps.folder":
        return {"ok": False, "error": "That link is a file, not a folder."}
    _write(CONF, {"key": key, "folder": fid, "folderName": meta.get("name")}, private=True)
    wake.set()
    return {"ok": True, "folderName": meta.get("name"), "robot": key["client_email"]}


def forget():
    for p in (CONF, STATE):
        try:
            os.remove(p)
        except FileNotFoundError:
            pass
    return {"ok": True}


def info():
    c = _read(CONF, None)
    s = _read(STATE, {})
    return {"configured": bool(c), "folderName": c and c.get("folderName"), "robot": c and c["key"].get("client_email"),
            "last": s.get("last"), "error": s.get("error"), "count": len(s.get("items", {}))}


def items():
    s = _read(STATE, {})
    return [dict(v, id=k) for k, v in s.get("items", {}).items()]


# ---------- polling ----------
def _to_pdf(name, data):
    work = tempfile.mkdtemp(prefix="relay-")
    try:
        ext = name.rsplit(".", 1)[-1].lower()
        src = os.path.join(work, "input." + ext)
        with open(src, "wb") as f:
            f.write(data)
        r = subprocess.run(["soffice", "--headless", "--norestore", f"-env:UserInstallation=file://{work}/profile",
                            "--convert-to", "pdf", "--outdir", work, src], capture_output=True, timeout=240)
        out = os.path.join(work, "input.pdf")
        if r.returncode == 0 and os.path.exists(out):
            with open(out, "rb") as f:
                return f.read()
    except Exception as e:
        print("[relay] convert failed:", e)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return None


def poll():
    c = _read(CONF, None)
    if not c:
        return
    with lock:
        s = _read(STATE, {"items": {}})
        known = s.setdefault("items", {})
        try:
            key, fid = c["key"], c["folder"]

            def listing(folder):
                q = urllib.parse.quote(f"'{folder}' in parents and trashed=false")
                out, page = [], ""
                while True:
                    j = gapi(key, "https://www.googleapis.com/drive/v3/files?q=" + q + "&pageSize=200&supportsAllDrives=true"
                             "&includeItemsFromAllDrives=true&fields=nextPageToken,files(id,name,mimeType,modifiedTime,size)" + page)
                    out += j.get("files", [])
                    if not j.get("nextPageToken"):
                        return out
                    page = "&pageToken=" + urllib.parse.quote(j["nextPageToken"])

            # walk the folder and its subfolders; each file remembers the folders above it
            found, todo, seen = [], [(fid, [])], {fid}
            while todo and len(seen) <= MAX_FOLDERS:
                folder, path = todo.pop(0)
                for f in listing(folder):
                    if f.get("mimeType") == "application/vnd.google-apps.folder":
                        if f["id"] not in seen and len(path) < MAX_DEPTH:
                            seen.add(f["id"])
                            todo.append((f["id"], path + [[f["id"], f["name"]]]))
                    else:
                        f["path"] = path
                        found.append(f)
            for f in found:
                mime = f.get("mimeType", "")
                if mime.startswith("application/vnd.google-apps.") and mime not in GOOGLE_PDF:
                    continue
                old = known.get(f["id"])
                if old and old.get("rev") == f.get("modifiedTime"):
                    old["name"] = old.get("name") or f["name"]
                    old["path"] = f["path"]
                    continue
                if int(f.get("size") or 0) > MAX_FILE:
                    continue
                name = f["name"]
                if mime in GOOGLE_PDF:
                    data = gapi(key, f"https://www.googleapis.com/drive/v3/files/{f['id']}/export?mimeType=application%2Fpdf", raw=True)
                    mime, name = "application/pdf", re.sub(r"\.pdf$", "", name, flags=re.I) + ".pdf"
                else:
                    data = gapi(key, f"https://www.googleapis.com/drive/v3/files/{f['id']}?alt=media&supportsAllDrives=true", raw=True)
                    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
                    if ext in OFFICE:
                        pdf = _to_pdf(name, data)
                        if pdf:
                            data, mime, name = pdf, "application/pdf", name.rsplit(".", 1)[0] + ".pdf"
                ch = blobs.save_stream(data)
                known[f["id"]] = {"name": name, "mime": mime, "size": len(data), "rev": f.get("modifiedTime"), "path": f["path"],
                                  "ch": ch, "seen": int(time.time() * 1000), "changed": bool(old)}
                print(f"[relay] {'updated' if old else 'new'}: {name}")
            s.update(last=time.time(), error=None)
        except urllib.error.HTTPError as e:
            s["error"] = f"Google said {e.code}" + (" (is the folder still shared with the robot account?)" if e.code in (403, 404) else "")
        except Exception as e:
            s["error"] = str(e)
        _write(STATE, s)


def loop():
    time.sleep(20)
    while True:
        try:
            poll()
        except Exception as e:
            print("[relay]", e)
        wake.wait(EVERY)
        wake.clear()

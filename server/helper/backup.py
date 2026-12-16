"""Nightly backup of the Margin database.

Writes /backups/notes-YYYY-MM-DD.jsonl.gz: one JSON document per line, with file chunks included
(base64), so a backup alone is enough to rebuild everything with restore.py. Keeps the newest
BACKUP_KEEP files. Run by hand with:  docker exec margin-helper python backup.py now
"""
import base64
import datetime
import glob
import gzip
import json
import os
import sys
import time
import urllib.parse
import urllib.request

COUCH = os.environ.get("COUCH_URL", "http://couchdb:5984").rstrip("/")
DB = os.environ.get("COUCH_DB", "notes")
USER = os.environ.get("COUCHDB_ADMIN_USER", "")
PASS = os.environ.get("COUCHDB_ADMIN_PASSWORD", "")
HOUR = int(os.environ.get("BACKUP_HOUR", "3"))
KEEP = int(os.environ.get("BACKUP_KEEP", "14"))
OUT = "/backups"


def get(path):
    req = urllib.request.Request(COUCH + path)
    tok = base64.b64encode(f"{USER}:{PASS}".encode()).decode()
    req.add_header("Authorization", "Basic " + tok)
    req.add_header("Accept", "application/json")
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.load(r)


def run_backup():
    day = datetime.date.today().isoformat()
    tmp = os.path.join(OUT, f".notes-{day}.partial")
    final = os.path.join(OUT, f"notes-{day}.jsonl.gz")
    n = 0
    start = None
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        while True:
            q = {"include_docs": "true", "attachments": "true", "limit": "200"}
            if start:
                q["startkey"] = json.dumps(start)
                q["skip"] = "1"
            page = get(f"/{urllib.parse.quote(DB)}/_all_docs?" + urllib.parse.urlencode(q))
            rows = page.get("rows", [])
            if not rows:
                break
            for row in rows:
                doc = row.get("doc")
                if doc:
                    f.write(json.dumps(doc, separators=(",", ":")) + "\n")
                    n += 1
            start = rows[-1]["key"]
    os.replace(tmp, final)
    for old in sorted(glob.glob(os.path.join(OUT, "notes-*.jsonl.gz")))[:-KEEP]:
        os.remove(old)
    print(f"[backup] {final}: {n} records")
    return final


def loop():
    last = None
    while True:
        now = datetime.datetime.now()
        if now.hour == HOUR and last != now.date():
            try:
                run_backup()
                last = now.date()
            except Exception as e:  # keep trying next hour
                print("[backup] failed:", e)
        time.sleep(300)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "now":
        run_backup()
    else:
        loop()

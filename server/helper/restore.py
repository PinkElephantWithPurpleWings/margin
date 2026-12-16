"""Restore a Margin backup into an EMPTY database.

    docker exec -it margin-helper python restore.py /backups/notes-2026-12-16.jsonl.gz notes-restored

Then point the app at /db/notes-restored (Settings → Sync), check everything is there, and only
then (optionally) swap names. Never restores over an existing database.
"""
import base64
import gzip
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

COUCH = os.environ.get("COUCH_URL", "http://couchdb:5984").rstrip("/")
USER = os.environ.get("COUCHDB_ADMIN_USER", "")
PASS = os.environ.get("COUCHDB_ADMIN_PASSWORD", "")


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(COUCH + path, data=data, method=method)
    req.add_header("Authorization", "Basic " + base64.b64encode(f"{USER}:{PASS}".encode()).decode())
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.load(r)


def main(src, target):
    db = "/" + urllib.parse.quote(target)
    try:
        call("GET", db)
        sys.exit(f"Database '{target}' already exists. Pick a new name.")
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
    call("PUT", db)
    batch, n = [], 0
    with gzip.open(src, "rt", encoding="utf-8") as f:
        for line in f:
            doc = json.loads(line)
            doc.pop("_rev", None)
            for att in (doc.get("_attachments") or {}).values():
                att.pop("revpos", None)
                att.pop("digest", None)
            batch.append(doc)
            if len(batch) >= 100:
                call("POST", db + "/_bulk_docs", {"docs": batch}); n += len(batch); batch = []
                print(f"  {n} records…")
    if batch:
        call("POST", db + "/_bulk_docs", {"docs": batch}); n += len(batch)
    print(f"Restored {n} records into '{target}'. Remember to add your user as a member (server guide step 6).")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])

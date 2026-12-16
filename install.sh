#!/bin/bash
# Margin installer / updater for Unraid (or any Linux box with Docker + Docker Compose).
#
# Run this in the Unraid terminal (>_ icon, top right):
#   bash <(curl -fsSL https://raw.githubusercontent.com/PinkElephantWithPurpleWings/margin/main/install.sh)
#
# Running it again updates Margin. Your notes, passwords and login are kept.
# Settings you can override:  MARGIN_DIR (default /mnt/user/appdata/margin)  MARGIN_PORT (default 8095)
#                             MARGIN_REPO (default PinkElephantWithPurpleWings/margin)  GITHUB_TOKEN (only for a private fork)
# After this, Margin updates itself from inside the app (Settings → Updates). Re-run this only when
# the app says an update also changes the server.
set -euo pipefail

REPO="${MARGIN_REPO:-PinkElephantWithPurpleWings/margin}"
REF="${MARGIN_REF:-}"   # a tag like v1.2.0; empty = newest release (or main if there is none)
DIR="${MARGIN_DIR:-/mnt/user/appdata/margin}"
PORT="${MARGIN_PORT:-8095}"
DB="notes"

bold=$'\e[1m'; green=$'\e[32m'; yellow=$'\e[33m'; red=$'\e[31m'; off=$'\e[0m'
say()  { echo "${bold}==>${off} $*"; }
ok()   { echo "${green}✓${off} $*"; }
warn() { echo "${yellow}!${off} $*"; }
die()  { echo "${red}✗ $*${off}" >&2; exit 1; }
ask()  { local q="$1" def="${2:-}" a; read -r -p "$q${def:+ [$def]}: " a </dev/tty; echo "${a:-$def}"; }

echo
echo "${bold}Margin installer${off}  →  $DIR (port $PORT)"
echo

# ---------- 1. checks ----------
command -v docker >/dev/null || die "Docker is not installed or not running. On Unraid: Settings → Docker → Enable Docker."
docker info >/dev/null 2>&1 || die "Docker is not running (or this is not run as root)."
docker compose version >/dev/null 2>&1 || die "Docker Compose is missing. On Unraid: Apps tab → search 'Docker Compose Manager' → Install, then run this again."
command -v curl >/dev/null || die "curl is missing."
# (no 'cmd | grep -q' pipes in this script: with pipefail they can fail on a harmless broken pipe)
running="$(docker ps --format '{{.Names}}')"
if ! grep -qx margin-web <<<"$running"; then
  listening="$(ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null || true)"
  if grep -qE "[:.]$PORT\s" <<<"$listening"; then
    die "Port $PORT is already used by something else. Run again with another port, e.g.:  MARGIN_PORT=8096 bash <(curl -fsSL ...)"
  fi
fi
ok "Docker and Docker Compose found"

# ---------- 2. download ----------
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
api_auth=(); [ -n "${GITHUB_TOKEN:-}" ] && api_auth=(-H "Authorization: Bearer $GITHUB_TOKEN")
if [ -z "$REF" ]; then
  REF="$(curl -fsSL "${api_auth[@]}" "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1 || true)"
  REF="${REF:-main}"
fi
say "Downloading Margin ($REPO, $REF)…"
if [ -n "${GITHUB_TOKEN:-}" ]; then   # private fork: download through the API with the token
  dl=(-H "Authorization: Bearer $GITHUB_TOKEN" "https://api.github.com/repos/$REPO/tarball/$REF")
else
  dl=("https://codeload.github.com/$REPO/tar.gz/$REF")
fi
curl -fsSL "${dl[@]}" -o "$tmp/m.tgz" \
  || die "Could not download from GitHub. Check the internet connection${GITHUB_TOKEN:+ and the token}."
tar -xzf "$tmp/m.tgz" -C "$tmp"
src="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d -print -quit)"
[ -f "$src/server/docker-compose.yml" ] && [ -f "$src/app/index.html" ] || die "The download looks incomplete."

mkdir -p "$DIR"
first_install=1; [ -f "$DIR/.env" ] && first_install=0
# server files (never touches .env, couchdb/data or backups)
cp -f "$src/server/docker-compose.yml" "$src/server/nginx.conf" "$src/server/.env.example" "$DIR/"
mkdir -p "$DIR/helper" "$DIR/couchdb/local.d" "$DIR/couchdb/data" "$DIR/backups"
cp -f "$src/server/helper/"* "$DIR/helper/"
cp -f "$src/server/couchdb/local.d/margin.ini" "$DIR/couchdb/local.d/"
# the app (keeps optional vendor/ copies if you made them)
# Update the folder in place: the web container keeps the folder it started with, so deleting and
# recreating it would leave the old files being served.
mkdir -p "$DIR/app"
find "$DIR/app" -mindepth 1 -maxdepth 1 ! -name vendor -exec rm -rf {} +
cp -a "$src/app/." "$DIR/app/"
sed -i -e "s/- \"8095:80\"/- \"$PORT:80\"/" -e "s/\[PORT:8095\]/[PORT:$PORT]/" "$DIR/docker-compose.yml"
# the helper runs as Unraid's nobody:users (99:100): it writes backups and installs app updates
chown -R 99:100 "$DIR/app" "$DIR/backups"
ok "Files are in $DIR"

# ---------- 3. secrets ----------
if [ "$first_install" = 1 ]; then
  raw="$(head -c 600 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9')"   # reads a fixed amount, so no broken pipe
  pw="${raw:0:40}"; unset raw
  [ "${#pw}" -ge 24 ] || die "Could not make a random password."
  tz="$(cat /etc/timezone 2>/dev/null || readlink /etc/localtime 2>/dev/null | sed 's|.*/zoneinfo/||' || echo UTC)"
  cat > "$DIR/.env" <<EOF
# Made by the Margin installer. Keep this file private.
COUCHDB_ADMIN_USER=margin-admin
COUCHDB_ADMIN_PASSWORD=$pw
COUCHDB_DATABASE=$DB
BACKUP_HOUR=3
BACKUP_KEEP=14
TZ=${tz:-UTC}
EOF
  chmod 600 "$DIR/.env"
  ok "Created a random admin password (stored only in $DIR/.env)"
else
  ok "Keeping your existing passwords (.env)"
fi
set -a; . "$DIR/.env"; set +a
ADMIN="$COUCHDB_ADMIN_USER:$COUCHDB_ADMIN_PASSWORD"

# ---------- 3b. big files go on the hard drives, not the SSD ----------
# Photos, videos and the PDFs of notebooks you haven't used for a while are kept in a share on the
# Unraid array (hard drives). Your handwriting stays in the database (small, fast, on the SSD).
FILES="${MARGIN_FILES:-}"
if [ -z "$FILES" ]; then
  if [ -d /boot/config/shares ] || [ -d /mnt/user ]; then   # Unraid
    FILES=/mnt/user/margin-files
    cfg=/boot/config/shares/margin-files.cfg
    if [ ! -f "$cfg" ]; then
      die "One step first: in the Unraid web page open Shares → Add Share. Name: margin-files. Primary storage: Array
   (or Cache with the mover moving it to the Array). Click Add Share, then run this installer again."
    fi
    use="$(sed -n 's/^shareUseCache="\(.*\)"/\1/p' "$cfg" | head -1 || true)"
    case "$use" in
      prefer|only) warn "The margin-files share is set to stay on the cache SSD. In Shares → margin-files, set Primary storage to Array (or the mover to move it to the Array).";;
      *) ok "Big files will be stored on the hard drives (share: margin-files)";;
    esac
  else
    FILES="$DIR/files"
  fi
fi
mkdir -p "$FILES/blobs" "$FILES/backups" "$DIR/relay"
# move old backups from the SSD the first time
if [ -d "$DIR/backups" ] && [ -n "$(ls -A "$DIR/backups" 2>/dev/null || true)" ] && [ -z "$(ls -A "$FILES/backups" 2>/dev/null || true)" ]; then
  cp -a "$DIR/backups/." "$FILES/backups/" && rm -rf "$DIR/backups"/* && ok "Moved your backups to $FILES/backups"
fi
chown -R 99:100 "$FILES/blobs" "$FILES/backups" "$DIR/relay"
chmod 700 "$DIR/relay"
grep -q '^MARGIN_FILES=' "$DIR/.env" || echo "MARGIN_FILES=$FILES" >> "$DIR/.env"
grep -q '^MARGIN_BACKUPS=' "$DIR/.env" || echo "MARGIN_BACKUPS=$FILES/backups" >> "$DIR/.env"
grep -q '^COLD_DAYS=' "$DIR/.env" || echo "COLD_DAYS=45" >> "$DIR/.env"

# ---------- 4. start ----------
say "Starting Margin… (the first time this downloads LibreOffice for PowerPoint import, ~5–15 min)"
( cd "$DIR" && docker compose up -d --build ) || die "Docker Compose could not start the stack. See the messages above."
docker restart margin-web >/dev/null 2>&1 || true   # picks up a changed nginx.conf on re-runs

say "Waiting for the database…"
for i in $(seq 1 90); do
  if curl -fs "http://127.0.0.1:$PORT/db/_up" >/dev/null 2>&1; then break; fi
  sleep 2
  [ "$i" = 90 ] && die "The database did not start. Look at:  docker logs margin-couchdb --tail 50"
done
ok "Database is up"

couch() { curl -s -u "$ADMIN" -H 'Content-Type: application/json' "$@"; }
for d in _users _replicator "$DB"; do
  r="$(couch -X PUT "http://127.0.0.1:$PORT/db/$d")"
  grep -qE '"ok":true|file_exists' <<<"$r" || die "Could not create database $d: $r"
done
ok "Databases ready"

# ---------- 5. your login ----------
members="$(couch "http://127.0.0.1:$PORT/db/$DB/_security" | sed -n 's/.*"members":{"names":\[\([^]]*\)\].*/\1/p')"
if [ -n "$members" ]; then
  ok "Keeping your existing login ($members)"
  user="$(echo "$members" | cut -d, -f1 | tr -d '"')"
else
  echo
  echo "${bold}Make your Margin login${off} (what you type on your iPad / laptop; not the admin password)"
  while :; do
    user="$(ask 'Username' 'me')"
    [[ "$user" =~ ^[a-z0-9][a-z0-9._-]{0,30}$ ]] && break
    warn "Use lowercase letters, numbers, . _ or - only."
  done
  while :; do
    read -r -s -p "Password (8+ characters, hidden): " p1 </dev/tty; echo
    read -r -s -p "Same password again: " p2 </dev/tty; echo
    [ "$p1" = "$p2" ] && [ "${#p1}" -ge 8 ] && break
    warn "They didn't match or it was shorter than 8 characters. Try again."
  done
  esc="$(printf '%s' "$p1" | sed 's/\\/\\\\/g; s/"/\\"/g')"
  r="$(couch -X PUT "http://127.0.0.1:$PORT/db/_users/org.couchdb.user:$user" -d "{\"name\":\"$user\",\"password\":\"$esc\",\"roles\":[],\"type\":\"user\"}")"
  unset p1 p2 esc
  grep -qE '"ok":true|conflict' <<<"$r" || die "Could not create the login: $r"
  r="$(couch -X PUT "http://127.0.0.1:$PORT/db/$DB/_security" -d "{\"admins\":{\"names\":[],\"roles\":[]},\"members\":{\"names\":[\"$user\"],\"roles\":[]}}")"
  grep -q '"ok":true' <<<"$r" || die "Could not give $user access: $r"
  ok "Login '$user' can use the notes database (nobody else can)"
fi

# ---------- 6. private address through Caddy (optional) ----------
lan_ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
url=""
cf="$(ls /mnt/user/appdata/*addy*/Caddyfile 2>/dev/null | head -1 || true)"
if [ -n "$cf" ]; then
  existing="$(grep -oE 'host [a-z0-9.-]+' "$cf" | awk '{print $2}' | grep -E '(^|\.)notes\.' | head -1 || true)"
  if grep -q "127.0.0.1:$PORT\|$lan_ip:$PORT" "$cf" 2>/dev/null; then
    url="https://${existing:-<your notes address>}"
    ok "Caddy already sends ${existing:-an address} to Margin"
  else
    dom="$(grep -oE 'host [a-z0-9-]+\.[a-z0-9.-]+' "$cf" | head -1 | awk '{print $2}' | cut -d. -f2- || true)"
    echo
    echo "Found your Caddy config: $cf"
    name="$(ask "Private address for Margin (blank = skip)" "${dom:+notes.$dom}")"
    if [ -n "$name" ]; then
      first="$(grep -nE '^\s*@[A-Za-z0-9_-]+ host ' "$cf" | head -1 | cut -d: -f1 || true)"
      if [ -z "$first" ]; then
        warn "Couldn't work out where to add it automatically. Add this to $cf yourself:"
        printf '\n@notes host %s\nhandle @notes {\n\treverse_proxy %s:%s\n}\n\n' "$name" "$lan_ip" "$PORT"
      else
        indent="$(sed -n "${first}p" "$cf" | sed 's/[^[:space:]].*//')"
        cp "$cf" "$cf.bak-margin-$(date +%Y%m%d-%H%M%S)"
        # insert our block just before the first "@name host ..." matcher, with the same indentation
        awk -v n="$first" -v ind="$indent" -v host="$name" -v up="$lan_ip:$PORT" \
          'NR==n { print ind "@margin host " host; print ind "handle @margin {"; print ind "\treverse_proxy " up; print ind "}"; print "" } { print }' \
          "$cf" > "$tmp/Caddyfile.new"
        cat "$tmp/Caddyfile.new" > "$cf"   # keeps the file's owner and permissions
        caddy_c="$(docker ps --format '{{.Names}} {{.Mounts}}' | grep -i caddy | awk '{print $1}' | head -1 || true)"
        if [ -n "$caddy_c" ]; then
          docker restart "$caddy_c" >/dev/null; sleep 6
          clog="$(docker logs --since 10s "$caddy_c" 2>&1 || true)"
          if [ "$(docker inspect -f '{{.State.Running}}' "$caddy_c")" = true ] && ! grep -qi 'error.*adapt\|Error: ' <<<"$clog"; then
            ok "Added $name to Caddy and restarted it"
            url="https://$name"
          else
            bak="$(ls -t "$cf".bak-margin-* | head -1)"; cp "$bak" "$cf"; docker restart "$caddy_c" >/dev/null
            warn "Caddy didn't like the change, so your old Caddyfile is back. Add Margin to Caddy by hand (see docs/SERVER-GUIDE.md)."
          fi
        else
          warn "Added $name to $cf, but couldn't find the Caddy container. Restart Caddy yourself."
          url="https://$name"
        fi
      fi
    fi
  fi
fi

# ---------- done ----------
echo
echo "${green}${bold}Margin is running.${off}"
[ -n "$url" ] && echo "  Open on your devices (Tailscale on):  ${bold}$url${off}"
echo "  On your home network:                 http://$lan_ip:$PORT"
echo
echo "  iPad: open the address in Safari → Share → Add to Home Screen, open it from the icon,"
echo "        then Settings → Sync → sign in as '${user}'."
echo "  Backups: $FILES/backups (nightly)    Big files: $FILES (hard drives)    Updates: in the app (Settings → Updates)."
echo

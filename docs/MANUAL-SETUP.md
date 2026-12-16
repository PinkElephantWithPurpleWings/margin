# Margin manual setup (if the one-command installer can't run)

The normal way is the one command in [SERVER-GUIDE.md](SERVER-GUIDE.md). These are the same steps done by hand.

This guide puts Margin's sync server on your Unraid server. When you're done:

- **https://notes.yourdomain.com** opens the app on your iPad, laptop and phone. It only works when Tailscale is on, just like your other private `*.yourdomain.com` apps.
- Everything you write syncs between your devices within about a second.
- If a device is offline, it keeps working and catches up when it reconnects.
- A backup is made every night, and PowerPoint files are turned into slides automatically.

It takes about 30–45 minutes. Most of that is waiting for downloads.

> **Safety rules for this app**
> - Never add `notes` to the Cloudflare tunnel.
> - Never forward a router port to it.
> - The database stays private behind Tailscale.
> - The admin password in `.env` is only used for setup and backups. You sign in to the app with a separate, normal account (step 6).

---

## What gets installed

Three small containers run in one "stack" in `/mnt/user/appdata/margin`:

| Container | What it does | Port |
|---|---|---|
| `margin-web` | Serves the app and passes `/db/` to the database | **8095** (the only port) |
| `margin-couchdb` | The database your notes sync with | none (internal only) |
| `margin-helper` | Turns PowerPoint into PDF, and makes the nightly backup | none (internal only) |

---

## Step 1 — Install Docker Compose Manager

1. In the Unraid web page, open the **Apps** tab.
2. Search for **Docker Compose Manager** and click **Install**.

This adds the `docker compose` command, which starts all three containers together.

## Step 2 — Copy the files to the server

1. On your PC, open File Explorer and type `\\TOWER\appdata` in the address bar.
2. Make a new folder there called **`margin`**.
3. Copy **everything inside** `the `server` folder of the download` into `\\TOWER\appdata\margin\`.
4. Copy the folder `the `app` folder of the download` into `\\TOWER\appdata\margin\`. You should end up with `\\TOWER\appdata\margin\app`.

It should look like this:

```
margin\
  app\                 ← the app itself (index.html, js, css, icons…)
  couchdb\local.d\margin.ini
  helper\              ← Dockerfile, server.py, backup.py, restore.py
  docker-compose.yml
  nginx.conf
  .env.example
```

## Step 3 — Make your password file

1. In `\\TOWER\appdata\margin`, copy `.env.example` and rename the copy to **`.env`**.
   - If Windows hides the name, turn on *View → File name extensions*.
2. Open `.env` with Notepad.
3. Replace `change-me-to-a-long-random-password` with a long random password. Generate one with your password manager and save it there as "Margin CouchDB admin".
4. Make a share for big files: **Shares → Add Share**, name `margin-files`, **Primary storage: Array**. In a terminal run `mkdir -p /mnt/user/margin-files/blobs /mnt/user/margin-files/backups /mnt/user/appdata/margin/relay && chown -R 99:100 /mnt/user/margin-files /mnt/user/appdata/margin/relay`. The `MARGIN_FILES` lines in `.env` already point there.
5. Save the file. Don't paste this password anywhere else.

## Step 4 — Start the stack

1. In Unraid, click the **>_** (Terminal) icon at the top right.
2. Run these two commands, one at a time:

```bash
cd /mnt/user/appdata/margin
docker compose up -d --build
```

What they do:

- `cd` moves into the folder.
- `docker compose up -d --build` builds the helper and starts all three containers in the background (`-d`).

**The first run takes 5–15 minutes**, because it downloads LibreOffice (about 600 MB) for the PowerPoint converter. Later starts take seconds.

3. When it finishes, run:

```bash
docker ps --filter name=margin
```

You should see `margin-web`, `margin-couchdb` and `margin-helper`, all "Up".

## Step 5 — Quick check on your home network

On your PC, open **http://SERVER-IP:8095**. The Margin app should load.

You can't sign in yet. That's step 6.

## Step 6 — Create the notes database and your app account

Still in the Unraid terminal (and still in `/mnt/user/appdata/margin`), run these commands one at a time.

The first line loads your admin password from `.env`, so it never shows on screen:

```bash
set -a; . ./.env; set +a
ADMIN="$COUCHDB_ADMIN_USER:$COUCHDB_ADMIN_PASSWORD"
```

Create the system databases and the notes database. If one already exists you'll see `file_exists`, which is fine:

```bash
curl -s -u "$ADMIN" -X PUT http://localhost:8095/db/_users
curl -s -u "$ADMIN" -X PUT http://localhost:8095/db/_replicator
curl -s -u "$ADMIN" -X PUT http://localhost:8095/db/notes
```

Next, create **your own sign-in for the app**. Pick a different password from the admin one and save it in your password manager as "Margin app".

The `read -s` line asks for the password without showing it or saving it in history. Type it and press Enter:

```bash
read -s -p "New app password: " APPPW; echo
curl -s -u "$ADMIN" -X PUT http://localhost:8095/db/_users/org.couchdb.user:me \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"me\",\"password\":\"$APPPW\",\"roles\":[],\"type\":\"user\"}"
unset APPPW
```

Allow that account (and only that account) to use the notes database:

```bash
curl -s -u "$ADMIN" -X PUT http://localhost:8095/db/notes/_security \
  -H 'Content-Type: application/json' \
  -d '{"admins":{"names":[],"roles":[]},"members":{"names":["me"],"roles":[]}}'
```

Each command should answer with `{"ok":true}`, or `{"ok":true,"id":...}`.

## Step 7 — Give it its private name (Caddy)

Add this block to your Caddyfile, next to your other `@name host` entries (put in your server's IP):

```
@notes host notes.yourdomain.com
handle @notes {
	reverse_proxy SERVER-IP:8095
}
```

1. Save the Caddyfile. For the caddy-cloudflare app it is `\\TOWER\appdata\caddy-cloudflare\Caddyfile`.
2. In the Unraid **Docker** tab, click **caddy-cloudflare** → **Restart**.

If you use a wildcard DNS record (`*.yourdomain.com` → your server's Tailscale IP), you don't need a new DNS record. Caddy gets the HTTPS certificate by itself within a minute.

**Check:** with Tailscale on, open **https://notes.yourdomain.com** on your PC. You should see the app with a padlock in the address bar.

## Step 8 — Set up each device

Do this on the iPad first, then on your laptop and phone.

**iPad / iPhone (Safari):**

1. Turn Tailscale on.
2. Open **https://notes.yourdomain.com** in Safari.
3. Tap **Share → Add to Home Screen → Add**.
4. **Open Margin from the Home Screen icon from now on.**
   - This matters: iOS deletes website storage for sites you haven't opened in Safari for 7 days, but apps on the Home Screen are kept.
5. In the app, go to **Settings → Sync** and fill in:
   - Database address: `https://notes.yourdomain.com/db/notes`
   - Username: `me`
   - Password: your **app** password (not the admin one)
6. Tap **Connect**. The dot next to "Margin" turns green when it's synced.

**Laptop (Edge or Chrome):** open https://notes.yourdomain.com, then click the **install** icon at the right end of the address bar. Then do steps 5–6 above.

> Always use the `notes.yourdomain.com` address. Browsers keep data separately for each address, so notes you write at `SERVER-IP:8095` or in the local demo don't move over by themselves.
>
> If you already wrote notes at another address, open them there, export the notebooks as PDF, and import them in the real app.

## Step 9 — Test that sync really works

1. On the iPad, make a notebook and write something.
2. On the laptop, it should appear within a couple of seconds.
3. Turn on **Airplane mode** on the iPad and write a few more lines.
   - The toolbar says *offline · saved on this device*.
4. Turn Airplane mode off. The lines show up on the laptop. Nothing is lost.

## Step 10 — Backups

- A backup is written every night at 3 AM to `\\TOWER\appdata\margin\backups\notes-YYYY-MM-DD.jsonl.gz`.
- The 14 newest are kept. Each one contains everything, including PDFs and pictures.
- To make one right now:

```bash
docker exec margin-helper python backup.py now
```

- If you use the **Appdata Backup** plugin, `appdata/margin` is included automatically. That gives you a second copy.

**Restoring** never overwrites your live notes. It goes into a new database you can check first:

```bash
docker exec -it margin-helper python restore.py /backups/notes-2026-12-16.jsonl.gz notes-restored
```

Then give `me` access to `notes-restored` (the `_security` command from step 6, with `notes` changed to `notes-restored`). In the app, point **Settings → Sync** at `https://notes.yourdomain.com/db/notes-restored`.

## Step 11 — Updating the app later

1. Copy the new `app` folder over `\\TOWER\appdata\margin\app`.
2. Each device picks up the new version the next time Margin is opened. Closing and opening it twice makes sure.
3. You only need `docker compose up -d --build` again if files outside `app\` changed.

---

## If something goes wrong

| What you see | What it means / what to do |
|---|---|
| "Could not reach the server" | Tailscale is off on that device, or the address has a typo. Check https://notes.yourdomain.com opens. |
| "Wrong username or password" | Use the **app** account (`me` + app password), not the admin one. |
| "The database does not exist yet" | Step 6, the `PUT …/db/notes` line, didn't run. |
| "Not allowed to use that database" | Step 6, the `_security` command, didn't run, or the username in it is wrong. |
| Dot stays yellow / "offline" | That device has no connection to the server. Changes are safe on the device. Tap **Settings → Sync now** once you're back on Tailscale. |
| PowerPoint import fails | Run `docker logs margin-helper --tail 50` to see why. As a fallback, export the deck as PDF in PowerPoint and import the PDF. |
| A container keeps restarting | Run `docker logs margin-couchdb --tail 50`. Usually `.env` is missing, or a password contains a `#`, `$`, quote or space (stick to letters, numbers and `-` `_` `.`). |
| Page won't load at all | Run `docker ps --filter name=margin` to check all three are Up. Then try http://SERVER-IP:8095 on your home network. |

## Useful commands

```bash
cd /mnt/user/appdata/margin
docker compose ps            # are they running?
docker compose logs -f web   # watch the web server (Ctrl+C to stop watching)
docker compose restart       # restart all three
docker compose down          # stop the stack (your data stays in couchdb/data)
```

Admin page for the database: **https://notes.yourdomain.com/db/_utils/**. Sign in with the admin account from `.env`. You normally never need it.

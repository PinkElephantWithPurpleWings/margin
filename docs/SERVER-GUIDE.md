# Putting Margin on your server

Margin syncs through a small server stack: CouchDB, a web server and a helper. On Unraid you install it all with **one command**.

## One-command install (Unraid)

### Make a read-only GitHub token (once)

The repo is private, so Tower needs a key to download it. Make one that can only *read* this one repo:

1. On GitHub, go to your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Name:** `Tower Margin installer`. **Expiration:** 90 days is fine; you only need it when installing or updating.
3. **Repository access:** *Only select repositories* → **margin**.
4. **Permissions → Repository permissions → Contents:** *Read-only*. Leave everything else as it is.
5. Click **Generate token** and copy it. Save it in your password manager, and don't paste it anywhere else.

### Install

1. In Unraid, open the **Apps** tab, search **Docker Compose Manager**, and install it. You only do this once.
2. Click the **>_** icon at the top right to open a terminal.
3. Paste these two lines and press Enter. The first asks for your token without showing it or saving it in history; paste the token and press Enter again.

   ```bash
   read -rsp "GitHub token: " GITHUB_TOKEN; echo; export GITHUB_TOKEN
   bash <(curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github.raw" https://api.github.com/repos/PinkElephantWithPurpleWings/margin/contents/install.sh)
   ```

4. Answer the questions:
   - **Username / password:** what you'll sign in with on your iPad and laptop. The admin password is created for you and saved privately on the server.
   - **Private address:** if you use Caddy, the installer finds your Caddyfile, suggests `notes.<your domain>`, adds it, and restarts Caddy. If Caddy doesn't come back up afterwards, it puts your old Caddyfile back. Leave it blank to skip.

The first install takes 5–15 minutes, because it downloads LibreOffice for PowerPoint import. At the end it prints the address to open.

**To update later,** run the same two lines again. Your notes, passwords and login are kept.

## Set up each device

1. Turn on Tailscale (or whatever you use to reach your server privately).
2. Open your Margin address, for example `https://notes.yourdomain.com`.
   - **iPad / iPhone:** in Safari, tap **Share → Add to Home Screen**, then always open Margin from that icon. iOS clears website storage for sites you haven't opened in a while, but Home Screen apps are kept.
   - **Laptop:** in Edge or Chrome, click the install icon in the address bar.
3. In Margin, open **Settings → Sync**. The address is already filled in. Enter your username and password, then tap **Connect**. The dot next to "Margin" turns green.

## Keep it private

- Reach Margin through Tailscale (or a VPN) only. **Don't** put it on a public tunnel, and **don't** forward a router port to it.
- Only port 8095 is opened, for the web container. The database has no port of its own.
- Backups are made nightly in `appdata/margin/backups`, and the 14 newest are kept. Make one now with `docker exec margin-helper python backup.py now`.
- Restoring goes into a new database and never touches your live notes:
  `docker exec -it margin-helper python restore.py /backups/notes-YYYY-MM-DD.jsonl.gz notes-restored`

## If something goes wrong

| What you see | What to do |
|---|---|
| "Docker Compose is missing" | Install **Docker Compose Manager** from the Apps tab, then run the command again. |
| "Port 8095 is already used" | Put `export MARGIN_PORT=8096` on its own line before the two install lines. |
| "Could not download from GitHub" / 404 | The token is wrong or expired, or it doesn't have **Contents: Read-only** on the margin repo. Make a new one. |
| The app says "Could not reach the server" | Tailscale is off on that device, or the address has a typo. |
| "Wrong username or password" | Use the login you made in the installer, not the admin one. |
| PowerPoint import fails | Run `docker logs margin-helper --tail 50`. As a fallback, export the deck as PDF and import that. |
| Anything else | Run `cd /mnt/user/appdata/margin && docker compose ps` to check all three containers are Up. |

The same steps done by hand are in [MANUAL-SETUP.md](MANUAL-SETUP.md).

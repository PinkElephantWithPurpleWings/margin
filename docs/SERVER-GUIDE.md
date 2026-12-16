# Putting Margin on your server

Margin syncs through a small server stack: CouchDB, a web server and a helper. On Unraid you install it all with **one command**, and after that it updates itself from inside the app.

## One-command install (Unraid)

1. In Unraid, open the **Apps** tab, search **Docker Compose Manager**, and install it. You only do this once.
2. Make a share for big files, so photos, videos and old notes go on the hard drives and not the SSD: **Shares → Add Share**, name it `margin-files`, set **Primary storage** to **Array**, and click **Add Share**. (Or use Cache with the mover set to move files to the Array: new files land on the SSD and move to the hard drives overnight.)
3. Click the **>_** icon at the top right to open a terminal.
4. Paste this and press Enter:

   ```bash
   bash <(curl -fsSL https://raw.githubusercontent.com/PinkElephantWithPurpleWings/margin/main/install.sh)
   ```

5. Answer the questions:
   - **Username / password:** what you'll sign in with on your iPad and laptop. The admin password is created for you and saved privately on the server.
   - **Private address:** if you use Caddy, the installer finds your Caddyfile, suggests `notes.<your domain>`, adds it, and restarts Caddy. If Caddy doesn't come back up afterwards, it puts your old Caddyfile back. Leave it blank to skip.

The first install takes 5–15 minutes, because it downloads LibreOffice for PowerPoint import. At the end it prints the address to open.

## Where your data lives

- **Handwriting, notebooks and settings:** the CouchDB database in `appdata/margin` (normally the SSD). It's small and needs to sync fast.
- **Photos, videos and big uploads:** straight to the `margin-files` share on the hard drives.
- **Everything else that goes cold** moves to the hard drives every night (4 am by default): files nobody changed for 45 days, the PDFs and slides of notebooks nobody touched for 45 days, old versions of files, and the trash. It still opens in Margin; it just loads over the network and is then kept on the device for a while. Settings → Server storage shows how much is there and has a **Tidy up now** button.
- **Backups** go to `margin-files/backups` every night.
- Change the 45 days with `COLD_DAYS=…` in `appdata/margin/.env`, then run the install command again.

## Unraid icons

The three containers have icons on the Docker page (the Margin pen; with a purple database badge for CouchDB and an orange gear for the helper). Clicking **margin-web** → **WebUI** opens Margin.

## Updates

Margin updates itself:

- When Margin opens, it checks GitHub (through your server) for a new version, at most every 6 hours. If there is one, you'll see **"Margin 1.x is available"** with what's new and an **Update now** button. You'll also find it under **Settings → Updates**.
- **Update now** installs the new version on your server. Every device picks it up the next time Margin opens. Your notes aren't touched.
- If an update also changes the server containers, the app tells you and shows the install command above to paste into the Unraid terminal. Running it again keeps your notes, passwords and login.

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
| "Port 8095 is already used" | Run it with another port: `MARGIN_PORT=8096 bash <(curl -fsSL https://raw.githubusercontent.com/PinkElephantWithPurpleWings/margin/main/install.sh)` |
| "Update didn't work" | Run `docker logs margin-helper --tail 30`. Your server needs internet access to reach GitHub. |
| The app says "Could not reach the server" | Tailscale is off on that device, or the address has a typo. |
| "Wrong username or password" | Use the login you made in the installer, not the admin one. |
| PowerPoint import fails | Run `docker logs margin-helper --tail 50`. As a fallback, export the deck as PDF and import that. |
| Anything else | Run `cd /mnt/user/appdata/margin && docker compose ps` to check all three containers are Up. |

The same steps done by hand are in [MANUAL-SETUP.md](MANUAL-SETUP.md).

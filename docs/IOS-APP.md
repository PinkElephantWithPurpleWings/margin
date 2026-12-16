# Margin on your iPad (the iOS app)

The iOS app is Margin in a full-screen window, plus things Safari can't do:
**Apple Pencil Pro squeeze** (opens the tool palette at the pen tip) and **double-tap**
(pen ↔ eraser, or whatever you picked in Settings → Apple Pencil), and saving exports
through the share sheet. Your notes still live on your own server.

You don't need a Mac. GitHub builds the app file (`Margin.ipa`) for you, and the free
Windows program **Sideloadly** puts it on your iPad with your own Apple ID.

## 1. Download the app file
1. Open the repository's **Releases** page on GitHub.
2. Under the newest release, click **Margin.ipa** to download it.

## 2. Install Sideloadly on Windows
1. Download Sideloadly from **sideloadly.io** and install it.
2. If it says it needs iTunes or iCloud, install them from **apple.com** (the website
   versions, not the Microsoft Store ones), then restart Sideloadly.

## 3. Put Margin on the iPad
1. Plug the iPad into the PC with a cable. On the iPad tap **Trust** and enter the iPad passcode.
2. In Sideloadly: drag **Margin.ipa** into the window, pick your iPad, type your Apple ID
   (you type it yourself, in Sideloadly only), and click **Start**.
3. On the iPad, turn on **Developer Mode**: Settings → Privacy & Security → Developer Mode → on.
   The iPad restarts; confirm with **Turn On**.
4. Trust the app: Settings → General → **VPN & Device Management** → your Apple ID → **Trust**.

## 4. First start
Open **Margin** and type your server address, the same one you open in Safari
(for example `https://notes.example.com`). Make sure Tailscale is on.

To change it later: hold **three fingers** on the screen for a second → *Change server address…*,
or Settings → Apps → Margin → Address.

## 5. Every 7 days (free Apple ID)
With a free Apple ID the app stops opening after 7 days. Plug the iPad in and press
**Start** in Sideloadly again with the same Margin.ipa — your notes stay.
A paid Apple Developer account (99 USD/year) makes it last a year.

## Good to know
- The app needs to reach your server when it **starts** (Tailscale on). Once open, it keeps
  working like the web app. (Apple only lets web apps in other apps work fully offline for
  addresses built into the app, and your address isn't built in.)
- The Pencil hover preview works like in Safari.

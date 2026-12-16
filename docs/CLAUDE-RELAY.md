# Claude → Margin relay

Files Claude makes for you (study guides, cheat sheets, notes) land in Margin by themselves:

1. Claude saves the file into one Google Drive folder, **Margin Inbox**, using its Google Drive connector.
2. Your server checks that folder every 3 minutes. It uses a Google "robot account" (service account) that can see **only that folder**: nothing else in your Drive.
3. New files show up in Margin in the **From Claude** folder and on **Home** marked "Claude added". If Claude changes a file, Margin gets the new version ("Claude updated") and **your handwriting on it stays**.

Google Docs, Slides and Sheets arrive as PDF. Word and PowerPoint files are turned into PDF so you can write on them.
Nothing is exposed to the internet: your server only makes outgoing requests to Google.

## Set it up (about 10 minutes, once)

You need: the newer server files (run the install command on Tower again; see SERVER-GUIDE.md) and a Google account.

### 1. Make the folder
In Google Drive, make a folder called **Margin Inbox**. Copy its link: open the folder, then copy the address from the address bar (it contains `/folders/`).

### 2. Make the robot account
1. Go to **console.cloud.google.com** and sign in with the same Google account.
2. Top left, click the project picker → **New project** → name it `Margin relay` → **Create**, and make sure it's selected.
3. Search the top bar for **Google Drive API** → open it → **Enable**.
4. Search for **Service accounts** → **Create service account** → name `margin-relay` → **Create and continue** → skip the roles → **Done**.
5. Click the new account → **Keys** tab → **Add key** → **Create new key** → **JSON** → **Create**. A `.json` file downloads. This is the robot's password: don't share it or upload it anywhere else.
6. Copy the robot's email address (it looks like `margin-relay@margin-relay-12345.iam.gserviceaccount.com`).

### 3. Let the robot see only Margin Inbox
In Google Drive, right-click **Margin Inbox** → **Share** → paste the robot's email → **Viewer** → untick "Notify people" → **Share**.

### 4. Connect Margin
In Margin: **Settings → Claude relay** → **Choose the .json file** (or paste its contents) → paste the folder link → **Connect**. Margin checks with Google and shows "Watching". Then delete the `.json` file from your Downloads (your server keeps its own copy, readable only by the helper).

## The note for Claude

In claude.ai: **Settings → Profile → "What personal preferences should Claude consider in responses?"** paste:

> When I ask you to make a study guide, notes, a cheat sheet or another file for my notes app, also save the finished file as a PDF (or a Google Doc if you can't make a PDF) in my Google Drive folder "Margin Inbox", using the Google Drive connector. When I ask you to change a file you made before, update that same file in Margin Inbox (same name, same file) instead of making a new copy, so my notes on it are kept. Only put files there that I asked for, and tell me when you've saved one.

Make sure the **Google Drive** connector is turned on in Claude (Settings → Connectors).

## Turning it off
Settings → Claude relay → **Stop relay** deletes the robot key from your server. Files already in Margin stay. You can also delete the robot account in Google Cloud, or remove it from the folder's sharing.

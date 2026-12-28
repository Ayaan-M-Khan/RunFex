# Backups, cloud sync and moving your data

Keeping copies of your data, and getting it back.

## Backups

- **Backups:** **Settings → Backup** saves your tools, tasks and results, conversations, alerts and settings to a JSON file, and restores from one. Backups never include your password, API keys, ingest tokens or alerts about your account; you add keys again after restoring. The file isn't encrypted and holds your prompts, results and file diffs, so keep it somewhere private. The same card keeps backups **on this computer**, made when you ask or every day or week (off by default), and **recovery points**: exact copies of the whole database that RunFex makes before a restore and before an update that changes how data is stored, so you can go back. They're for undoing a mistake; they don't help if the disk fails ([details](../backups.md)). The project's GitHub repository holds only the code, never your data.

## Restoring

1. Open **Settings → Backup** and choose a backup file, a backup on this computer, or a cloud copy.
2. Look through the preview. It says what's in the copy, and what you have now that would be replaced.
3. Enter your RunFex password. RunFex makes a recovery point, then replaces your data.
4. Add your API keys again, and turn on the automations you want. They come back switched off.

Restoring replaces what's there and never merges. It's refused while tasks run. To undo it, go back to the recovery point in the same card. More about [backups and recovery points](../backups.md).

## Cloud Runner (your app in Google AI Studio)

Automations and background tasks run while RunFex is open. For work that should keep going while your computer is off, build **RunFex Cloud Runner** in your own Google AI Studio and connect it here:

- **The runner** is a small web app in your AI Studio. You run it: it's in your Google account, under Google's terms, and the RunFex project has no access to it. An encrypted copy from cloud sync can't be read there, but a Gemini job you give the runner is ordinary text that the runner and Google process. You sign in with Google and give it Gemini jobs; each runs on its server and keeps its result, any error and its token counts. The first Google account to sign in becomes its owner, and only the owner and the people they add can run jobs, so publishing it doesn't let anyone else spend your Gemini quota. Google's Gemini API terms apply to your runner: you must be 18 or over, they describe it as for professional or business purposes, and on the unpaid tier you shouldn't send confidential or personal information. If you let people in the EEA, Switzerland or the UK use it, Google requires the paid tier.
- **Connecting it, by signing in:** in RunFex, **Settings → Cloud sync**, enter your runner's address (as your browser shows it, like `your-runner.ai.studio`) and choose **Sign in to your runner**. Your browser opens the runner; sign in there with Google and click **Allow**. The runner sends the browser back to RunFex's own address (127.0.0.1) with a one-time code, and RunFex swaps the code for an access key directly with the runner, proving with a secret only it holds (PKCE) that it started the sign-in. You never see or copy the key, and the runner lists it under the desktop connection tab, labelled with the computer's name, where you can revoke it. The runner only sends codes to this computer's own address, and a code works once, within five minutes. Signing in again (when a key was revoked, say) gives the same connection a new key.
- **Connecting it with an access key:** in the runner, open the desktop connection tab and create an access key (shown once; the runner keeps only a scrambled copy). In RunFex, **Connect a tool → Cloud Runner (AI Studio)** and paste the feed URL, a space, then the key.
- **What you see here:** its jobs on Tasks (status, result and errors), with an alert when one fails, the map and Usage & Costs (Gemini's token counts per day and model), at each sync of API tools. The first sync brings in earlier jobs quietly, without an alert for each.
- **Its Overview page:** signing in to the runner opens on an Overview of RunFex on each of your computers: tokens, requests and AI runs this month, tokens per day for 30 days, how each AI is doing, what you ask for, your AI apps' connection status, whether backups are working, and the runner's own cloud jobs. See [Usage stats on the runner](#usage-stats-on-the-runner).
- **What's shared:** to read your jobs, RunFex sends the runner only the access key, over HTTPS (and, when you sign in, the one-time code and this computer's name). It can't start, stop or change jobs there. Revoke the key in the runner to cut RunFex off. With cloud sync on (below), it also sends encrypted copies of your data, and with usage stats on, a summary of counts for the Overview page.

### Cloud sync

**Settings → Cloud sync** keeps an encrypted copy of your data in the runner, so another computer can pick up where this one left off:

- **What's in a copy:** what a backup file holds: tools, tasks and their results, conversations, alerts, automations and settings. Never your password, API keys, ingest tokens or alerts about your account.
- **Encrypted here:** each copy is compressed and encrypted on this computer with AES-256-GCM, using a key made from your passphrase with scrypt. The passphrase never leaves this computer and isn't stored; RunFex keeps the key made from it, encrypted like your API keys. The runner stores data it can't read, in your own Google Cloud project, and keeps the newest five copies plus one a day for the week before.
- **While RunFex is closed:** nothing runs once its window closes, so backups wait. With cloud sync on, the card offers **Keep running in the tray** (and starting at sign-in), so copies keep going up.
- **Turning it on:** connect the Cloud Runner first (signing in is enough, see above), then choose a passphrase (at least 10 characters). It uses the connection's access key, so there's nothing else to paste. The first copy goes up straight away. **Back up now** uploads one at any time.
- **When copies go up:** a couple of minutes after you change something (once you stop, so a burst of changes goes up as one copy, and never more often than every five minutes), once an hour if anything else changed, and a last copy when RunFex quits or installs an update, if something changed since the last one. Nothing goes up when nothing changed.
- **Where it stands:** the status bar says when the last copy went up, or when your changes will; click it to open the card.
- **When the runner can't be reached** or is busy, RunFex tries again after 5, 15, 30 and 60 minutes, and the card says when. It only raises an alert once that has lasted an hour. A problem that needs you, such as a revoked key, alerts at once; **Sign in to your runner again** on the card fixes that one.
- **One passphrase for all your computers:** turning cloud sync on checks your passphrase against the newest copy already in the runner and tells you if it doesn't open it, so your computers don't end up with copies that need different passphrases.
- **On another computer:** install RunFex and create its account; the welcome screen links to **Bring it here from your Cloud Runner**. In **Settings → Cloud sync**, enter your runner's address, choose **Sign in to your runner**, sign in there with Google and click **Allow** in the browser. RunFex connects and lists the copies (or, if there are none yet, asks for a passphrase straight away); pick one, and enter its passphrase and your RunFex password. The restore keeps that computer's Cloud Runner connection, and turns on cloud sync with the same passphrase unless you untick it.
- **Forgot the passphrase?** It can't be recovered, and nobody can open the copies without it. Turn cloud sync on with a new passphrase and tick **Start over with this passphrase**; new copies use it, so use it on your other computers too.
- **Deleting copies:** **Copies in the cloud → Delete all** in RunFex, or the backups card in the runner. Turning cloud sync off stops uploads and forgets the key; copies already in the cloud stay until you delete them. A file restore keeps the Cloud Runner connection while cloud sync is on, so syncing carries on.
- **Cost:** the runner stores copies in Firestore in your own Google Cloud project. With billing off there, Google can't charge for it; if storage ever ran past the free quota, uploads would fail with a message rather than cost anything.

### Usage stats on the runner

With a Cloud Runner connected, RunFex sends a small summary for the runner's **Overview** page, so you can see how RunFex on each computer is doing from any browser:

- **What's in it:** counts and dates only: tokens and requests this month by AI app, tokens per day for 30 days, AI runs and how they went, how each AI is doing (runs, success rate, typical time, your ratings), the kinds of things you asked for and which AI answered, each AI app's connection status, and whether cloud sync is backing up, under this computer's name.
- **What's never in it:** prompts, answers, task, project or folder names, files or keys. An AI app is named by the app itself, not by what you called the connection. The runner checks every field against a fixed list and drops anything else.
- **When:** it's checked every 10 minutes and goes up when something changed, and every 20 minutes otherwise while RunFex runs, so the Overview shows when each computer last checked in.
- **Turning it off:** **Settings → Cloud sync → Show this computer's usage stats there**. Turning it off also asks the runner to remove this computer's stats; you can remove any computer's stats on the Overview page too.

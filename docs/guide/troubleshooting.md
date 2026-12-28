# Troubleshooting

Start with **AI Tools → Diagnostics**. It checks each connection and RunFex itself without asking an AI anything.

| What you see | What to do |
| --- | --- |
| An AI app isn't found | Install it from its page in **AI Tools**, then **Check again**. A new install can need RunFex restarted to be seen. |
| An AI app needs a sign-in | Its page opens the app's own sign-in. RunFex never asks for that password. |
| Gemini CLI refuses a personal Google account | Connect **Gemini (Antigravity)** instead. Google moved personal accounts there. |
| A request went to an unexpected AI | The task's **Why this AI** says why. Choose one yourself, or set one for a kind of work in **Settings → Smart routing**. |
| "This project doesn't allow…" | The project has its own list of AIs. Change it on its card in **Projects**. |
| Nothing is sent to any AI | Look for **Local-only mode** in **Settings → What leaves this computer**. |
| A task waits and doesn't start | Its row says why: another task is working in the same folder, or others are ahead of it. |
| An automation didn't run | Its **History** gives the reason. RunFex has to be open or in the tray. |
| Changes aren't in the folder | The task may be waiting for your review. Look under **Needs you** on Overview. |
| **Put back** left a file alone | It changed after the task, or no earlier copy was kept. The panel says which. |
| Usage or cost is missing | Not every provider reports it. [What each one shows](connecting-ais.md#what-each-integration-can-see). |
| Cloud sync can't reach the runner | RunFex tries again by itself. If the key was revoked, choose **Sign in to your runner again**. |
| An update won't install | Finish or cancel running tasks first. Otherwise download the installer from the [releases page](https://github.com/Ayaan-M-Khan/RunFex/releases) and run it over RunFex. |
| You forgot your password | With a linked Google account, sign in with Google and set a new one. There's no other reset, because your account exists only on your computer. [Getting back in](../account-recovery.md) has the details and how to start again without losing the old data. |
| Google sign-in doesn't come back to RunFex | Press **Open browser again**, or cancel and retry. The browser must run on the same computer. Some security programs block pages at `127.0.0.1`. A password always works. |
| No **Continue with Google** | This copy of RunFex was built without it, or no Google account is linked yet. Sign in with your password, then look in **Sign-in & security**. |
| RunFex says its database can't be opened | It leaves the file untouched. Copy `%APPDATA%\RunFex\data` somewhere safe before trying anything else, then restore a backup or go back to a recovery point. |

To report a problem, open an [issue](https://github.com/Ayaan-M-Khan/RunFex/issues) with your version and what you did. **Copy diagnostics** leaves out prompts, results, names, accounts, keys and folders, but read it before you post it. Report security problems as [SECURITY.md](../../SECURITY.md) says.

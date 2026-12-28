# Deleting your RunFex account and data

Your RunFex account exists only on your computer. The project has no copy, so you don't need to ask anyone.

1. **Save what you want to keep.** In RunFex, **Settings → Backup** saves your work to a file.
2. **If you use a Cloud Runner,** delete its copies and turn off usage stats in **Settings → Cloud sync**.
3. **Delete everything.** Open **Privacy & data → Delete everything** and confirm it's you. This removes your account, your Google account's ID, email and picture, your sign-in sessions, your keys and all your work, with the backups and recovery points in RunFex's folder.
4. **If you signed in with Google,** remove RunFex at [myaccount.google.com/connections](https://myaccount.google.com/connections). RunFex keeps none of Google's tokens, but Google may still list it.
5. **To remove the app too,** uninstall RunFex in Windows Settings, then delete the folder `%APPDATA%\RunFex`.

## Only unlinking Google

In **Sign-in & security**, set a password if you have none, then choose **Disconnect Google**. RunFex removes your Google account's ID, email and picture from its database, and your work stays. Recovery points made while it was linked still hold them: delete those in **Settings → Backup**.

## What isn't deleted

- Backup files you saved somewhere else.
- Logs and accounts of the AI apps you connected. Those belong to their own makers.
- What AI providers already received. Ask them, under their privacy policies.
- Anything you posted on GitHub.

If you can't sign in, quit RunFex and delete `%APPDATA%\RunFex`. **That can't be undone.** To keep the data, see [getting back in](docs/account-recovery.md).

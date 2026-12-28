# Getting back into RunFex

Your account exists only on your computer. The project has no copy of it, so nobody can reset it for you, and there is no reset email.

## What works

| You lost | What to do |
| --- | --- |
| **Your password**, and Google is linked | Choose **Continue with Google**. Within 10 minutes of signing in, open **Sign-in & security** and set a new password. The old one isn't asked for |
| **Your password**, and Google isn't linked | There is no reset. See [starting again](#starting-again) |
| **Your Google account**, and you have a password | Sign in with your password. Link another Google account, or unlink the old one |
| **Your Google account**, and you have no password | Get the account back from [Google](https://accounts.google.com/signin/recovery). If a RunFex window is still signed in, look there: downloading a backup needs a fresh Google sign-in, but your work can still be read and copied |
| **Your phone** (two-step codes) | Use one of your recovery codes in place of the code. Then make new ones |
| **Your phone and the recovery codes** | A window that is still signed in can't turn two-step off without a code. See [starting again](#starting-again) |
| **Your computer** | Install RunFex on another one, make an account, and restore a backup file or a cloud copy. Accounts aren't in backups |
| **The cloud sync passphrase** | It can't be recovered. Turn cloud sync off and on with a new one while you still have the data |

## If Google sign-in stops working

It needs the internet and a working Google client. If this copy of RunFex says Google didn't accept it, update RunFex. If you have a password, use it. Otherwise wait for Google, or install the newest version by hand from the [Releases page](https://github.com/Ayaan-M-Khan/RunFex/releases).

## Do this now

1. **Set a password** in Sign-in & security, even if you always use Google. It also works offline.
2. If you use two-step verification, keep the **recovery codes** somewhere other than your phone.
3. Turn on **scheduled backups** in Settings → Backup, and keep one copy on another disk. A backup file isn't encrypted.

## Starting again

This makes a new, empty RunFex and keeps the old data to one side.

1. Quit RunFex, also in the system tray.
2. Press Windows + R, type `%APPDATA%` and press Enter.
3. **Rename** the `RunFex` folder to `RunFex-old`. Don't delete it.
4. Open RunFex and make an account.
5. Restore your latest backup file in **Settings → Backup**, or a cloud copy in **Settings → Cloud sync**. Backup files RunFex made on this computer are in `RunFex-old\data\backups`. Files with `recovery` in their name are whole databases and can't be restored this way.

Work that isn't in a backup stays in `RunFex-old`. API keys aren't in backups, so add them again. When you're sure you need nothing from it, delete `RunFex-old`: it holds your old data and keys.

## Deleting your account

**Privacy & data → Delete everything** removes the account and all of RunFex's data on this computer. If you signed in with Google, also remove the app at [myaccount.google.com/connections](https://myaccount.google.com/connections). The [privacy policy](../PRIVACY.md) says what else may remain.

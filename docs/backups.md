# Backups and recovery points

RunFex keeps copies of your data in three ways. None is on unless you use it, except recovery points.

| | Backup on this computer | Cloud sync | Recovery point |
|---|---|---|---|
| What it holds | The same as a downloaded backup file | The same, encrypted with your passphrase | The whole database, exactly |
| Your password and keys | Never | Never | Yes, protected as in the live database |
| Your account, linked Google address and alerts about them | Never | Never | Yes |
| Where | `backups` in the data folder | Your own Cloud Runner | `backups` in the data folder |
| When | When you press the button, or every day or week if you choose | After changes, and as RunFex quits | Before a restore, before going back, and before a version that changes how data is stored |
| Deleted | By you, or the oldest scheduled ones past the number you choose to keep | The runner keeps the newest five, and one a day for the week before | By you |

A backup holds the paths of folders in your tasks, automations, project settings and limits. The counts behind limits hold no paths since the version after 1.35.0; [copies made earlier](data-flow.md#copies-made-earlier) do.

Deleting work in RunFex, or the retention setting, doesn't change copies made earlier. To remove that work completely, delete the older backups and recovery points too. If RunFex stops while a copy is being written, an unfinished `.part` file can stay in the folder; it isn't listed, and it can be deleted while RunFex is closed.

"Delete everything" on the Privacy page also removes the backups and recovery points on this computer.

## Recovery points

A recovery point is made with SQLite's `VACUUM INTO`. Like the live database it holds your password's hash, sign-in sessions and API keys. The keys are still encrypted with `master.key`, which isn't copied. The folder and files are readable only by your account (0700 and 0600; on Windows the profile folder's own permissions apply). Don't copy one off the computer; use a backup for that.

Going back to a recovery point happens at the next start, before the database is opened. What was there is kept as another recovery point first. If the chosen file is damaged, or anything else fails, the database stays as it was.

If RunFex can't make a recovery point before a restore (a full disk, say), nothing is replaced. Before an update that only adds to the database, it says so in the log and starts anyway.

For developers: raise `SCHEMA_VERSION` in `server/db.js` with every change to how data is stored.

## Cloud sync

- One deadline covers everything RunFex does as it closes (6 seconds, or 10 before an update). A change that didn't get up in time is remembered and goes up a few minutes after the next start.
- A failure that may pass is tried again after 5, 15, 30, then 60 minutes, also after a restart. One that needs you says what to do.
- Several computers can use one runner with one passphrase. Their data is never merged: restoring a copy replaces what's on that computer. If other computers' copies push this one's out, RunFex notices within a day and sends it again.
- A copy can be 16 MB at most once compressed. The card warns from 80% of that.
- Restoring is refused while tasks run.

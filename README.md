# @mrizwanashiq/claude-switch

Switch the Claude Code account for every session on your machine, like `gh auth switch`. Save each account you use once, then move between them with one command.

Works on macOS, Windows and Linux. No dependencies.

The story behind it, and how Claude Code stores logins: [read it on Medium](https://mrizwanashiq.medium.com/necessity-is-the-mother-of-invention-how-i-built-a-one-command-account-switcher-for-claude-code-090cb6c853fe).

## Requirements

- Node.js 18 or newer
- Claude Code installed, and logged in at least once (run `claude` and sign in)

## Install

```
npm install -g @mrizwanashiq/claude-switch
claude-switch setup
```

`setup` adds a short `cc` command to your shell:

| System | Where `cc` is added |
|---|---|
| macOS / Linux (zsh) | `~/.zshrc` |
| Linux (bash) | `~/.bashrc` |
| Windows | your PowerShell profile |

Open a new terminal (or PowerShell window) afterwards so `cc` is available. Running `setup` again is safe; it never adds the line twice.

You can always use the full name `claude-switch` instead of `cc`. On macOS and Linux `cc` is a shell shortcut, not a real command, because `cc` is also the name of the C compiler and replacing it would break builds.

## First-time setup

1. Save the account you are logged in on right now:

   ```
   cc save work
   ```

   Do this first. Switching away from a login that is not saved would lose it, so `cc` refuses until you save it.

2. Add every other account you use:

   ```
   cc add personal
   ```

   This opens the Claude login in your browser. Make sure you sign in to the right claude.ai account there: log out of claude.ai first, or use a private window. When the login finishes, it is saved under that name.

3. Check the list:

   ```
   cc
   ```

   ```
   * work       you@company.com
     personal   you@gmail.com
   ```

   `*` marks the active account.

## Switching accounts

1. Close every Claude Code session: exit `claude` in your terminals and quit VS Code (or any other editor running Claude Code).
2. Switch:

   ```
   cc personal
   ```

3. Open your sessions again. They now use the new account.

### Why close sessions first

Each open session keeps its login in memory and writes it back when its token renews. If a session is still open, it can silently switch you back to the old account a few minutes later. `cc` checks for open sessions and refuses to switch while any are running.

### In a hurry: `--force`

```
cc personal --force
```

Switches even with sessions open. Right after, restart every terminal session and reload every VS Code window (Command Palette, then "Developer: Reload Window"). Skipping this is the most common reason a switch "does not stick".

### Preview a switch

```
cc personal --dry-run
```

Shows what would happen and changes nothing.

## All commands

| Command | What it does |
|---|---|
| `cc` | List saved accounts, `*` marks the active one |
| `cc NAME` | Switch to NAME |
| `cc NAME --dry-run` | Show what a switch would do, change nothing |
| `cc NAME --force` | Switch even with sessions open (restart them right after) |
| `cc add NAME` | Sign in with a new account and save it as NAME |
| `cc save NAME` | Save the account you are logged in on now as NAME |
| `cc rename OLD NEW` | Rename a saved account |
| `cc remove NAME` | Delete a saved account (not the active one) |
| `cc usage` | Show the 5-hour and weekly limits for every saved account |
| `cc smart` | Switch to the account with the most room, if the active one is near its limit |
| `cc help` | Show the commands |
| `claude-switch setup` | Add the `cc` shortcut to your shell |

## Renaming and removing accounts

```
cc rename work rizwan
cc remove personal
```

Renaming keeps the login; nothing needs signing in again. `remove` refuses the active account, since that would leave your current login unsaved: switch to another account first. A removed account can be added back any time with `cc add NAME`.

## Checking limits

```
$ cc usage
* main       5h  12% (resets 11:40 AM, in 4h08m)   week  34% (resets Sun 3:00 AM, in 4d19h)
  second     5h   0%   week 100% (resets 11:00 PM, in 15h28m)
```

The active account uses the live login as is. A saved account whose access token has expired is renewed first and the new login is saved back to that profile, so the next `cc NAME` still works. If the renewal is refused, the row says so and the profile is left untouched: sign it in again with `cc remove NAME && cc add NAME`.

The limits come from an undocumented Anthropic endpoint. It can change without notice, so this command may break before the switcher itself does.

## Smart switching

`cc smart` reads the same limits as `cc usage`, then decides:

- The active account is under 90% on both its 5-hour and weekly limits: it stays.
- It is at 90% or more on either: it switches to the account with the lowest usage that is itself under 90%, exactly like `cc NAME` (so close your sessions first, or add `--force`).
- Every account is near its limit: nothing changes, and it tells you which account frees up first and when.

`cc smart --dry-run` shows the decision without switching.

## What changes when you switch

- **Changes:** the Claude account all sessions use.
- **Stays the same:** your MCP connector logins (Slack, GitHub and others), settings, history and projects.
- Before each switch, the outgoing account's latest tokens are saved back to its profile, so a profile never goes stale.
- Every switch is verified. If the write did not take, the previous login is restored automatically.

## Where logins are stored

Logins never leave your machine and are not sent anywhere.

| System | Location |
|---|---|
| macOS | The Keychain, one item per account (`Claude Code-profile-NAME`) |
| Windows | `%USERPROFILE%\.claude\switch-profiles\NAME.json` |
| Linux | `~/.claude/switch-profiles/NAME.json` (readable only by you) |

If you set `CLAUDE_CONFIG_DIR`, profiles are kept under that folder instead of `.claude`.

## Troubleshooting

**"The active login is not saved under any profile"**
You are logged in on an account `cc` does not know yet. Run `cc save NAME` for it, then switch.

**"N Claude session(s) still open"**
Close all Claude Code sessions and editors, then run the switch again. Or use `--force` and restart them right after.

**The switch went back to the old account**
A session that was open during the switch renewed its token. Close everything, then run `cc NAME` again.

**`cc: command not found`**
Open a new terminal after `claude-switch setup`. If it still fails, run `claude-switch setup` again and check the file it names.

**`claude-switch` disappeared after changing Node versions**
Version managers like fnm, nvm and volta keep global npm packages separate for each Node version. After you switch Node versions, install it again with `npm install -g @mrizwanashiq/claude-switch`. Your saved accounts are kept; only the command needs reinstalling.

**macOS asks to allow `security` to use the Keychain**
Click "Always Allow". `cc` uses the built-in `security` tool to read and save logins.

**Windows: sessions are not detected**
The open-session check finds the standalone Claude Code app (`claude.exe`). If you installed Claude Code through npm, close your sessions yourself before switching.

## Update

```
npm update -g @mrizwanashiq/claude-switch
```

Your saved accounts are kept.

## Uninstall

```
npm uninstall -g @mrizwanashiq/claude-switch
```

Then remove the `cc` line from your shell file (`~/.zshrc`, `~/.bashrc` or your PowerShell profile). Saved profiles stay until you delete them: the `Claude Code-profile-*` items in Keychain Access on macOS, or the `switch-profiles` folder elsewhere.

## Author

Built by [Rizwan Ashiq](https://rizwanashiq.com). Read [how and why I built it](https://mrizwanashiq.medium.com/necessity-is-the-mother-of-invention-how-i-built-a-one-command-account-switcher-for-claude-code-090cb6c853fe).

## License

MIT

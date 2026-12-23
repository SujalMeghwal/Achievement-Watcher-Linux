# What's new (Linux port)

## 2.1.0 (2026-12-18)

### Fixed
* Games whose emulator saves in a `RUNE` folder were listed in the app but never notified: the watchdog had its own, shorter folder list. The app and the watchdog now read one list (`app/lib/steam-local/emulators.js`), and a test fails if any folder is left unwatched.
* An unlock written within 0.6 s of the previous write was dropped.
* A game launched for the first time could unlock something before its folder was noticed. Folders are now picked up within 10 s, and recent unlocks in them are still announced.
* A prefix reachable by two paths (symlinked `compatdata`) is watched once.

### Faster
* The popup no longer waits for the icon to download. In a local test it appears about 0.4 s after the file is written (it took over 6 s before).
* A game's achievement list and icons are fetched when it starts, not at its first unlock.
* A first run loads six games at a time (about 1.5 s instead of 2.2 s for three games).

### New
* **Games outside Steam**: sandbox launchers, Heroic, Lutris or plain Wine prefixes (Settings > Folders).
* **Spoiler guard**: locked achievements are blurred until you click them (Settings > General).
* **Health check**: `cd service/watchdog && npm run doctor` shows what is watched and why a game may have no achievements. It prints counts only, no spoilers. It also warns when an emulator's file lists fewer achievements than the game has, because some games then lose unlocks.
* **New look**: a quieter dark theme, named sort buttons, a search box that is always there, and a meter with one notch per achievement.

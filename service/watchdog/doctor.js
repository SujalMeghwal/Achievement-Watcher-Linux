"use strict";

/*
  "Why did I get no achievement?"  node service/watchdog/doctor.js
  Counts only: no achievement names or descriptions, so it can't spoil a game.
*/

const fs = require("fs/promises");
const path = require("path");
const ini = require("@xan105/ini");
const monitor = require("./monitor.js");
const steam = require("./steam.js");
const prefixes = require("../../app/lib/steam-local/prefixes.js");
const steamLocal = require("../../app/lib/steam-local");
const appData = require("./util/appData.js");

const KNOWN = new Set(["CODEX", "RUNE"]); //emulator folders under Public/Documents/Steam

const exists = (file) => fs.stat(file).catch(() => null);
const when = (ms) => new Date(ms).toLocaleString();

async function gameName(appid) {
  try { return (await steam.loadSteamData(appid, "english")).name; } catch { return `App ${appid}`; }
}

//Numbers the game saves next to its achievements (collectibles, counters...)
async function savedStats(dir) {
  try {
    const data = ini.parse(await fs.readFile(path.join(dir, "stats.ini"), "utf8"));
    return Object.values(data.UserStats || data.Stats || {}).filter((value) => +value > 0).length;
  } catch {
    return 0;
  }
}

async function main() {
  const extra = await prefixes.getFolders();
  console.log(`Folders outside Steam: ${extra.length ? extra.join(", ") : "none (add them in Settings > Folders)"}`);

  const folders = await monitor.getFolders(path.join(appData, "Achievement Watcher/cfg/userdir.db"));
  const seen = new Set();
  let problems = 0;

  for (const { dir, options } of folders) {
    const real = await fs.realpath(dir).catch(() => null);
    if (!real || seen.has(real)) continue;
    seen.add(real);

    for (const appid of (await fs.readdir(real).catch(() => [])).filter((name) => /^[0-9]+$/.test(name))) {
      const game = path.join(real, appid);
      let file = null;
      for (const entry of await fs.readdir(game, { recursive: true }).catch(() => [])) {
        if (options.file.includes(path.basename(entry))) { file = path.join(game, entry); break; }
      }

      console.log(`\n${await gameName(appid)} (${appid})\n  watched: ${real}`);
      if (!file) {
        console.log("  no achievement file yet");
        continue;
      }
      const listed = await monitor.parse(file).catch(() => []);
      const unlocked = listed.filter((a) => a.Achieved).length;
      const stats = await savedStats(game);
      console.log(`  unlocked: ${unlocked}, file last written ${when((await exists(file)).mtimeMs)}`);

      //RUNE/CODEX only answer for achievements already in their file. Unreal games read every
      //achievement before writing one, so a short list makes them drop unlocks.
      if (KNOWN.has(path.basename(real)) && path.basename(file) === "achievements.ini") {
        const expected = await steam.loadSteamData(appid, "english")
          .then((data) => (data.achievement && data.achievement.list ? data.achievement.list.length : 0), () => 0);
        if (expected > 0 && listed.length < expected) {
          problems++;
          console.log(`  WARNING: the file lists ${listed.length} of ${expected} achievements. Some games, such as`);
          console.log("  Unreal ones, lose unlocks for achievements that are missing from this file.");
          continue;
        }
      }
      if (unlocked === 0 && stats > 0) {
        problems++;
        console.log(`  WARNING: the game saves stats (${stats} above zero) but has recorded no achievement.`);
        console.log("  Achievement Watcher can only show what gets written to this file.");
      }
    }
  }

  //Emulators we don't know yet
  for (const driveC of await steamLocal.getProtonPrefixes()) {
    const base = path.join(driveC, "users/Public/Documents/Steam");
    for (const name of await fs.readdir(base).catch(() => [])) {
      if (!KNOWN.has(name)) {
        problems++;
        console.log(`\nWARNING: unsupported emulator folder, not watched: ${path.join(base, name)}`);
      }
    }
  }

  console.log(problems ? `\n${problems} warning(s).` : "\nNo problems found.");
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });

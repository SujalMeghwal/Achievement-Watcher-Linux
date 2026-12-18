"use strict";

/*
  Guard against "the app sees the game but the watchdog never notifies": every emulator folder of every
  source must come out of the watchdog's folder list with file names to react to. Fake HOME, nothing real touched.
*/

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aw-emu-")));
process.env.HOME = home;
process.env.XDG_CONFIG_HOME = path.join(home, ".config");
process.env.STEAM_ROOT = path.join(home, "Steam");

const EMULATORS = require("../../../app/lib/steam-local/emulators.js");
const prefixes = require("../../../app/lib/steam-local/prefixes.js");
const monitor = require("../monitor.js");

(async () => {
  //A sandboxed game, the same prefix also linked from Steam's compatdata, and wine's "z: = /" link
  const driveC = path.join(home, "sandboxes/game/home/.proton-compatdata/123/pfx/drive_c");
  const dirs = EMULATORS.flatMap((emu) => emu.prefixDirs.map((dir) => ({ emu, dir: path.join(driveC, dir) })));
  for (const { dir } of dirs) fs.mkdirSync(path.join(dir, "123"), { recursive: true });
  fs.mkdirSync(path.join(home, "Steam/steamapps/compatdata"), { recursive: true });
  fs.symlinkSync(path.join(home, "sandboxes/game/home/.proton-compatdata/123"), path.join(home, "Steam/steamapps/compatdata/123"));
  fs.mkdirSync(path.join(driveC, "../dosdevices"), { recursive: true });
  fs.symlinkSync("/", path.join(driveC, "../dosdevices/z:"));

  const userdir = path.join(home, "userdir.db");
  const watched = async () => (await monitor.getFolders(userdir)).filter((f) => f.dir.startsWith(home + "/sandboxes"));

  assert.strictEqual((await watched()).length, dirs.length, "found through Steam's compatdata link");
  await prefixes.setFolders([path.join(home, "sandboxes")]);
  const list = await watched();
  assert.strictEqual(list.length, dirs.length, "one entry per folder, although there are two routes to it");

  for (const { emu, dir } of dirs) {
    const entry = list.find((f) => f.dir === dir);
    assert.ok(entry, `${emu.source}: ${dir} is not watched`);
    assert.ok(entry.options?.file?.length > 0, `${emu.source}: no file names to react to`);
  }
  console.log(`ok - all ${dirs.length} emulator folders are watched`);

  fs.rmSync(path.join(home, "Steam/steamapps/compatdata/123"));
  assert.strictEqual((await watched()).length, dirs.length, "found through the added folder alone");
  await prefixes.setFolders([]);
  assert.strictEqual((await watched()).length, 0);
  console.log("ok - folders outside Steam come only from the user's list");

  fs.rmSync(home, { recursive: true, force: true });
  console.log("all emulator folder tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

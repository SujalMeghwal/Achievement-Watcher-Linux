"use strict";

/*
  Wine/Proton prefixes that live outside Steam's compatdata: a sandbox launcher, Heroic, Lutris, ~/.wine...
  The user names the parent folders (Settings > Folders > Game folders outside Steam), every drive_c below is used.
*/

const fsp = require("fs/promises");
const os = require("os");
const path = require("path");

const MAX_DEPTH = 6;   //<folder>/<game>/home/.proton-compatdata/<appid>/pfx/drive_c
const MAX_DIRS = 5000; //safety net if someone picks a huge folder
const SKIP = new Set(["dosdevices", ".cache", ".dxvk-cache", "node_modules", "proc", "sys"]);

const configFile = () => path.join(os.homedir(), ".config/achievement-watcher/prefix_folders.json");

async function getFolders() {
  try {
    const list = JSON.parse(await fsp.readFile(configFile(), "utf8"));
    return Array.isArray(list) ? list.filter((dir) => typeof dir === "string" && path.isAbsolute(dir)) : [];
  } catch {
    return [];
  }
}

async function setFolders(list) {
  await fsp.mkdir(path.dirname(configFile()), { recursive: true });
  await fsp.writeFile(configFile(), JSON.stringify([...new Set(list)], null, 2));
}

//Every drive_c folder below the given folders. Symlinks are not followed (wine's dosdevices point at "/")
async function findDriveC(folders) {
  const found = [];
  let budget = MAX_DIRS;

  async function walk(dir, depth) {
    if (budget-- <= 0) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      if (entry.name === "drive_c") found.push(child);
      else if (depth < MAX_DEPTH) await walk(child, depth + 1);
    }
  }

  for (const folder of folders) await walk(folder, 1);
  return found;
}

module.exports = { configFile, getFolders, setFolders, findDriveC };

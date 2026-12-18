"use strict";

/*
  THE list of Steam emulator save folders. The app and the watchdog both read it, so a source can't be
  listed in one and silently missing from the other. To add an emulator, add one entry here:
    source     name shown in the app
    files      achievement file names the watchdog reacts to (required, checked by test/emulators.js)
    filter     which sub paths are game folders (default: an appid)
    prefixDirs where it saves inside a Proton/Wine prefix, relative to drive_c
*/

const APPID = /([0-9]+)/;
const EMPRESS_APPID = /([0-9]+)\/remote\/([0-9]+)/;

module.exports = [
  {
    source: "CODEX", files: ["achievements.ini"], filter: APPID,
    prefixDirs: ["users/Public/Documents/Steam/CODEX", "users/steamuser/AppData/Roaming/Steam/CODEX"]
  },
  { source: "RUNE", files: ["achievements.ini"], filter: APPID, prefixDirs: ["users/Public/Documents/Steam/RUNE"] },
  {
    source: "Goldberg", files: ["achievements.json", "achievements.ini"], filter: APPID,
    prefixDirs: ["users/steamuser/AppData/Roaming/Goldberg SteamEmu Saves", "users/steamuser/AppData/Roaming/GSE Saves"]
  },
  {
    source: "EMPRESS", files: ["achievements.json"], filter: EMPRESS_APPID,
    prefixDirs: ["users/steamuser/AppData/Roaming/EMPRESS", "users/Public/Documents/EMPRESS"]
  },
  {
    source: "SKIDROW", files: ["achieve.dat"], filter: APPID,
    prefixDirs: ["users/steamuser/AppData/Local/SKIDROW", "users/steamuser/Documents/SkidRow"]
  },
  { source: "SmartSteamEmu", files: ["stats.bin"], filter: APPID, prefixDirs: ["users/steamuser/AppData/Roaming/SmartSteamEmu"] },
  { source: "CreamAPI", files: ["CreamAPI.Achievements.cfg"], filter: APPID, prefixDirs: ["users/steamuser/AppData/Roaming/CreamAPI"] }
];

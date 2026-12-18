"use strict";

const instance = new (require('single-instance'))('Achievement Watchdog');
const { spawn } = require("child_process");
const path = require('path');
const nodeFs = require('fs/promises');
const watch = require('node-watch');
const processes = require('./util/process.js');
const websocket = require("./websocket.js");
const fs = require("@xan105/fs");
const settings = require('./settings.js');
const monitor = require('./monitor.js');
const steam = require("./steam.js");
const track = require("./track.js");
const legitSteam = require("./legit.js");
const humanizeDuration = require("humanize-duration");
const notify = require("./notification/toaster.js");
const debug = require("./util/log.js");
const { crc32 } = require('crc');

const appData = require("./util/appData.js");
const cfg_file = {
  option: path.join(appData,"Achievement Watcher/cfg","options.ini"),
  userDir: path.join(appData,"Achievement Watcher/cfg","userdir.db")
}

const now = () => Math.floor(Date.now() / 1000);

const RESCAN = 10 * 1000; //ms between looks for new game folders
const DEBOUNCE = 150; //ms of quiet before a save file is read: emulators often write it several times in a row
const CATCH_UP = 5 * 60; //s: unlocks this recent are still announced when a game's folder shows up for the first time

var app = {
  cache : [],
  options : {},
  watcher: [],
  timers: new Map(), //achievement file -> pending debounce
  queues: new Map(), //achievement file -> its processing chain (never two reads of one file at once)
  warming: Promise.resolve(), //background loading of game schemas and icons
  unknownRunning: new Set(), //appids we can't tell are running (warned once)
  start: async function() {
   try{
     let self = this;
     self.cache = [];

     debug.log("Achievement Watchdog starting ...");

     debug.log("Loading Options ...");
     self.options = await settings.load(cfg_file.option);
     debug.log(self.options);
     debug.log("[Toast] will use libnotify (notify-send)");

     try {
        self.watcher[0] = watch(cfg_file.option, function(evt, name) {
              if (evt === "update") {
                debug.log("option file change detected -> reloading");
                self.watcher.forEach( (watcher) => watcher?.close() );
                self.watcher = [];
                self.start();
              }
        });
     }catch(err){
        debug.warn("No option file > settings live reloading disabled");
     }

     if (self.options.achievement_source?.legitSteam != 0) {
        legitSteam.start({
          getOptions: () => self.options,
          notify: (message, kind) => notify(message, self.notifyOptions(kind)),
          onSession: (event, appid, session) => self.onSession(event, appid, session)
        }).catch((err) => debug.error(err));
     } else {
        legitSteam.stop();
        debug.log("Legit Steam source is disabled");
     }

     self.watchedDirs = new Set();
     await self.watchFolders();

     //A game launched for the first time creates its emulator folder (in its Proton prefix) then: pick it up
     clearInterval(self.rescanTimer);
     self.rescanTimer = setInterval(() => self.watchFolders({ catchUp: true }).catch((err) => debug.error(err)), RESCAN);

    }catch(err){
      debug.error(err);
      instance.unlock();
      process.exit();
    }
  },
  watchFolders: async function ({ catchUp = false } = {}) {
     const self = this;
     for (let folder of await monitor.getFolders(cfg_file.userDir)) {
        try{
          //Real path: two routes to one folder (symlinked compatdata) must not announce every unlock twice
          const dir = await nodeFs.realpath(folder.dir).catch(() => null);
          if (!dir || self.watchedDirs.has(dir)) continue;
          self.watchedDirs.add(dir);
          self.watch(dir, folder.options);
          if (catchUp) await self.catchUp(dir, folder.options);
          self.warmFolder(dir, folder.options);
        }catch(err){
          debug.log(err);
        }
     }
  },
  //A folder found while running (first launch of a game): it may already hold an unlock from seconds ago
  catchUp: async function (dir, options) {
     for (const entry of await nodeFs.readdir(dir, { recursive: true }).catch(() => [])) {
        if (!options.file.includes(path.basename(entry))) continue;
        const file = path.join(dir, entry);
        const age = Date.now() - (await nodeFs.stat(file)).mtimeMs;
        if (age < CATCH_UP * 1000) this.enqueue(file, options, CATCH_UP);
     }
  },
  //Load the games found in a folder before they unlock anything, so the popup doesn't wait on the network
  warmFolder: async function (dir, options) {
     const ids = options.appid ? [`${options.appid}`]
       : (await nodeFs.readdir(dir).catch(() => [])).filter((name) => /^[0-9]+$/.test(name));
     for (const appid of ids) this.warm(appid);
  },
  warm: function (appid) {
     const self = this;
     if (+appid > 0x7FFFFFFF) return; //non-Steam shortcut id, there is no game to look up
     self.warming = self.warming.then(async () => {
        const game = await self.load(appid);
        if (self.options.notification_advanced?.iconPrefetch === false) return;
        const icons = game.achievement.list.map((ach) => ach.icon).filter((icon) => /^https?:/.test(icon || ""));
        for (let i = 0; i < icons.length; i += 6) {
           await Promise.all(icons.slice(i, i + 6).map((icon) => steam.fetchIcon(icon, game.appid)));
        }
     }).catch((err) => debug.warn(`Preload ${appid}: ${err}`));
  },
  isRunning: async function (game, options) {
    const self = this;
    if (options.disableCheckIfProcessIsRunning === true || !self.options.notification_advanced.checkIfProcessIsRunning) return true;
    const running = await processes.isGameRunning(game).catch((err) => {
      debug.error(err);
      return null;
    });
    if (running !== null) return running;
    if (!self.unknownRunning.has(game.appid)) {
      self.unknownRunning.add(game.appid);
      debug.warn(`"${game.name}" (${game.appid}) is not a Steam install and its binary name is unknown > can't check if it is running, assuming it is`);
    }
    return true;
  },
  watch: function (dir, options) {
    let self = this;
    debug.log(`Monitoring ach change in "${dir}" ...`);

    const watcher = watch(dir, {recursive: options.recursive, filter: options.filter}, function(evt, name) {
      if (evt !== "update" || !options.file.includes(path.basename(name))) return;
      clearTimeout(self.timers.get(name));
      self.timers.set(name, setTimeout(() => self.enqueue(name, options), DEBOUNCE));
    });
    watcher.on("error", (err) => {
      debug.warn(`Watch "${dir}": ${err}`);
      self.watchedDirs.delete(dir); //picked up again by the next rescan
    });
    self.watcher.push(watcher);
  },
  enqueue: function (name, options, maxAge) {
    const chain = (this.queues.get(name) || Promise.resolve())
      .then(() => this.process(name, options, maxAge))
      .catch((err) => debug.warn(err));
    this.queues.set(name, chain);
  },
  //maxAge (s) is set when catching up on a folder we weren't watching yet
  process: async function (name, options, maxAge) {
        let self = this;
        const filePath = path.parse(name);
        debug.log("achievement file change detected");

        let appID;
        try{
          appID = (options.appid) ? options.appid : filePath.dir.replace(/([\\/]stats$)|([\\/]SteamEmu$)|([\\/]SteamEmu[\\/]UserStats$)/g,"").match(/([0-9]+$)/g)[0];
        }catch(err){
          throw "Unable to find game's appID";
        }

        let game = await self.load(appID);

        if (!await self.isRunning(game, options)) {
          debug.warn(`"${game.name}" (${game.appid}) is not running > SKIPPING`);
          return;
        }

        let achievements = await monitor.parse(name);
        if (achievements.length === 0) return;

        let cache = await track.load(appID);

        let j = 0;
        for (let i in achievements) {
          if(Object.prototype.hasOwnProperty.call(achievements,i)){
            try{

                let ach = game.achievement.list.find( (achievement ) => {
                      if (achievements[i].crc) {
                        return achievements[i].crc.includes(crc32(achievement.name).toString(16)); //(SSE) crc module removes leading 0 when dealing with anything below 0x1000 -.-'
                      } else {
                        return achievement.name == achievements[i].name || achievement.name.toUpperCase() == achievements[i].name.toUpperCase() //uppercase == uppercase : cdx xcom chimera (apiname doesn't match case with steam schema)
                      }
                });
                if (!ach) throw "ACH_NOT_FOUND_IN_SCHEMA";

                if(achievements[i].crc) {
                  achievements[i].name = ach.name;
                  delete achievements[i].crc;
                }

                let previous = cache.find(achievement => achievement.name === ach.name) || {
                     Achieved : false,
                     CurProgress : 0,
                     MaxProgress : 0,
                     UnlockTime : 0
                };

                if (!previous.Achieved && achievements[i].Achieved) {

                  if (maxAge && !+achievements[i].UnlockTime) continue; //no time in the file: can't tell it's new

                  if (!achievements[i].UnlockTime || achievements[i].UnlockTime == 0) achievements[i].UnlockTime = now();
                  let elapsedTime = now() - achievements[i].UnlockTime;
                  if (options.disableCheckTimestamp || (elapsedTime >= 0 && elapsedTime <= (maxAge || self.options.notification_advanced.timeTreshold))) {

                    debug.log("Unlocked:"+ ach.displayName);
                    self.runAction(appID, game, ach, achievements[i].UnlockTime);

                    await notify({
                      appid: game.appid,
                      gameDisplayName: game.name,
                      achievementName: ach.name,
                      achievementDisplayName: ach.displayName,
                      achievementDescription: ach.description,
                      icon: ach.icon,
                      time: achievements[i].UnlockTime,
                      delay: j
                    }, self.notifyOptions("unlock"));

                    j+=1;
                  } else {
                    debug.warn("Outatime:"+ ach.displayName)
                  }
                } else if (previous.Achieved && achievements[i].Achieved){

                  debug.log("Already unlocked:"+ ach.displayName);
                  if (previous.UnlockTime > 0 && previous.UnlockTime != achievements[i].UnlockTime) achievements[i].UnlockTime = previous.UnlockTime;

                } else if (!achievements[i].Achieved && achievements[i].MaxProgress > 0 && +previous.CurProgress < +achievements[i].CurProgress ) {

                  debug.log("Progress update:"+ ach.displayName);

                  await notify({
                    appid: game.appid,
                    gameDisplayName: game.name,
                    achievementName: ach.name,
                    achievementDisplayName: ach.displayName,
                    achievementDescription: ach.description,
                    icon: ach.icongray,
                    progress: {
                      current: achievements[i].CurProgress,
                      max: achievements[i].MaxProgress
                    }
                  }, self.notifyOptions("progress"));
                }

            }catch(err){
               if(err === "ACH_NOT_FOUND_IN_SCHEMA") {
                 debug.warn(`${(achievements[i].crc) ? `${achievements[i].crc} (CRC32)` : `${achievements[i].name}`} not found in game schema data ?! ... Achievement was probably deleted or renamed over time > SKIPPING`);
               }else {
                 debug.error(`Unexpected Error for achievement "${achievements[i].name}": ${err}`);
               }
            }
          }
        }
        await track.save(appID,achievements);
  },
  //User's "run on unlock" program (Settings > Advanced), with the achievement in its environment
  runAction: async function(appID, game, ach, time){
    const self = this;
    try{
      if (!self.options.action.target) return debug.log("No action set");
      debug.log(`Action: ${self.options.action.target}`);
      if (!await fs.exists(self.options.action.target)) return debug.warn("Action target missing");
      const exec = spawn(self.options.action.target, { cwd: self.options.action.cwd || path.parse(self.options.action.target).dir, stdio: "ignore", detached: true,
        env : { ...process.env,
          AW_APPID: appID.toString(),
          AW_GAME: game.name.toString(),
          AW_ACHIEVEMENT: ach.name.toString(),
          AW_DISPLAYNAME: ach.displayName.toString(),
          AW_DESCRIPTION: ach.description?.toString() || "",
          AW_ICON: ach.icon?.toString() || "",
          AW_TIME: time.toString()
        }
      });
      exec.on("error", (err) => debug.error(`Action failed: ${err}`));
      exec.unref();
    }catch(err){
      debug.error(`Action failed: ${err}`);
    }
  },
  //kind: "unlock" | "progress" | "session"
  notifyOptions: function(kind = "unlock"){
    const self = this;
    return {
      notify: self.options.notification.notify,
      transport: {
        toast: self.options.notification_transport.toast,
        gntp: self.options.notification_transport.gntp,
        websocket: (kind === "session") ? false : self.options.notification_transport.websocket
      },
      toast: {
        customAudio: (kind === "unlock") ? self.options.notification_toast.customToastAudio : 0,
        audioFile: self.options.notification_toast.audioFile,
        inGamePopup: self.options.notification.inGamePopup,
        inGameDuration: self.options.notification.inGameDuration,
        inGamePosition: self.options.notification.inGamePosition
      },
      gntpLabel: (kind === "session") ? "Playtime" : undefined,
      prefetch: self.options.notification_advanced.iconPrefetch
    };
  },
  onSession: async function(event, appid, session){
    const self = this;
    debug.log(`[Steam] session ${event}: ${appid}`);
    if (event === "start") self.warm(appid);
    if (!self.options.notification?.playtime || event !== "stop" || session.duration < 60) return;
    try {
      const game = await self.load(appid);
      const played = humanizeDuration(session.duration * 1000, { units: ["h", "m"], round: true });
      const parts = [`Played ${played}`];
      if (session.unlockedThisSession > 0) parts.push(`${session.unlockedThisSession} new achievement${session.unlockedThisSession > 1 ? "s" : ""}`);
      await notify({
        appid,
        gameDisplayName: game.name,
        achievementDisplayName: game.name,
        achievementDescription: parts.join(" · "),
        icon: game.img?.icon || null
      }, self.notifyOptions("session"));
    } catch(err) {
      debug.error(err);
    }
  },
  load : async function(appID){
    let self = this;

    debug.log(`loading steam schema for ${appID}`);

    let game = self.cache.find(game => game.appid == appID);
    if (game) {
      debug.log("from memory cache");
    } else {
      game = await steam.loadSteamData(appID,self.options.achievement.lang,self.options.steam.apiKey);
      self.cache.push(game);
      debug.log("from file cache or remote");
    }
    return game;
  }
}

instance.lock().then(() => {
  app.start().catch(()=>{});
  websocket();
})
.catch((err) => {
  debug.error(err);
  process.exit();
});

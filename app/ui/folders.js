"use strict";

//Settings > Folders > Game folders outside Steam (lib/steam-local/prefixes.js). Saved at once, the watchdog rescans by itself
(function($) {
  $(function() {

    const prefixes = require(path.join(appPath,"lib/steam-local/prefixes.js"));

    async function render() {
      const folders = await prefixes.getFolders();
      $("#prefixdirs").empty().append(folders.map((dir) => {
        const row = $('<li><div class="path"></div><button title="Remove folder" aria-label="Remove folder"><i class="fas fa-times"></i></button></li>');
        row.find(".path").text(dir).attr("title", dir);
        row.find("button").click(() => prefixes.setFolders(folders.filter((other) => other !== dir)).then(render));
        return row;
      }));
    }

    $("title-bar").on("open-settings", () => render().catch((err) => debug.log(err)));

    $("#addPrefixDir").click(async function() {
      const dialog = await remote.dialog.showOpenDialog(remote.getCurrentWindow(), { properties: ["openDirectory", "showHiddenFiles"] });
      if (dialog.filePaths.length === 0) return;
      await prefixes.setFolders([...await prefixes.getFolders(), dialog.filePaths[0]]);
      await render();
    });

  });
}(window.jQuery));

"use strict";
const fs = require("fs");
const path = require("path");

// The setup page is only for a fresh install. A machine that already has its own tunnel
// (cloudflare/config.yml) is connected, even if nobody pressed "finish" on that page.
function needsFirstRunSetup({ packaged, dataDir, exists = fs.existsSync }) {
  if (!packaged || !dataDir) return false;
  return !exists(path.join(dataDir, "setup-complete.json")) && !exists(path.join(dataDir, "cloudflare", "config.yml"));
}

module.exports = { needsFirstRunSetup };

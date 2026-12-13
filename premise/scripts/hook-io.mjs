/**
 * What every premise hook script needs from its host: where this plugin's
 * directory is, the payload on stdin, and whether the module is the script
 * node was asked to run. The plugin carries these itself because a host can
 * place its directory with no other plugin's files beside it.
 *
 * Zero external dependencies: Node.js standard library only.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The plugin root: the host's CLAUDE_PLUGIN_ROOT, else two levels above this file. */
function pluginRoot() {
  if (process.env.CLAUDE_PLUGIN_ROOT) return process.env.CLAUDE_PLUGIN_ROOT;
  return path.dirname(path.dirname(fileURLToPath(import.meta.url)));
}

/** The hook payload as an object, or {} where it is missing or unreadable. */
function parsePayload(raw) {
  try {
    const parsed = JSON.parse(String(raw ?? "").trim());
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** True when `moduleUrl` is the script node was asked to run. */
function isMain(moduleUrl) {
  try {
    return !!process.argv[1]
      && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return true;
  }
}

export { isMain, parsePayload, pluginRoot };

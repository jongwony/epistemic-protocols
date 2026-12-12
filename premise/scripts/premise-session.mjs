#!/usr/bin/env node
/**
 * SessionStart hook — inject the premise index once per context epoch.
 *
 * The host fires this hook at every context epoch — startup, resume, clear,
 * compact — so the index re-enters context exactly when compaction dropped
 * it, with no transcript read and no marker kept. It goes out on every
 * source alike: on resume, whether the earlier injection survived cannot be
 * read off the payload, so re-emitting is the fail-safe choice. Injected
 * here, it sits at the head of context, inside the cached prefix, with every
 * path absolute (premise-index.mjs), so installing this plugin is the whole
 * setup.
 *
 * The index is its own SessionStart entry: the host caps each
 * additionalContext string at 10,000 characters and substitutes a file path
 * and a preview past it, and the test beside the index keeps it under that
 * cap.
 *
 * Every failure path is open: an index that cannot be resolved leaves the
 * context empty and the session starts. A hook that blocks a session is
 * worse than one that delivers less. Zero external dependencies: Node.js
 * standard library only.
 */

import fs from "node:fs";
import { isMain, parsePayload } from "./hook-io.mjs";
import { premiseRoot, renderPremise } from "./premise-index.mjs";

function buildContext(env) {
  try {
    return renderPremise(premiseRoot(env));
  } catch {
    // Fail open: an unresolved index costs the session a companion, never its start.
    return "";
  }
}

function render(raw, env) {
  const payload = parsePayload(raw);
  const eventName = typeof payload.hook_event_name === "string"
    ? payload.hook_event_name
    : "SessionStart";
  return JSON.stringify({
    suppressOutput: true,
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: buildContext(env),
    },
  });
}

export { buildContext, render };

if (isMain(import.meta.url)) {
  let raw = "";
  try { raw = fs.readFileSync(0, "utf8"); } catch {}
  process.stdout.write(render(raw) + "\n");
  process.exit(0);
}

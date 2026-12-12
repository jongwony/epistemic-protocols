#!/usr/bin/env node
/**
 * SessionStart hook — inject the purpose paragraph and the installed-protocol
 * table once per context epoch.
 *
 * Whether a protocol comes in is judged in the turn itself. What the session
 * start gives that judgment is the plugin's `purpose.md`, carried as
 * written — the two protocols to reach for first — and one row per
 * installed core protocol with the description it declares. A host's
 * loaded-skills listing may drop those descriptions under a size budget,
 * so the table is supplied here rather than assumed, and it is derived,
 * never maintained (see route-protocols.mjs).
 *
 * SessionStart is the right place for it because the host fires this hook
 * at every context epoch — startup, resume, clear, compact — and so again
 * after compaction. The routing part re-enters context exactly when compaction
 * dropped it, without this hook reading the transcript or keeping a marker.
 * Injected here, it sits at the head of context, inside the cached prefix.
 * It goes out on every source alike: on resume, whether the earlier
 * injection survived cannot be read off the payload, so re-emitting is the
 * fail-safe choice.
 *
 * Every failure path is open: an unreadable payload still yields whatever
 * can be derived; a purpose that cannot be read leaves the table alone; and
 * a derivation shortfall sends the purpose alone. A hook that blocks a
 * session is worse than one that routes less.
 * Zero external dependencies: Node.js standard library only.
 */

import fs from "node:fs";
import { deriveProtocols, isMain, parsePayload, readPurpose, renderRouting } from "./route-protocols.mjs";

function buildContext(env) {
  try {
    return renderRouting(deriveProtocols(env), readPurpose(env && env.pluginRoot));
  } catch {
    // Fail open: a derivation fault leaves the context empty, and the session starts.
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

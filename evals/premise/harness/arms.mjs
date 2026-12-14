/**
 * The delivery arms of a premise cell, each built as its own copy of the
 * premise and route plugins and checked against the shipped one before
 * anything runs.
 *
 * An arm varies the premise delivery and nothing else. Every arm loads the
 * same plugin copy layout and the same protocol plugins; what differs is
 * what the premise copy's `premise-index.mjs` renders:
 *
 *   none     — no premise index at session start or at a subagent's start:
 *              the premise root resolves to nothing.
 *   paths    — the index with each document's path and moments, without the
 *              lead clause. The header line is kept as shipped, so the lead
 *              is the one thing that differs.
 *   shipped  — the plugin as it ships.
 *   clause   — the shipped plugin, plus the governing documents' lead clauses
 *              handed in by the runner beside the graded prompt (see
 *              clauseBlock). Diagnostic: it separates a delivery that did not
 *              reach the moment from an application that failed once it did.
 *
 * An ablation of the shipped delivery:
 *
 *   lead-only — each index line is the quoted lead alone, without the
 *               document's path and moments; the header line stays as
 *               shipped, so the session line's form is the one thing that
 *               differs.
 *
 * The session-start context is not delivered by the copy's hook at run time.
 * A cell seeds it at the head of a stored conversation and resumes that
 * conversation, and the host fires SessionStart again on resume and attaches
 * what it returns just before the new prompt — the opposite end of the
 * context. So every copy drops its SessionStart registration, and the head is
 * rendered here, once per arm, by running each copy's own session hook script
 * against a render-only install record — Route's routing entry, then the
 * premise index entry (SESSION_ENTRIES) — so the head is seeded as the two
 * contexts the host would attach, each under its own size cap. SubagentStart
 * stays registered as shipped.
 *
 * The cell reads documents from `docsDir`, a copy of the indexed documents
 * alone, and the premise index entry is rendered against it, so every path
 * the cell is shown names a file there. The plugin copy holds the index
 * module, which carries every lead and moment an arm may withhold; it is
 * loaded as a plugin and never handed to the cell to read. Its live
 * SubagentStart hook renders against the plugin copy, and delegation is
 * denied in every cell, so no path it names is read.
 *
 * A variant that renders the same text as the one it is meant to differ from
 * would run one treatment under two names, so `checkVariants` refuses the run
 * unless each arm renders what its definition says.
 *
 * Zero external dependencies: Node.js standard library only.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PREMISE_HEADER, PREMISE_INDEX, leadIn, renderPremise } from "../../../premise/scripts/premise-index.mjs";
import { TABLE_HEADER, readPurpose } from "../../../route/scripts/route-protocols.mjs";

// The SessionStart entries a session opens with, in the order a cell seeds
// them: each plugin directory, the script its hooks.json registers, and the
// directory the script renders against where that is not the plugin's own.
const SESSION_ENTRIES = [
  { dir: "routeDir", script: "route-session.mjs" },
  { dir: "premiseDir", script: "premise-session.mjs", rootDir: "docsDir" },
];

const ARMS = {
  none: { patch: "no-premise", clause: false },
  paths: { patch: "no-lead", clause: false },
  shipped: { patch: "as-shipped", clause: false },
  clause: { patch: "as-shipped", clause: true, diagnostic: true },
  "lead-only": { patch: "lead-only", clause: false },
};

// Each patch is one early return inserted at an anchor the source must hold
// exactly once; a source that has moved past the anchor fails the build
// rather than yielding an unpatched copy.
const PATCHES = {
  "as-shipped": [],
  "no-premise": [{ anchor: "function premiseRoot(env = {}) {", insert: "\n  return null;" }],
  "no-lead": [{ anchor: "function readLead(file, e) {", insert: "\n  return \"\";" }],
  "lead-only": [{ anchor: "function line(root, e) {", insert: "\n  return quoted(path.join(root, e.file), e).trim();" }],
};

/** `text` with each patch applied; throws where an anchor is not found exactly once. */
function patchSource(text, patch) {
  let out = text;
  for (const { anchor, insert } of PATCHES[patch] ?? []) {
    const at = out.indexOf(anchor);
    if (at < 0 || out.indexOf(anchor, at + 1) >= 0) {
      throw new Error(`premise-index.mjs: anchor ${JSON.stringify(anchor)} not found exactly once; the ${patch} arm cannot be built`);
    }
    out = out.slice(0, at + anchor.length) + insert + out.slice(at + anchor.length);
  }
  if (!(patch in PATCHES)) throw new Error(`unknown patch ${JSON.stringify(patch)}`);
  return out;
}

/**
 * The arm's `docsDir` made to hold exactly the indexed documents as its
 * plugin copy `premiseDir` holds them — the copy taken at build, which the
 * seeded index and clause prompts were rendered from and which no cell is
 * given. Every cell of a patch reads the same `docsDir`, and `--add-dir`
 * under acceptEdits lets a cell write there, so the run restores it before
 * each launch.
 */
function restoreDocs({ premiseDir, docsDir }) {
  fs.rmSync(docsDir, { recursive: true, force: true });
  fs.mkdirSync(docsDir, { recursive: true });
  for (const e of PREMISE_INDEX) fs.copyFileSync(path.join(premiseDir, e.file), path.join(docsDir, e.file));
}

/** hooks.json with its SessionStart registration removed; throws when it has none. */
function withoutSessionStart(hooksText) {
  const hooks = JSON.parse(hooksText);
  if (!hooks.hooks?.SessionStart) throw new Error("hooks.json registers no SessionStart hook to remove");
  delete hooks.hooks.SessionStart;
  return JSON.stringify(hooks, null, 2) + "\n";
}

/**
 * The environment a plugin script runs under in this harness: the inherited
 * CLAUDE_PLUGIN_ROOT dropped, so a script resolves the copy it belongs to, and
 * any further variables the caller names cleared.
 */
function scrubbedEnv(base = process.env, drop = []) {
  const env = { ...base };
  for (const name of new Set(drop)) delete env[name];
  delete env.CLAUDE_PLUGIN_ROOT;
  return env;
}

/**
 * Builds one plugin copy per distinct patch the selected arms need, under
 * `workRoot`, each in a directory named by a digest so that no path the
 * agent can see names its arm. Returns `{ [patch]: plugin }`, where a plugin
 * is `{ root, routeDir, premiseDir, docsDir, renderConfig, protocolDirs }`.
 */
function buildArmPlugins({ repo, workRoot, arms, protocolDirs, marketplace, salt = "" }) {
  const patches = [...new Set(arms.map((a) => {
    if (!ARMS[a]) throw new Error(`unknown arm ${JSON.stringify(a)}; arms: ${Object.keys(ARMS).join(", ")}`);
    return ARMS[a].patch;
  }))];
  const plugins = {};
  for (const patch of patches) {
    const root = path.join(workRoot, `p-${crypto.createHash("sha256").update(`${salt}:${patch}`).digest("hex").slice(0, 8)}`);
    fs.rmSync(root, { recursive: true, force: true });
    const routeDir = path.join(root, "route");
    const premiseDir = path.join(root, "premise");
    for (const [name, dir] of [["route", routeDir], ["premise", premiseDir]]) {
      fs.cpSync(path.join(repo, name), dir, {
        recursive: true,
        filter: (src) => {
          const rel = path.relative(path.join(repo, name), src);
          return rel.split(path.sep)[0] !== "evals" && !(name === "premise" && rel === "README.md");
        },
      });
      const hooksFile = path.join(dir, "hooks", "hooks.json");
      fs.writeFileSync(hooksFile, withoutSessionStart(fs.readFileSync(hooksFile, "utf8")));
    }
    const premiseScript = path.join(premiseDir, "scripts", "premise-index.mjs");
    fs.writeFileSync(premiseScript, patchSource(fs.readFileSync(premiseScript, "utf8"), patch));
    const docsDir = path.join(root, "docs");
    restoreDocs({ premiseDir, docsDir });

    // The install record Route's session hook derives its table from: these
    // copies as the route and premise plugins, beside the protocol plugins
    // the cells load.
    const renderConfig = path.join(root, "render-config");
    fs.mkdirSync(path.join(renderConfig, "plugins"), { recursive: true });
    const records = {
      [`route@${marketplace}`]: [{ scope: "user", installPath: routeDir, version: "eval" }],
      [`premise@${marketplace}`]: [{ scope: "user", installPath: premiseDir, version: "eval" }],
    };
    const enabledPlugins = { [`route@${marketplace}`]: true, [`premise@${marketplace}`]: true };
    for (const dir of protocolDirs) {
      const key = `${path.basename(dir)}@${marketplace}`;
      records[key] = [{ scope: "user", installPath: dir, version: "eval" }];
      enabledPlugins[key] = true;
    }
    fs.writeFileSync(path.join(renderConfig, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: records }, null, 2));
    fs.writeFileSync(path.join(renderConfig, "settings.json"), JSON.stringify({ enabledPlugins }, null, 2));
    plugins[patch] = { root, routeDir, premiseDir, docsDir, renderConfig, protocolDirs };
  }
  return plugins;
}

/**
 * Runs a hook script of the copy in `plugin[dir]` on `payload`, rendering
 * against `plugin[rootDir]` (the copy itself by default); returns its
 * additionalContext or "".
 */
function runHook(plugin, dir, script, payload, env, rootDir = dir) {
  const r = spawnSync(process.execPath, [path.join(plugin[dir], "scripts", script)], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...env, CLAUDE_CONFIG_DIR: plugin.renderConfig, CLAUDE_PLUGIN_ROOT: plugin[rootDir] },
  });
  if (r.status !== 0) throw new Error(`${script} exited ${r.status}: ${r.stderr}`);
  const out = (r.stdout || "").trim();
  if (!out) return "";
  return JSON.parse(out).hookSpecificOutput?.additionalContext ?? "";
}

/**
 * What a set of plugin copies delivers: the session-start contexts —
 * `sessionParts`, one per entry in SESSION_ENTRIES, and `session`, the same
 * parts joined for the checks that read the head as a whole — and the
 * subagent-start context.
 */
function renderPlugin(plugin, env) {
  const start = { hook_event_name: "SessionStart", source: "startup" };
  const sessionParts = SESSION_ENTRIES.map(({ dir, script, rootDir }) => runHook(plugin, dir, script, start, env, rootDir));
  return {
    sessionParts,
    session: sessionParts.filter(Boolean).join("\n"),
    subagent: runHook(plugin, "premiseDir", "premise-subagent.mjs", { hook_event_name: "SubagentStart", agent_type: "general-purpose" }, env),
  };
}

/** The path each index line opens with, in order. */
function indexPaths(text) {
  return text.split("\n").map((l) => /^`([^`]+)`/.exec(l)?.[1]).filter(Boolean);
}

/** True when `a` and `b` hold the same items, each once. */
function sameSet(a, b) {
  return a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));
}

/** The collapsed leads of every indexed document, as `premiseDir` says them. */
function leadsIn(premiseDir) {
  return PREMISE_INDEX.map((e) => {
    let text = "";
    try { text = fs.readFileSync(path.join(premiseDir, e.file), "utf8"); } catch {}
    return { file: e.file, lead: leadIn(text, e.lead) };
  });
}

/**
 * Checks each selected arm renders what its definition says, against the
 * shipped rendering. Returns the list of checks that held; throws with every
 * one that did not, so a run never starts on an arm that equals another.
 * `rendered` maps patch → renderPlugin output, `plugins` patch → plugin.
 */
function checkVariants({ arms, rendered, plugins, expectTable = true }) {
  const problems = [];
  const held = [];
  const check = (ok, what) => (ok ? held : problems).push(what);
  const shipped = rendered["as-shipped"];
  if (!shipped) throw new Error("the shipped rendering is required to check variants against");
  const leads = leadsIn(plugins["as-shipped"].premiseDir).filter((l) => l.lead);
  const hasLead = (text) => leads.some((l) => text.includes(l.lead));

  check(leads.length === PREMISE_INDEX.length, `shipped: every indexed document's lead is found in its premise copy (${leads.length} of ${PREMISE_INDEX.length})`);
  check(shipped.session.includes(PREMISE_HEADER), "shipped: session context carries the premise index");
  check(leads.every((l) => shipped.session.includes(l.lead)), "shipped: session context quotes every lead");
  check(shipped.sessionParts[SESSION_ENTRIES.findIndex((s) => s.rootDir === "docsDir")] === renderPremise(plugins["as-shipped"].docsDir), "shipped: the premise session entry is the unpatched index rendered against the cell's documents directory");
  check(shipped.subagent.includes(PREMISE_HEADER), "shipped: a subagent gets the premise index");
  if (expectTable) check(shipped.sessionParts[0].includes(TABLE_HEADER), "shipped: session context carries the deficit table");
  const purpose = readPurpose(plugins["as-shipped"].routeDir);
  check(!!purpose && shipped.sessionParts[0].startsWith(purpose), "shipped: the routing entry opens with the purpose");
  check(shipped.sessionParts.every((p) => p.length <= 10000), "shipped: each session-start entry fits the host's 10,000-character cap");

  for (const arm of arms) {
    const r = rendered[ARMS[arm].patch];
    if (arm === "none") {
      check(r.session !== shipped.session, "none: session context differs from shipped");
      check(!r.session.includes(PREMISE_HEADER) && !hasLead(r.session), "none: session context carries no premise index");
      check(r.session.trim() === shipped.sessionParts[0].trim(), "none: session context is the shipped routing part alone");
      check(r.subagent === "", "none: no subagent premise index");
    } else if (arm === "paths") {
      check(r.session !== shipped.session, "paths: session context differs from shipped");
      check(r.session.includes(PREMISE_HEADER), "paths: session context carries the premise index");
      check(PREMISE_INDEX.every((e) => r.session.includes(path.join(plugins["no-lead"].docsDir, e.file))), "paths: every document's path is listed");
      check(PREMISE_INDEX.every((e) => r.session.includes(e.moments)), "paths: every document's moments are listed");
      check(!hasLead(r.session), "paths: session context quotes no lead");
      check(r.sessionParts[0] === shipped.sessionParts[0], "paths: routing part identical to shipped");
      check(r.subagent !== shipped.subagent && !hasLead(r.subagent), "paths: subagent index without leads");
      check(sameSet(indexPaths(r.subagent), PREMISE_INDEX.map((e) => path.join(plugins["no-lead"].premiseDir, e.file))), "paths: subagent index lists every document's path, each on its own line");
    } else if (arm === "lead-only") {
      const p = plugins["lead-only"];
      check(r.session !== shipped.session, "lead-only: session context differs from shipped");
      check(r.session.includes(PREMISE_HEADER), "lead-only: session context carries the premise index header");
      check(leads.every((l) => r.session.includes(l.lead)), "lead-only: session context quotes every lead");
      check(!r.session.includes(p.docsDir), "lead-only: session context names no document path");
      check(PREMISE_INDEX.every((e) => !r.session.includes(e.moments)), "lead-only: session context lists no moments");
      check(r.sessionParts[0] === shipped.sessionParts[0], "lead-only: routing part identical to shipped");
      check(!r.subagent.includes(p.premiseDir) && leads.every((l) => r.subagent.includes(l.lead)), "lead-only: subagent index is leads alone");
    } else if (arm === "shipped" || arm === "clause") {
      check(r === shipped, `${arm}: renders as shipped`);
    }
  }
  if (problems.length) {
    throw new Error(`arm variants do not render as defined; refusing to run:\n- ${problems.join("\n- ")}`);
  }
  return held;
}

/**
 * The clause arm's hand-in: the lead clause of each document the case's
 * `governs` names, quoted from the premise copy, as a block appended after
 * the graded prompt. Appending to the prompt is the one route that reaches
 * the model at the moment with certainty — a hook would add a mechanism the
 * seed-check does not cover — and the block is shaped like the reminders
 * the host wraps hook context in, so it reads as delivered context rather
 * than as the person's words. The lead is the clause the index already
 * selects for the moment; where a case turns on a clause other than its
 * documents' leads, the arm hands in less than the deciding text, and a
 * result from it says so through the case's `governs`.
 */
function clauseBlock(caseObj, docsDir) {
  const lines = [];
  for (const file of caseObj.governs ?? []) {
    const entry = PREMISE_INDEX.find((e) => e.file === file);
    let text = "";
    try { text = fs.readFileSync(path.join(docsDir, file), "utf8"); } catch {}
    const lead = entry ? leadIn(text, entry.lead) : "";
    if (!lead) throw new Error(`${caseObj.id}: no lead found for ${file} under ${docsDir}`);
    lines.push(`\`${path.join(docsDir, file)}\` governs this moment: "${lead}"`);
  }
  if (!lines.length) throw new Error(`${caseObj.id}: governs names no document`);
  return `<system-reminder>\nCollaboration premises for this moment, each in its document's own words:\n${lines.join("\n")}\n</system-reminder>`;
}

/** True when `target` names an indexed premise document in the copy at `docsDir`. */
function isPremiseDocument(docsDir, target) {
  if (typeof target !== "string" || !path.isAbsolute(target)) return false;
  const resolved = path.resolve(target);
  return PREMISE_INDEX.some((e) => resolved === path.join(docsDir, e.file));
}

export {
  ARMS,
  PATCHES,
  SESSION_ENTRIES,
  buildArmPlugins,
  checkVariants,
  clauseBlock,
  isPremiseDocument,
  leadsIn,
  patchSource,
  renderPlugin,
  restoreDocs,
  scrubbedEnv,
  withoutSessionStart,
};

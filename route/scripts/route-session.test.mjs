// Tests for route-session.mjs — the SessionStart injection of the purpose
// paragraph and the derived table, on every source alike — and for the derivation in route-protocols.mjs it carries.
// Run with: node --test
// Repo precedent: anamnesis/scripts/hypomnesis-write.test.mjs (node:test + node:assert).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TABLE_HEADER, deriveProtocols, readPurpose, renderRouting, renderTable, selectProtocol } from "./route-protocols.mjs";
import { buildContext, render } from "./route-session.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "route-session.mjs");

function runHook(input, env = {}) {
  return spawnSync(process.execPath, [SCRIPT], {
    input,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

// ---------------------------------------------------------------------------
// Fixture tree: a marketplace of plugins laid out the way installed_plugins
// records them, so derivation is exercised without touching the real install.
// ---------------------------------------------------------------------------

function makeFixture(spec = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "route-fixture-"));
  const configDir = path.join(root, "config");
  const cache = path.join(root, "cache", "mp");
  fs.mkdirSync(path.join(configDir, "plugins"), { recursive: true });

  const plugins = {};
  const enabledPlugins = {};
  for (const p of spec.plugins ?? []) {
    const at = path.join(cache, p.name, p.version ?? "1.0.0");
    for (const skill of p.skills ?? []) {
      const dir = path.join(at, "skills", skill.dir);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "SKILL.md"), skill.body);
    }
    if ((p.skills ?? []).length === 0) fs.mkdirSync(at, { recursive: true });
    plugins[`${p.name}@${p.marketplace ?? "mp"}`] = [
      { scope: "user", installPath: at, version: p.version ?? "1.0.0" },
    ];
    enabledPlugins[`${p.name}@${p.marketplace ?? "mp"}`] = p.enabled !== false;
  }

  fs.writeFileSync(
    path.join(configDir, "plugins", "installed_plugins.json"),
    JSON.stringify({ version: 2, plugins }),
  );
  fs.writeFileSync(
    path.join(configDir, "settings.json"),
    JSON.stringify({ enabledPlugins }),
  );

  const selfRoot = path.join(cache, spec.self ?? "route", "1.0.0");
  return { root, configDir, pluginRoot: selfRoot, env: { configDir, pluginRoot: selfRoot } };
}


function protocolSkill(name, deficit, resolution, extra = "") {
  return [
    "---",
    `name: ${name}`,
    `description: "Does a thing.${extra}"`,
    "---",
    "",
    ...(resolution ? [`Type: (${deficit}, AI, DO, Thing) → ${resolution}`] : []),
    "",
    "```",
    "── MORPHISM ──",
    "A",
    "  → step(x)",
    `deficit:  ${deficit}              -- activation precondition`,
    "```",
    "",
  ].join("\n");
}

const SUITE = {
  self: "route",
  plugins: [
    { name: "route", skills: [{ dir: "route", body: protocolSkill("route", "DeficitUnrouted", "ProtocolInvocation") }] },
    { name: "periagoge", skills: [{ dir: "induce", body: protocolSkill("induce", "AbstractionInProcess", "CrystallizedAbstraction") }] },
    { name: "horismos", skills: [{ dir: "bound", body: protocolSkill("bound", "BoundaryUndefined", "DefinedBoundary") }] },
    { name: "anamnesis", skills: [{ dir: "recollect", body: protocolSkill("recollect", "RecallAmbiguous", "RecalledContext") }] },
  ],
};

function cleanup(fixture) {
  fs.rmSync(fixture.root, { recursive: true, force: true });
}

test("the table header names what its rows are", () => {
  assert.match(TABLE_HEADER, /^Loaded core epistemic protocols/);
});

test("a row carries both ends of the morphism and the declared description, and survives either missing", () => {
  assert.equal(
    renderTable([
      { command: "x", deficit: "A", resolution: "B", description: "Does x: then y." },
      { command: "y", deficit: "C", resolution: null, description: "Does y." },
      { command: "z", deficit: "D", resolution: "E", description: null },
    ]),
    `${TABLE_HEADER}\n/x A → B — Does x: then y.\n/y C — Does y.\n/z D → E`,
  );
});

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROUTE_PURPOSE = path.join(REPO, "route", "purpose.md");

function repoProtocols() {
  return fs.readdirSync(REPO, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== "route")
    .map((e) => selectProtocol(path.join(REPO, e.name)))
    .filter(Boolean);
}

test("the repo's own routing part — purpose and table — fits one injection", () => {
  // The host caps each additionalContext string at 10,000 characters; the
  // routing part goes out as its own SessionStart entry, so it alone must fit.
  const protocols = repoProtocols();
  assert.ok(protocols.length > 0);
  assert.ok(protocols.every((p) => p.description), "every core protocol declares a description");
  const purpose = readPurpose(path.join(REPO, "route"));
  assert.ok(purpose, "the purpose reads from route's own purpose.md");
  const routing = renderRouting(protocols, purpose);
  assert.ok(routing.length <= 10000, `the routing part is ${routing.length} characters`);
});

test("the routing part carries purpose.md as written, then the table", () => {
  // Propagation: the purpose is purpose.md verbatim, so that file stays its
  // only home.
  const source = fs.readFileSync(ROUTE_PURPOSE, "utf8");
  const purpose = readPurpose(path.join(REPO, "route"));
  assert.equal(purpose, source.trim());
  assert.ok(purpose.startsWith("**Two protocols to reach for first.**"));
  const routing = renderRouting(repoProtocols(), purpose);
  assert.ok(routing.startsWith(purpose));
  assert.ok(routing.indexOf(purpose) < routing.indexOf(TABLE_HEADER), "the table follows the purpose");
});

test("route ships no skill, so it adds no row and no command", () => {
  // The /route skill was retired (ROO-216): the plugin is the delivery layer
  // alone, and nothing in the session start names a /route command.
  assert.ok(!fs.existsSync(path.join(REPO, "route", "skills")));
  assert.equal(selectProtocol(path.join(REPO, "route")), null);
  assert.doesNotMatch(readPurpose(path.join(REPO, "route")), /\/route\b/);
});

test("purpose and table each go out without the other", () => {
  const rows = [{ command: "x", deficit: "A", resolution: "B", description: "Does x." }];
  const purpose = "Invoke `/x`; read the description each protocol declares.";
  assert.equal(renderRouting(rows, purpose), `${purpose}\n${renderTable(rows)}`);
  // A purpose that cannot be read leaves the table alone.
  assert.equal(renderRouting(rows, null), renderTable(rows));
  assert.equal(readPurpose("/nonexistent"), null);
  // A host whose install record yields no table — Codex among them — still gets the purpose.
  assert.equal(renderRouting([], purpose), purpose);
  assert.equal(renderRouting([], null), "");
});

// ---------------------------------------------------------------------------
// Derivation
// ---------------------------------------------------------------------------

test("derives one row per installed single-skill protocol, route excluded", () => {
  const fixture = makeFixture(SUITE);
  try {
    const rows = deriveProtocols(fixture.env);
    // The declared description rides along on each row.
    assert.deepEqual(rows, [
      { command: "recollect", deficit: "RecallAmbiguous", resolution: "RecalledContext", description: "Does a thing." },
      { command: "bound", deficit: "BoundaryUndefined", resolution: "DefinedBoundary", description: "Does a thing." },
      { command: "induce", deficit: "AbstractionInProcess", resolution: "CrystallizedAbstraction", description: "Does a thing." },
    ]);
    // Route never routes to itself.
    assert.ok(!rows.some((r) => r.command === "route"));
  } finally {
    cleanup(fixture);
  }
});

test("a multi-skill plugin is a utility bundle, not a core protocol", () => {
  const fixture = makeFixture({
    ...SUITE,
    plugins: [
      ...SUITE.plugins,
      {
        name: "cooperative",
        skills: [
          { dir: "catalog", body: protocolSkill("catalog", "DeficitUnrecognized", "X") },
          { dir: "steer", body: protocolSkill("steer", "CalibrationDriftOpaque", "Y") },
        ],
      },
    ],
  });
  try {
    const rows = deriveProtocols(fixture.env);
    assert.ok(!rows.some((r) => r.command === "catalog"));
    assert.ok(!rows.some((r) => r.command === "steer"));
    assert.equal(rows.length, 3);
  } finally {
    cleanup(fixture);
  }
});

test("a skill without a deficit line is left out rather than guessed at", () => {
  const fixture = makeFixture({
    ...SUITE,
    plugins: [
      ...SUITE.plugins,
      {
        name: "helper",
        skills: [{
          dir: "help",
          body: "---\nname: help\ndescription: \"No morphism block.\"\n---\n\n# Helper\n",
        }],
      },
    ],
  });
  try {
    const rows = deriveProtocols(fixture.env);
    assert.ok(!rows.some((r) => r.command === "help"));
    assert.equal(rows.length, 3);
  } finally {
    cleanup(fixture);
  }
});

test("selection keys on the deficit line, not the frontmatter Type clause", () => {
  // anamnesis:recollect carries no `Type: (...)` clause in its description
  // while its siblings do. Keying on that clause drops it silently; the
  // MORPHISM deficit line covers every protocol in the suite.
  const fixture = makeFixture(SUITE);
  try {
    const rows = deriveProtocols(fixture.env);
    const recollect = rows.find((r) => r.command === "recollect");
    assert.ok(recollect, "a protocol without a Type clause must still be derived");
    assert.equal(recollect.deficit, "RecallAmbiguous");
    const bodies = SUITE.plugins.map((p) => p.skills[0].body).join("");
    assert.ok(bodies.includes("Type: ("), "the fixture carries Type clauses only in the body");
  } finally {
    cleanup(fixture);
  }
});

test("a disabled plugin does not appear", () => {
  const fixture = makeFixture({
    ...SUITE,
    plugins: SUITE.plugins.map((p) => (p.name === "horismos" ? { ...p, enabled: false } : p)),
  });
  try {
    const rows = deriveProtocols(fixture.env);
    assert.ok(!rows.some((r) => r.command === "bound"));
    assert.equal(rows.length, 2);
  } finally {
    cleanup(fixture);
  }
});

test("a plugin from another marketplace does not appear", () => {
  const fixture = makeFixture({
    ...SUITE,
    plugins: [
      ...SUITE.plugins,
      {
        name: "stranger",
        marketplace: "other",
        skills: [{ dir: "wander", body: protocolSkill("wander", "SomethingElse", "Z") }],
      },
    ],
  });
  try {
    const rows = deriveProtocols(fixture.env);
    assert.ok(!rows.some((r) => r.command === "wander"));
    assert.equal(rows.length, 3);
  } finally {
    cleanup(fixture);
  }
});

// ---------------------------------------------------------------------------
// Fail open
// ---------------------------------------------------------------------------

test("missing settings or install record yields empty context, never an error", () => {
  const fixture = makeFixture(SUITE);
  try {
    fs.rmSync(path.join(fixture.configDir, "settings.json"));
    assert.deepEqual(deriveProtocols(fixture.env), []);
    assert.equal(buildContext(fixture.env), "");
  } finally {
    cleanup(fixture);
  }
});

test("malformed settings yields empty context, never an error", () => {
  const fixture = makeFixture(SUITE);
  try {
    fs.writeFileSync(path.join(fixture.configDir, "settings.json"), "{ not json");
    assert.deepEqual(deriveProtocols(fixture.env), []);
    assert.equal(buildContext(fixture.env), "");
  } finally {
    cleanup(fixture);
  }
});

test("an unrecognized plugin layout yields no table", () => {
  const fixture = makeFixture(SUITE);
  try {
    const stray = { configDir: fixture.configDir, pluginRoot: path.join(fixture.root, "nowhere") };
    assert.deepEqual(deriveProtocols(stray), []);
    assert.equal(renderTable(deriveProtocols(stray)), "");
  } finally {
    cleanup(fixture);
  }
});

test("no derived protocol and no purpose means nothing goes out", () => {
  const fixture = makeFixture({ self: "route", plugins: [] });
  try {
    assert.equal(buildContext(fixture.env), "");
  } finally {
    cleanup(fixture);
  }
});

// ---------------------------------------------------------------------------
// Emitted context
// ---------------------------------------------------------------------------

test("each table row is one line: command, deficit → resolution, then the declared description whole", () => {
  const fixture = makeFixture(SUITE);
  try {
    const context = buildContext(fixture.env);
    assert.ok(context.startsWith(TABLE_HEADER));
    assert.match(context, /^\/induce AbstractionInProcess → CrystallizedAbstraction — Does a thing\.$/m);
    const rows = context.split("\n").slice(1);
    assert.equal(rows.length, 3);
    for (const row of rows) assert.match(row, /^\/[a-z-]+ [A-Za-z]+ → [A-Za-z]+ — Does a thing\.$/);
  } finally {
    cleanup(fixture);
  }
});

test("hooks.json registers the routing part as route's one SessionStart entry, its command line the one Codex users already trusted", () => {
  // The premise index is the premise plugin's own entry; route registers
  // nothing else, so nothing of the premise layer rides on it. The command
  // line stays byte-equal to the routing entry route 0.28.x registered
  // (`routing` argument included, which route-session.mjs ignores): Codex
  // keys hook trust on the event and the command line.
  const hooks = JSON.parse(fs.readFileSync(path.join(path.dirname(SCRIPT), "..", "hooks", "hooks.json"), "utf8"));
  assert.deepEqual(Object.keys(hooks.hooks), ["SessionStart"]);
  assert.deepEqual(
    hooks.hooks.SessionStart.map((entry) => entry.hooks.map((h) => h.command)),
    [[`node "\${CLAUDE_PLUGIN_ROOT}/scripts/route-session.mjs" routing`]],
  );
});

test("without a readable purpose the injection is the table only", () => {
  // The fixture plugin root carries no purpose.md, so no purpose is read and
  // nothing tells the reader to invoke /route.
  const fixture = makeFixture(SUITE);
  try {
    const context = buildContext(fixture.env);
    assert.ok(context.startsWith(TABLE_HEADER), "must begin at the header");
    assert.doesNotMatch(context, /^\[route\]/m);
    assert.doesNotMatch(context, /invoke \/route/);
    assert.equal(context.split("\n").length, 1 + 3);
  } finally {
    cleanup(fixture);
  }
});

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

test("render carries the table as SessionStart additionalContext on every source", () => {
  const fixture = makeFixture(SUITE);
  try {
    const out = JSON.parse(render(JSON.stringify({
      hook_event_name: "SessionStart",
      source: "resume",
      session_id: "s",
    }), fixture.env));
    assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
    assert.equal(out.hookSpecificOutput.additionalContext, buildContext(fixture.env));
    assert.equal(out.suppressOutput, true);
  } finally {
    cleanup(fixture);
  }
});

test("render on empty or malformed stdin still answers, with nothing to derive", () => {
  for (const raw of ["", "not json", "[1,2]"]) {
    const out = JSON.parse(render(raw, { configDir: "/nonexistent", pluginRoot: "/nonexistent" }));
    assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
    assert.equal(out.hookSpecificOutput.additionalContext, "");
  }
});

test("hook process exits 0 on empty stdin", () => {
  const result = runHook("", { CLAUDE_CONFIG_DIR: "/nonexistent" });
  assert.equal(result.status, 0);
  const out = JSON.parse(result.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.equal(typeof out.hookSpecificOutput.additionalContext, "string");
});

test("hook process exits 0 with empty context when nothing can be derived", () => {
  const result = runHook(JSON.stringify({ hook_event_name: "SessionStart", source: "compact" }), {
    CLAUDE_CONFIG_DIR: "/nonexistent",
    CLAUDE_PLUGIN_ROOT: "/nonexistent",
  });
  assert.equal(result.status, 0);
  const out = JSON.parse(result.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.equal(out.hookSpecificOutput.additionalContext, "");
});

test("hook process exits 0 and derives from the fixture through the environment", () => {
  const fixture = makeFixture(SUITE);
  try {
    const result = runHook(JSON.stringify({
      hook_event_name: "SessionStart",
      source: "compact",
      session_id: "s",
      transcript_path: "/tmp/t.jsonl",
    }), { CLAUDE_CONFIG_DIR: fixture.configDir, CLAUDE_PLUGIN_ROOT: fixture.pluginRoot });
    assert.equal(result.status, 0);
    const out = JSON.parse(result.stdout);
    assert.ok(out.hookSpecificOutput.additionalContext.startsWith(TABLE_HEADER));
    assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /^\[route\]/m);
    assert.match(out.hookSpecificOutput.additionalContext, /^\/bound BoundaryUndefined → DefinedBoundary — Does a thing\.$/m);
  } finally {
    cleanup(fixture);
  }
});

// Tests for premise-session.mjs — the SessionStart injection of the premise
// index — and for the plugin delivering its whole index from its own
// directory alone, through every hook it registers.
// Run with: node --test

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PREMISE_HEADER, PREMISE_INDEX, TOOL_HEADER } from "./premise-index.mjs";
import { buildContext, render } from "./premise-session.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, "..");
const HOOKS = path.join(PLUGIN, "hooks", "hooks.json");

function runScript(script, payload, env) {
  return spawnSync(process.execPath, [script], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env,
  });
}

function contextOf(r) {
  assert.equal(r.status, 0, r.stderr);
  const out = (r.stdout || "").trim();
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : "";
}

test("render carries the index as SessionStart additionalContext on every source", () => {
  for (const source of ["startup", "resume", "clear", "compact"]) {
    const out = JSON.parse(render(JSON.stringify({ hook_event_name: "SessionStart", source }), { pluginRoot: PLUGIN }));
    assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
    assert.equal(out.suppressOutput, true);
    assert.ok(out.hookSpecificOutput.additionalContext.startsWith(PREMISE_HEADER));
    assert.equal(out.hookSpecificOutput.additionalContext, buildContext({ pluginRoot: PLUGIN }));
  }
});

test("render on empty or malformed stdin with no documents answers with nothing", () => {
  for (const raw of ["", "not json", "[1,2]"]) {
    const out = JSON.parse(render(raw, { pluginRoot: "/nonexistent" }));
    assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
    assert.equal(out.hookSpecificOutput.additionalContext, "");
  }
});

test("hooks.json registers the session, subagent and tool scripts, and nothing a host rejects", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS, "utf8"));
  assert.deepEqual(Object.keys(hooks).sort(), ["description", "hooks"], "Codex rejects any other top-level key");
  const commands = (event) => (hooks.hooks[event] || []).flatMap((g) => g.hooks.map((h) => h.command));
  assert.deepEqual(commands("SessionStart"), [`node "\${CLAUDE_PLUGIN_ROOT}/scripts/premise-session.mjs"`]);
  assert.deepEqual(commands("SubagentStart"), [`node "\${CLAUDE_PLUGIN_ROOT}/scripts/premise-subagent.mjs"`]);
  assert.deepEqual(commands("PreToolUse"), [`node "\${CLAUDE_PLUGIN_ROOT}/scripts/premise-tool.mjs"`]);
});

test("the plugin directory alone delivers the whole index through every hook", () => {
  // A host that carries this one plugin folder and nothing beside it — a
  // folder synced on its own, with no marketplace checkout, no other plugin
  // and no install record — still resolves every document under the folder.
  const host = fs.mkdtempSync(path.join(os.tmpdir(), "premise-alone-"));
  const copy = path.join(host, "synced", "premise");
  try {
    fs.cpSync(PLUGIN, copy, {
      recursive: true,
      filter: (src) => path.relative(PLUGIN, src).split(path.sep)[0] !== "evals",
    });
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: copy, CLAUDE_CONFIG_DIR: path.join(host, "nonexistent"), HOME: path.join(host, "nonexistent") };
    const scripts = path.join(copy, "scripts");
    const inCopy = (text) => [...text.matchAll(/^`([^`]+)`/gm)].every((m) => m[1].startsWith(copy + path.sep) && fs.existsSync(m[1]));

    const session = contextOf(runScript(path.join(scripts, "premise-session.mjs"), { hook_event_name: "SessionStart", source: "startup" }, env));
    const lines = session.split("\n");
    assert.equal(lines[0], PREMISE_HEADER);
    assert.equal(lines.length, 1 + PREMISE_INDEX.length);
    PREMISE_INDEX.forEach((e, i) => {
      assert.equal(lines[1 + i], `\`${path.join(copy, e.file)}\` — "${e.lead}" Moments: ${e.moments}`);
    });
    assert.ok(inCopy(session), "every path names a document inside the copied folder");

    const subagent = contextOf(runScript(path.join(scripts, "premise-subagent.mjs"), { hook_event_name: "SubagentStart", agent_type: "general-purpose" }, env));
    assert.equal(subagent, session);

    for (const [payload, moment] of [
      [{ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { prompt: "x" } }, "delegation"],
      [{ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: "/x/skills/a/SKILL.md" } }, "instruction-surface-change"],
    ]) {
      const tool = contextOf(runScript(path.join(scripts, "premise-tool.mjs"), payload, env));
      const bound = PREMISE_INDEX.filter((e) => e.at && e.at.moment === moment);
      assert.deepEqual(tool.split("\n"), [
        TOOL_HEADER,
        ...bound.map((e) => `${e.at.call} \`${path.join(copy, e.file)}\` governs this moment: "${e.lead}"`),
      ]);
    }
  } finally {
    fs.rmSync(host, { recursive: true, force: true });
  }
});

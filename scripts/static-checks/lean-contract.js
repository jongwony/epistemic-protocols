#!/usr/bin/env node
/**
 * Lean contract build: turns each enrolled SKILL.md Lean block — every
 * canonical protocol's, each utility's that `scripts/load-protocols.js`
 * LEAN_CONTRACT_UTILITIES lists, and each contributor skill's that its
 * LEAN_CONTRACT_CONTRIBUTOR_SKILLS lists — into the Lake package's `Contract.<NS>`
 * module under `lean/.contract/`, which is gitignored — the SKILL.md block
 * stays the single source, and a generated file is never edited by hand.
 * Each contract's guarantees are stated and
 * proved together in `lean/EpistemicProtocols/<NS>/Theorems.lean`; the audit
 * that judges them is checked in (`lean/Audit/`) and runs as `lake lint`.
 *
 *   Contract.<NS>  = module header + the block, with its GROUND section replaced
 *                    by `open Ground` (the canonical `EpistemicProtocols.Ground`)
 *                    and the vocabulary opening its TOOL GROUNDING section by
 *                    `open ToolGrounding` (the canonical
 *                    `EpistemicProtocols.ToolGrounding`).
 *
 * One driver runs the whole path, locally, in the static checks, and in CI:
 *   `lake exe syntax-audit` (prints `SYNTAX {json}`) → generate →
 *   `lake build --wfail` → `lake lint` (prints `AUDIT {json}`) →
 *   `lake exe kernel-replay` (prints `REPLAY {json}`): Lean's kernel replays
 *   every built contract and Theorems module, as `leanchecker` does, in one
 *   process.
 *
 * Run: node scripts/static-checks/lean-contract.js generate [root]
 *      node scripts/static-checks/lean-contract.js check [root]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const LEAN_SOURCE_DIR = 'lean';
const GENERATED_DIR = path.join(LEAN_SOURCE_DIR, '.contract');
const CANONICAL_GROUND = path.join('lean', 'EpistemicProtocols', 'Ground.lean');
const GROUND_THEOREMS = path.join('lean', 'EpistemicProtocols', 'Ground', 'Theorems.lean');
const CANONICAL_TOOL_GROUNDING = path.join('lean', 'EpistemicProtocols', 'ToolGrounding.lean');
const TOOL_GROUNDING_THEOREMS = path.join('lean', 'EpistemicProtocols', 'ToolGrounding', 'Theorems.lean');
// The checked-in Lean tooling: the audit and its fixtures. Not part of any contract.
const LEAN_TOOLING_DIRS = Object.freeze([path.join('lean', 'Audit'), path.join('lean', 'Tests')]);

// Where contributor skills live: one directory per skill, each with a SKILL.md.
const CONTRIBUTOR_SKILLS_DIR = '.claude/skills';

// A line opening a ```lean fence, read apart from whether a block extracts.
const LEAN_FENCE_OPEN = /^```lean(?:\s|$)/m;

// The Lean Definition block's source, without its fence.
function extractLeanBlock(content) {
  const m = /^```lean\n([\s\S]*?)^```$/m.exec(content);
  return m ? m[1] : null;
}

function blockNamespace(block) {
  const m = /^namespace ([\w.]+)\s*$/m.exec(block);
  return m ? m[1] : null;
}

// The GROUND section of a block: from its `/-! ── GROUND ──` line up to the
// `/-! ── TYPES ──` line. Offsets are character indices into the block.
function groundSpan(block) {
  const start = block.search(/^\/-! ── GROUND ──/m);
  const end = block.search(/^\/-! ── TYPES ──/m);
  if (start === -1 || end === -1 || end < start) return null;
  return { start, end, text: block.slice(start, end) };
}

// The text a canonical shared section carries: between `namespace <ns>` and
// `end <ns>` of its file.
function canonicalText(source, ns) {
  const m = new RegExp(`^namespace ${ns}\\n\\n([\\s\\S]*?)^end ${ns}\\s*$`, 'm').exec(source);
  return m ? m[1] : null;
}

const canonicalGroundText = (source) => canonicalText(source, 'Ground');
const canonicalToolGroundingText = (source) => canonicalText(source, 'ToolGrounding');

// The vocabulary that opens a block's TOOL GROUNDING section: the canonical
// text's length from the section's `/-! ── TOOL GROUNDING ──` line. Null when
// the block has no such section — whether the contract then grounds its
// operations is the audit's to judge. `matches` says whether the copy is the
// canonical text.
function toolGroundingSpan(block, canonical) {
  const start = block.search(/^\/-! ── TOOL GROUNDING ──/m);
  if (start === -1) return null;
  const end = start + canonical.length;
  const text = block.slice(start, end);
  return { start, end, text, matches: text === canonical };
}

// Names of the `theorem` lines inside `/-! … -/` doc comments of `text`: a
// statement there is read by nothing, so neither a block nor GROUND carries one.
function docTheoremNames(text) {
  const names = [];
  for (const doc of text.matchAll(/\/-!([\s\S]*?)-\//g)) {
    for (const m of doc[1].matchAll(/^theorem\s+([^\s:({[]+)/gm)) names.push(m[1]);
  }
  return names;
}

// Where a protocol's guarantees are stated and proved.
function theoremsModulePath(ns) {
  return path.join('lean', 'EpistemicProtocols', ...ns.split('.'), 'Theorems.lean');
}

// `tool` is the block's TOOL GROUNDING span, already found to match the
// canonical text, or null when the block has no such section.
function contractModule(block, ns, tool) {
  const ground = groundSpan(block);
  const rest = tool
    ? `${block.slice(ground.end, tool.start)}open ToolGrounding\n\n${block.slice(tool.end)}`
    : block.slice(ground.end);
  return [
    'module',
    '',
    'public import EpistemicProtocols.Ground',
    'public import EpistemicProtocols.ToolGrounding',
    '',
    '@[expose] public section',
    '',
    `${block.slice(0, ground.start)}open Ground`,
    '',
    rest,
  ].join('\n');
}

function readCanonical(root, rel, extract) {
  const full = path.join(root, rel);
  return fs.existsSync(full) ? extract(fs.readFileSync(full, 'utf8')) : null;
}

// The generated contract modules, derived from the blocks. `blocks` is
// [{ relPath, block }]; `units` names each audited protocol. A block whose
// shared sections cannot be replaced by the canonical modules is left out and
// listed in `skipped` with the reason.
function planContracts(root, blocks) {
  const files = [];
  const units = [];
  const skipped = [];
  const toolCanonical = readCanonical(root, CANONICAL_TOOL_GROUNDING, canonicalToolGroundingText);
  const groundCanonical = readCanonical(root, CANONICAL_GROUND, canonicalGroundText);
  for (const { relPath, block } of blocks) {
    const ns = blockNamespace(block);
    const ground = groundSpan(block);
    if (!ns || !ground || block.indexOf(`namespace ${ns}`) > ground.start) {
      skipped.push({ relPath, reason: 'no namespace, or no GROUND section after it' });
      continue;
    }
    // The generated module replaces the block's GROUND with `open Ground`, so a
    // copy that differs would be built, audited and replayed as the canonical
    // primitive rather than as the block states it.
    if (groundCanonical === null) {
      skipped.push({ relPath, reason: `${CANONICAL_GROUND} is missing` });
      continue;
    }
    if (ground.text !== groundCanonical) {
      skipped.push({ relPath, reason: `GROUND section differs from ${CANONICAL_GROUND} — the generated contract would read the canonical primitive, not the block's` });
      continue;
    }
    if (toolCanonical === null) {
      skipped.push({ relPath, reason: `${CANONICAL_TOOL_GROUNDING} is missing` });
      continue;
    }
    const tool = toolGroundingSpan(block, toolCanonical);
    if (tool && (!tool.matches || tool.start < ground.end)) {
      skipped.push({ relPath, reason: tool.matches ? 'TOOL GROUNDING opens before GROUND' : `TOOL GROUNDING vocabulary differs from ${CANONICAL_TOOL_GROUNDING}` });
      continue;
    }
    files.push({ path: path.join(GENERATED_DIR, 'Contract', `${ns}.lean`), text: contractModule(block, ns, tool) });
    units.push({ relPath, ns });
  }
  return { files, units, skipped };
}

function writeContracts(root, plan) {
  fs.rmSync(path.join(root, GENERATED_DIR), { recursive: true, force: true });
  for (const file of plan.files) {
    const full = path.join(root, file.path);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, file.text);
  }
}

// The utility SKILL.md files the Lean path enrolls. `listed` is the registry's
// LEAN_CONTRACT_UTILITIES, `records` its discoverPlugins() records, and `core`
// its CANONICAL_PROTOCOL_SET. `files` are the listed utilities' SKILL.md paths,
// each then held to the rules a protocol's block meets; `problems`
// ([{ relPath, reason }]) are the entries that cannot be enrolled and every
// utility SKILL.md the list leaves out that has a line opening a ```lean
// fence, whether or not the fence closes.
function utilityEnrollment(root, { records, listed, core }) {
  const coreIds = new Set(core);
  const utilities = new Map(records.filter((r) => r.isUtility).map((r) => [
    path.relative(root, path.dirname(r.skillMdPath)).split(path.sep).join('/'),
    path.relative(root, r.skillMdPath),
  ]));
  const files = [];
  const problems = [];
  const enrolled = new Set();
  for (const entry of listed) {
    const relPath = utilities.get(entry) || path.join(entry, 'SKILL.md');
    if (coreIds.has(entry.split('/')[0])) {
      problems.push({ relPath, reason: 'listed in LEAN_CONTRACT_UTILITIES but is a canonical protocol (CANONICAL_PROTOCOL_SET), whose block is enrolled as a protocol' });
    } else if (!utilities.has(entry)) {
      problems.push({ relPath, reason: 'listed in LEAN_CONTRACT_UTILITIES but no active utility plugin carries this SKILL.md' });
    } else if (!enrolled.has(entry)) {
      enrolled.add(entry);
      files.push(relPath);
    }
  }
  for (const [dir, relPath] of utilities) {
    if (enrolled.has(dir)) continue;
    if (LEAN_FENCE_OPEN.test(fs.readFileSync(path.join(root, relPath), 'utf8'))) {
      problems.push({ relPath, reason: 'carries a ```lean fence but is not listed in LEAN_CONTRACT_UTILITIES — a Lean block outside the list is neither elaborated nor audited' });
    }
  }
  return { files, problems };
}

// The contributor SKILL.md files the Lean path enrolls. `listed` is the
// registry's LEAN_CONTRACT_CONTRIBUTOR_SKILLS. `files` are the listed skills'
// SKILL.md paths, each then held to the rules a protocol's block meets;
// `problems` ([{ relPath, reason }]) are the entries that cannot be enrolled —
// one that is not a `.claude/skills/<skill>` directory, one with no SKILL.md —
// and every `.claude/skills/*/SKILL.md` the list leaves out that has a line
// opening a ```lean fence, whether or not the fence closes. Plugin discovery
// is not consulted: a contributor skill is no plugin's.
function contributorEnrollment(root, { listed }) {
  const files = [];
  const problems = [];
  const enrolled = new Set();
  for (const entry of listed) {
    const relPath = path.join(entry, 'SKILL.md');
    const parts = entry.split('/');
    if (parts.length !== 3 || parts.slice(0, 2).join('/') !== CONTRIBUTOR_SKILLS_DIR || !parts[2]) {
      problems.push({ relPath, reason: `listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS but is not a \`${CONTRIBUTOR_SKILLS_DIR}/<skill>\` directory — a plugin's skill is enrolled as a canonical protocol or through LEAN_CONTRACT_UTILITIES` });
    } else if (!fs.existsSync(path.join(root, relPath))) {
      problems.push({ relPath, reason: 'listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS but no SKILL.md is at this path' });
    } else if (!enrolled.has(entry)) {
      enrolled.add(entry);
      files.push(relPath);
    }
  }
  const skillsDir = path.join(root, CONTRIBUTOR_SKILLS_DIR);
  const names = fs.existsSync(skillsDir)
    ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
    : [];
  for (const name of names) {
    if (enrolled.has(`${CONTRIBUTOR_SKILLS_DIR}/${name}`)) continue;
    const relPath = path.join(CONTRIBUTOR_SKILLS_DIR, name, 'SKILL.md');
    const full = path.join(root, relPath);
    if (fs.existsSync(full) && LEAN_FENCE_OPEN.test(fs.readFileSync(full, 'utf8'))) {
      problems.push({ relPath, reason: 'carries a ```lean fence but is not listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS — a Lean block outside the list is neither elaborated nor audited' });
    }
  }
  return { files, problems };
}

// The one enrollment result beyond the canonical protocols, read by both the
// standalone command below and the lean-definition check: the listed utilities
// and the listed contributor skills, with every entry and every unlisted Lean
// fence that cannot be enrolled. `registry` carries the three lists of
// `scripts/load-protocols.js` for the tree at `root`; `records` are that
// tree's discoverPlugins() records.
function enrollment(root, registry, records) {
  const utilities = utilityEnrollment(root, { records, listed: registry.LEAN_CONTRACT_UTILITIES, core: registry.CANONICAL_PROTOCOL_SET });
  const contributors = contributorEnrollment(root, { listed: registry.LEAN_CONTRACT_CONTRIBUTOR_SKILLS });
  return { files: [...utilities.files, ...contributors.files], problems: [...utilities.problems, ...contributors.problems] };
}

function leanBlocksFrom(root, relPaths) {
  const blocks = [];
  for (const relPath of relPaths) {
    const full = path.join(root, relPath);
    if (!fs.existsSync(full)) continue;
    const block = extractLeanBlock(fs.readFileSync(full, 'utf8'));
    if (block !== null) blocks.push({ relPath, block });
  }
  return blocks;
}

// `lean` or `lake`: `$LEAN`/`$LAKE`, then PATH, then `~/.elan/bin`.
function resolveLeanTool(name, envVar, root) {
  const candidates = [process.env[envVar], name, path.join(os.homedir(), '.elan/bin', name)].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'pipe', timeout: 30000, cwd: root });
      return bin;
    } catch { /* try the next candidate */ }
  }
  return null;
}

function run(bin, args, root) {
  try {
    const output = execFileSync(bin, args, { encoding: 'utf8', stdio: 'pipe', timeout: 900000, cwd: root, maxBuffer: 64 * 1024 * 1024 });
    return { status: 0, output };
  } catch (e) {
    return { status: e.status ?? 1, output: `${e.stdout || ''}${e.stderr || ''}` || e.message };
  }
}

const diagnostics = (output) => output.split('\n').filter((line) => /(?:^|\s)(error|warning):/.test(line));

// The Lean sources the syntax audit reads, each with its role: every block as
// extracted (written to a scratch file, read as the runtime reader loads it),
// the Theorems module of each block that has one, and the canonical shared
// modules with their Theorems modules. `line` maps a reported line back to the
// file a reader opens; `textRoot` is the tree holding that file when the audit
// runs over a copy without it.
function syntaxSources(root, blocks, dir, textRoot = root) {
  const sources = [];
  for (const [i, { relPath, block }] of blocks.entries()) {
    const file = path.join(dir, `block-${i}.lean`);
    fs.writeFileSync(file, block);
    const full = path.join(textRoot, relPath);
    const at = fs.existsSync(full) ? fs.readFileSync(full, 'utf8').indexOf(block) : -1;
    const offset = at === -1 ? 0 : fs.readFileSync(full, 'utf8').slice(0, at).split('\n').length - 1;
    const ns = blockNamespace(block);
    sources.push({ role: 'block', file, relPath, offset, ns });
    const theorems = ns && theoremsModulePath(ns);
    if (theorems && fs.existsSync(path.join(root, theorems))) {
      sources.push({ role: 'theorems', file: path.join(root, theorems), relPath: theorems, offset: 0, of: relPath, ns });
    }
  }
  for (const [rel, role, ns] of [[CANONICAL_GROUND, 'shared', 'Ground'], [GROUND_THEOREMS, 'theorems', 'Ground'], [CANONICAL_TOOL_GROUNDING, 'shared', 'ToolGrounding'], [TOOL_GROUNDING_THEOREMS, 'theorems', 'ToolGrounding']]) {
    if (fs.existsSync(path.join(root, rel))) sources.push({ role, file: path.join(root, rel), relPath: rel, offset: 0, ns });
  }
  return sources;
}

// The Lean sources under lean/ the package does not account for: a file that
// is neither a shared section or its Theorems module, a Theorems module of a
// block in `blocks`, nor the tooling under lean/Audit or lean/Tests; and any
// symbolic link, which Lake's glob follows where this walk would not read
// through it. The syntax audit reads none of these, so nothing is built while
// one exists. Returns [{ relPath, reason }].
function unaccountedLean(root, blocks) {
  const expected = new Set([CANONICAL_GROUND, GROUND_THEOREMS, CANONICAL_TOOL_GROUNDING, TOOL_GROUNDING_THEOREMS]);
  for (const { block } of blocks) {
    const ns = blockNamespace(block);
    if (ns) expected.add(theoremsModulePath(ns));
  }
  const tooling = (rel) => LEAN_TOOLING_DIRS.some((dir) => rel.startsWith(dir + path.sep));
  const found = [];
  const walk = (dir, rel) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relPath = path.join(rel, entry.name);
      if (relPath === GENERATED_DIR) continue;
      if (entry.isSymbolicLink()) {
        found.push({ relPath, reason: 'symlink' });
      } else if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), relPath);
      } else if (entry.name.endsWith('.lean') && !expected.has(relPath) && !tooling(relPath)) {
        found.push({ relPath, reason: 'unaccounted' });
      }
    }
  };
  walk(path.join(root, LEAN_SOURCE_DIR), LEAN_SOURCE_DIR);
  return found;
}

const UNACCOUNTED_MESSAGE = Object.freeze({
  unaccounted: 'Lean file is neither a canonical shared section (GROUND, TOOL GROUNDING) or its Theorems module, a Theorems module of an enrolled Lean block, nor the audit tooling under lean/Audit or lean/Tests — nothing is elaborated while it is in the tree',
  symlink: 'symbolic link under lean/ — Lake follows it into its build while the syntax audit does not read through it, so nothing is elaborated while it is in the tree; replace it with the file it points to',
});

// What lakefile.toml may say. A build option — an argument passed to Lean, a
// plugin, an option beyond `warningAsError` — can change what Lean reads a
// source as while every source still parses and every proof still replays, so
// the tables that set how sources build hold only the keys named here. The
// file is read over the TOML subset it uses (comments, `key = value` with a
// string, boolean, string array or one-line inline table, `[table]` and
// `[[array-of-tables]]` headers); a line, table or key outside that is a
// problem rather than a guess. Lake builds from `lakefile.lean` when it sits
// beside `lakefile.toml`, so a root `lakefile.lean` is a configuration this
// check does not read. A target's `srcDir` is the tree Lake resolves its
// modules in, and the audits read the sources under `lean/` and the contracts
// generated into GENERATED_DIR, so `srcDir` takes only those two values.
const LAKEFILE_KEYS = Object.freeze({
  '': ['name', 'defaultTargets', 'testDriver', 'lintDriver'],
  leanOptions: ['warningAsError'],
  lean_lib: ['name', 'srcDir', 'globs', 'roots', 'leanOptions'],
  lean_exe: ['name', 'srcDir', 'root', 'supportInterpreter'],
});
const LAKEFILE_LEAN_OPTIONS = Object.freeze(['warningAsError']);
const LEAN_TOOLCHAIN = /^leanprover\/lean4:v\d+\.\d+\.\d+(?:-rc\d+)?$/;
const LAKEFILE_SRC_DIRS = Object.freeze([LEAN_SOURCE_DIR, GENERATED_DIR].map((dir) => dir.split(path.sep).join('/')));

function lakefileProblems(root) {
  const file = path.join(root, 'lakefile.toml');
  if (!fs.existsSync(file)) return [{ relPath: 'lakefile.toml', message: 'lakefile.toml is missing' }];
  const problems = [];
  if (fs.existsSync(path.join(root, 'lakefile.lean'))) {
    problems.push({ relPath: 'lakefile.lean', message: 'lakefile.lean sits beside lakefile.toml — Lake builds from lakefile.lean when both exist, so the build options lean-definition reads in lakefile.toml are not the ones Lake uses; remove lakefile.lean' });
  }
  // `lean-toolchain` selects the Lean that parses, elaborates and replays every
  // source: a fork named there reads them with its own parser and kernel.
  const toolchainFile = path.join(root, 'lean-toolchain');
  const toolchain = fs.existsSync(toolchainFile) ? fs.readFileSync(toolchainFile, 'utf8').trim() : null;
  if (toolchain === null || !LEAN_TOOLCHAIN.test(toolchain)) {
    problems.push({ relPath: 'lean-toolchain', message: `${toolchain === null ? 'lean-toolchain is missing' : `\`${toolchain}\` is not a release of the official Lean repository`} — the toolchain lean-definition runs is \`leanprover/lean4:v<major>.<minor>.<patch>\` (optionally \`-rc<n>\`), so the parser, elaborator and kernel are Lean's own` });
  }
  const report = (n, message) => problems.push({ relPath: 'lakefile.toml', message: `line ${n}: ${message}` });
  const value = String.raw`(?:"[^"\\]*"|true|false|\[\s*(?:"[^"\\]*"\s*(?:,\s*"[^"\\]*"\s*)*)?\]|\{[^{}]*\})`;
  const entry = new RegExp(String.raw`^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(${value})$`);
  let table = '';
  fs.readFileSync(file, 'utf8').split('\n').forEach((raw, i) => {
    const n = i + 1;
    const line = raw.replace(/\s+#[^"]*$/, '').trim();
    if (line === '' || line.startsWith('#')) return;
    const header = /^\[\[?([A-Za-z_][A-Za-z0-9_]*)\]\]?$/.exec(line);
    if (header) {
      const double = line.startsWith('[[');
      table = header[1];
      if (!Object.hasOwn(LAKEFILE_KEYS, table) || (table === 'leanOptions') === double) {
        report(n, `\`${line}\` is a table lean-definition does not read — the tables that set how sources build hold only ${Object.keys(LAKEFILE_KEYS).filter(Boolean).map((t) => `\`${t}\``).join(', ')}`);
        table = null;
      }
      return;
    }
    const m = entry.exec(line);
    if (!m) { report(n, `\`${line}\` is not a line lean-definition reads (\`key = value\`, a table header or a comment)`); return; }
    if (table === null) return;
    const [, key, val] = m;
    if (!LAKEFILE_KEYS[table].includes(key)) {
      const where = table === '' ? 'the package table' : table === 'leanOptions' ? '`[leanOptions]`' : `\`[[${table}]]\``;
      report(n, `\`${key}\` in ${where} is not a key lean-definition admits — a build option (\`moreLeanArgs\`, \`plugins\`, \`moreServerArgs\`, a Lean option) can change what Lean reads a source as while the syntax audit and the kernel replay still pass`);
      return;
    }
    if (key === 'srcDir') {
      const dir = /^"([^"\\]*)"$/.exec(val);
      if (!dir || !LAKEFILE_SRC_DIRS.includes(dir[1])) report(n, `\`srcDir = ${val}\` is not a source tree lean-definition reads — Lake would resolve this target's modules there, while the audits read ${LAKEFILE_SRC_DIRS.map((d) => `\`${d}\``).join(' and ')}`);
    }
    if (key === 'leanOptions' && table !== 'leanOptions') {
      const inner = /^\{\s*(.*?)\s*\}$/.exec(val);
      const keys = inner && inner[1] !== '' ? inner[1].split(',').map((kv) => kv.split('=')[0].trim()) : [];
      for (const k of keys) {
        if (!LAKEFILE_LEAN_OPTIONS.includes(k)) report(n, `\`leanOptions.${k}\` is not an option lean-definition admits — only ${LAKEFILE_LEAN_OPTIONS.map((o) => `\`${o}\``).join(', ')}`);
      }
    }
  });
  return problems;
}

// A Theorems module imports only the contract it proves guarantees about and
// the shared sections, GROUND and TOOL GROUNDING; a shared section's Theorems
// module imports only that section.
const SHARED_IMPORTS = Object.freeze({
  Ground: ['EpistemicProtocols.Ground'],
  ToolGrounding: ['EpistemicProtocols.ToolGrounding'],
});

function theoremsImportsAllowed(ns) {
  return new Set(SHARED_IMPORTS[ns] || [
    `Contract.${ns}`,
    'EpistemicProtocols.Ground', 'EpistemicProtocols.Ground.Theorems',
    'EpistemicProtocols.ToolGrounding', 'EpistemicProtocols.ToolGrounding.Theorems',
  ]);
}

// The syntax audit (`lake exe syntax-audit`): Lean's own parser reads each
// source against core Lean's tables before anything is elaborated. Returns
// { status, output, problems: [{ relPath, of, message }], theorems: [{ relPath,
// of, ns, imports }], error }; `problems` is null when the audit printed no
// readout, and `error` says why a printed readout did not parse. `theorems`
// carries the modules each Theorems module's header imports, as Lean's parser
// read them.
function syntax(root, blocks, lake, { textRoot = root } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-syntax-'));
  try {
    const sources = syntaxSources(root, blocks, dir, textRoot);
    // Each source names the namespace its target declares its names in, so the
    // audit holds the file to it.
    const audit = run(lake, ['exe', 'syntax-audit', ...sources.map((s) => `${s.role}${s.ns ? `:${s.ns}` : ''}=${s.file}`)], root);
    const result = { status: audit.status, output: audit.output, problems: null, theorems: [], error: null };
    const line = /^SYNTAX (\[.*\])$/m.exec(audit.output);
    if (!line) return result;
    let reports;
    try {
      reports = JSON.parse(line[1]);
    } catch (e) {
      result.error = e.message;
      return result;
    }
    // A readout vouches only for the sources it names: one report per source,
    // in order, each for that source's file.
    const covered = Array.isArray(reports) && reports.length === sources.length
      && reports.every((report, i) => report && report.path === sources[i].file && Array.isArray(report.problems) && Array.isArray(report.imports));
    if (!covered) {
      result.error = `the readout reports on ${Array.isArray(reports) ? reports.length : 0} file(s), not the ${sources.length} source(s) it was given`;
      return result;
    }
    result.problems = [];
    for (const [i, report] of reports.entries()) {
      const source = sources[i];
      if (source.role === 'theorems') result.theorems.push({ relPath: source.relPath, of: source.of, ns: source.ns, imports: report.imports });
      for (const { line: at, message } of report.problems) {
        result.problems.push({ relPath: source.relPath, of: source.of, role: source.role, message: `line ${at + source.offset}: ${message}` });
      }
    }
    return result;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// What a syntax-audit result establishes, read the same way by every entry
// point: `error` when the readout vouches for nothing (none printed, one that
// does not parse or does not cover every source, or an exit status that
// contradicts it), otherwise every problem by file — what Lean's parser
// rejected, and each Theorems module import, as the parser read the header,
// outside what that module may import. `module` marks a problem in a Theorems
// or shared module, which the build would elaborate.
function syntaxVerdict(parsed) {
  if (!parsed.problems) {
    const tail = diagnostics(parsed.output).slice(0, 3).join(' | ') || parsed.output.trim().split('\n').slice(-3).join(' | ') || `exit ${parsed.status}`;
    return { error: `The syntax audit (\`lake exe syntax-audit\`) printed ${parsed.error ? `an unreadable readout: ${parsed.error}` : `no readout: ${tail}`}`, problems: [] };
  }
  if ((parsed.status === 0) !== (parsed.problems.length === 0)) {
    return { error: `The syntax audit exited with status ${parsed.status} though its readout lists ${parsed.problems.length} problem(s)`, problems: [] };
  }
  const problems = parsed.problems.map((p) => ({ ...p, message: `Syntax audit (Lean's parser, before elaboration), ${p.message}`, module: p.role !== 'block' }));
  for (const { relPath, of, ns, imports } of parsed.theorems) {
    const allowed = theoremsImportsAllowed(ns);
    const outside = imports.filter((m) => !allowed.has(m));
    if (outside.length === 0) continue;
    problems.push({ relPath, of, module: true, message: `${relPath} imports ${outside.map((m) => `\`${m}\``).join(', ')} (read from its header by Lean's parser) — a Theorems module imports only ${[...allowed].join(', ')}` });
  }
  return { error: null, problems };
}

// What a kernel-replay result establishes: `error` when the replay vouches for
// nothing it was asked about (no readout, so it did not run to a verdict; or a
// passing readout that does not name every requested module), `rejected` when
// it ran and could not vouch for a declaration, otherwise neither.
function replayVerdict(replay) {
  const excerpt = replay.output.trim().split('\n').slice(0, 4).join(' | ');
  if (!replay.verdict) {
    return { error: `The kernel replay (\`lake exe kernel-replay\`) did not run to a verdict (exit ${replay.status}, no readout): ${excerpt || 'no output'} — no unit's replay is vouched for`, rejected: null };
  }
  if (replay.status !== 0) {
    return { error: null, rejected: { module: replay.rejected, declaration: replay.declaration, duplicate: replay.duplicate, excerpt } };
  }
  const unreplayed = replay.modules.filter((m) => !replay.replayed.includes(m));
  if (unreplayed.length > 0) {
    return { error: `The kernel replay (\`lake exe kernel-replay\`) exited 0 but its readout does not name ${unreplayed.map((m) => `\`${m}\``).join(', ')} — no unit passes on a replay that does not cover it`, rejected: null };
  }
  return { error: null, rejected: null };
}

// The modules Lean's kernel replays after the build: every unit's contract
// and Theorems module, and the shared sections with theirs.
function replayModules(plan) {
  return [
    'EpistemicProtocols.Ground', 'EpistemicProtocols.Ground.Theorems',
    'EpistemicProtocols.ToolGrounding', 'EpistemicProtocols.ToolGrounding.Theorems',
    ...plan.units.flatMap((u) => [`Contract.${u.ns}`, `EpistemicProtocols.${u.ns}.Theorems`]),
  ];
}

// The driver: run the syntax audit (unless the caller already has), generate
// the contracts, build the package with warnings as errors, run the audit, and
// have Lean's kernel replay the modules `replayModules` names (`lake exe kernel-replay`, as
// `leanchecker` replays them but in one process, importing core Lean once),
// which checks each declaration again whatever options the build ran under. Returns what
// each stage produced; the caller judges it. `audit` is the list of per-unit
// reports, or null when the audit did not run or printed no readout;
// `auditError` says why a printed readout did not parse. A stage that did not
// run is null.
function check(root, blocks, lake, { syntaxAudited = false, inventoried = false } = {}) {
  const planned = planContracts(root, blocks);
  // A unit whose Theorems module has no source states no guarantee to build: it
  // is reported on its block, and the other units are built, audited and
  // replayed without it.
  const missingTheorems = planned.units
    .filter((u) => !fs.existsSync(path.join(root, theoremsModulePath(u.ns))))
    .map(({ relPath, ns }) => ({ relPath, ns, message: `module \`EpistemicProtocols.${ns}.Theorems\` has no source (${theoremsModulePath(ns)}) — state and prove the contract's guarantees there` }));
  const missing = new Set(missingTheorems.map((u) => u.ns));
  const plan = { ...planned, units: planned.units.filter((u) => !missing.has(u.ns)) };
  const result = { plan, missingTheorems, inventory: [], lakefile: [], syntax: null, build: null, lint: null, audit: null, replay: null };
  if (!inventoried) {
    result.inventory = unaccountedLean(root, blocks);
    result.lakefile = lakefileProblems(root);
    if (result.inventory.length > 0 || result.lakefile.length > 0) return result;
  }
  if (!syntaxAudited) {
    result.syntax = syntax(root, blocks, lake);
    result.syntax.verdict = syntaxVerdict(result.syntax);
    if (result.syntax.verdict.error || result.syntax.verdict.problems.length > 0) return result;
  }
  writeContracts(root, plan);
  // Only the modules the syntax audit read and the replay will read are built,
  // by name: the default target's glob would also build whatever else sits
  // under lean/EpistemicProtocols.
  const modules = replayModules(plan);
  const build = run(lake, ['build', '--wfail', ...modules], root);
  result.build = { status: build.status, diagnostics: diagnostics(build.output), output: build.output };
  if (build.status !== 0) return result;
  const lint = run(lake, ['lint', '--', ...plan.units.map((u) => u.ns)], root);
  result.lint = { status: lint.status, output: lint.output };
  const line = /^AUDIT (\[.*\])$/m.exec(lint.output);
  if (line) {
    try {
      result.audit = JSON.parse(line[1]);
    } catch (e) {
      result.auditError = e.message;
    }
  }
  const replay = run(lake, ['exe', 'kernel-replay', ...modules], root);
  let verdict = null;
  const replayLine = /^REPLAY (\{.*\})$/m.exec(replay.output);
  if (replayLine) {
    try { verdict = JSON.parse(replayLine[1]); } catch { verdict = null; }
  }
  // `verdict` is false when the replay printed no readout, so the replay did
  // not run to a verdict; `replayed` is what a passing readout vouches for.
  result.replay = {
    status: replay.status,
    output: verdict && verdict.message ? verdict.message : replay.output,
    modules,
    verdict: verdict !== null,
    replayed: verdict && Array.isArray(verdict.replayed) ? verdict.replayed : [],
    rejected: verdict ? verdict.rejected : null,
    declaration: verdict ? verdict.declaration : null,
    duplicate: Boolean(verdict && verdict.duplicate),
  };
  result.replay.findings = replayVerdict(result.replay);
  return result;
}

module.exports = {
  CANONICAL_GROUND,
  CANONICAL_TOOL_GROUNDING,
  GENERATED_DIR,
  GROUND_THEOREMS,
  LEAN_TOOLING_DIRS,
  TOOL_GROUNDING_THEOREMS,
  UNACCOUNTED_MESSAGE,
  blockNamespace,
  canonicalGroundText,
  canonicalToolGroundingText,
  check,
  contributorEnrollment,
  diagnostics,
  docTheoremNames,
  enrollment,
  extractLeanBlock,
  groundSpan,
  leanBlocksFrom,
  planContracts,
  replayModules,
  replayVerdict,
  resolveLeanTool,
  run,
  syntax,
  syntaxVerdict,
  theoremsImportsAllowed,
  theoremsModulePath,
  toolGroundingSpan,
  unaccountedLean,
  lakefileProblems,
  utilityEnrollment,
  writeContracts,
};

if (require.main === module) {
  const [command, rootArg] = process.argv.slice(2);
  if (command !== 'generate' && command !== 'check') {
    console.error('usage: lean-contract.js generate|check [root]');
    process.exit(2);
  }
  const root = path.resolve(rootArg || '.');
  const registry = require(path.join(root, 'scripts/load-protocols.js'));
  const listed = enrollment(root, registry, registry.discoverPlugins({ projectRoot: root }));
  const relPaths = [...registry.protocolFiles({ projectRoot: root }), ...listed.files];
  const blocks = leanBlocksFrom(root, relPaths);
  // Every protocol, every listed utility and every listed contributor skill is
  // enrolled or the command fails: a block left out of the plan is a block
  // nothing audits.
  const plan = planContracts(root, blocks);
  const withBlock = new Set(blocks.map((b) => b.relPath));
  const unenrolled = [
    ...listed.problems,
    ...relPaths.filter((p) => !withBlock.has(p)).map((relPath) => ({ relPath, reason: 'no Lean Definition block' })),
    ...plan.skipped,
  ];
  for (const { relPath, reason } of unenrolled) console.error(`not enrolled: ${relPath} — ${reason}`);
  if (command === 'generate') {
    writeContracts(root, plan);
    for (const file of plan.files) console.log(file.path);
    if (unenrolled.length > 0) process.exit(1);
  } else {
    if (unenrolled.length > 0) process.exit(1);
    const lake = resolveLeanTool('lake', 'LAKE', root);
    if (!lake) {
      console.error('No Lean toolchain reachable ($LAKE, PATH, ~/.elan/bin)');
      process.exit(2);
    }
    const result = check(root, blocks, lake);
    if (result.inventory.length > 0 || result.lakefile.length > 0) {
      for (const { relPath, reason } of result.inventory) console.error(`${relPath}: ${UNACCOUNTED_MESSAGE[reason]}`);
      for (const { relPath, message } of result.lakefile) console.error(`${relPath}: ${message}`);
      process.exit(1);
    }
    const { verdict } = result.syntax;
    if (verdict.error || verdict.problems.length > 0) {
      if (verdict.error) console.error(verdict.error);
      for (const { relPath, message } of verdict.problems) console.error(`${relPath}: ${message}`);
      process.exit(1);
    }
    for (const { relPath, message } of result.missingTheorems) console.error(`${relPath}: ${message}`);
    if (result.build.status !== 0) {
      process.stdout.write(result.build.output);
      process.exit(1);
    }
    process.stdout.write(result.lint.output);
    const { findings } = result.replay;
    if (findings.error) console.error(findings.error);
    if (findings.rejected) console.error(`kernel replay cannot vouch for ${findings.rejected.module || 'a built module'}${findings.rejected.declaration ? ` at ${findings.rejected.declaration}` : ''}: ${findings.rejected.excerpt}`);
    process.exit(result.lint.status === 0 && result.audit && !findings.error && !findings.rejected && result.missingTheorems.length === 0 ? 0 : 1);
  }
}

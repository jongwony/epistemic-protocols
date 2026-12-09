#!/usr/bin/env node
/**
 * Contract mutation readout: which one-site changes to a Lean Definition
 * block's definitions no guarantee in its Theorems module notices.
 *
 *   node scripts/lean-mutants.js <SKILL.md> [--only <declaration>]
 *
 * The sites come from `lake exe mutation-sites`, which reads the block with
 * core Lean's parser; which changes it makes is read from
 * lean/Audit/Mutants.lean, not restated here. Sites in GROUND and in the TOOL GROUNDING vocabulary are left out — those
 * sections are replaced by their canonical modules when the contract is
 * generated. Each mutant is spliced into the block, its contract module is
 * generated and built (a build error: stillborn), then the protocol's
 * Theorems module is built against it (a build error: killed; a clean build:
 * survived). Warnings do not count, so a lint is not a kill. A build that
 * stops without an error Lean reported — a timeout, a signal — decides
 * nothing: that mutant is inconclusive.
 *
 * Everything is built in a temporary copy of the Lake package; the live
 * SKILL.md, `lean/.contract/` and `.lake/` are read and never written.
 *
 * A survivor is not a defect by itself: a block deliberately states no theorem
 * for what a reader takes from the definitions. The readout is review material
 * and exits 0 whenever every mutant was decided; it exits non-zero on a usage
 * or tool error, or when a mutant is inconclusive.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const leanContract = require('./static-checks/lean-contract');

const ROOT = path.resolve(__dirname, '..');

// A failure that ends the run once the temporary copy exists: thrown, so the
// copy is removed on the way out.
class ToolError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

// What a build decided: a non-zero exit with an error Lean reported at a place
// in a Lean source (Lake prints it `error: <file>.lean:<line>:<col>: …`, Lean
// itself `<file>.lean:<line>:<col>: error: …`), or none — a timeout, a signal,
// or Lake's own line about a child it lost (`error: Lean exited with code …`)
// stops the build without a verdict on the source.
const SOURCE_ERROR = /(?:^|\s)(?:error: \S+\.lean:\d+:\d+:|\S+\.lean:\d+:\d+: error:)/;
function built(lake, target, cwd) {
  const r = leanContract.run(lake, ['build', target], cwd);
  if (r.status === 0) return 'clean';
  return r.output.split('\n').some((line) => SOURCE_ERROR.test(line)) ? 'error' : 'undecided';
}

function usage(message) {
  if (message) console.error(message);
  console.error('usage: node scripts/lean-mutants.js <SKILL.md> [--only <declaration>]');
  process.exit(2);
}

function parseArgs(argv) {
  const args = { skill: null, only: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--only') args.only = argv[++i] || usage('--only needs a declaration name');
    else if (argv[i].startsWith('-')) usage(`unknown option ${argv[i]}`);
    else if (args.skill) usage('one SKILL.md at a time');
    else args.skill = argv[i];
  }
  if (!args.skill) usage();
  return args;
}

// The Lake package without its generated contracts and build outputs, as the
// repository configures it; `relaxWarnings` relaxes it once the baseline holds.
function copyPackage(dest) {
  for (const file of ['lakefile.toml', 'lean-toolchain', 'lake-manifest.json']) {
    fs.copyFileSync(path.join(ROOT, file), path.join(dest, file));
  }
  fs.cpSync(path.join(ROOT, 'lean'), path.join(dest, 'lean'), {
    recursive: true,
    filter: (src) => path.relative(ROOT, src) !== leanContract.GENERATED_DIR,
  });
}

// After the baseline holds under the ordinary audit: every `warningAsError = true` — in
// `[leanOptions]` or an inline `leanOptions` table, with any spacing or trailing comment — becomes
// false, and the copy is read again to confirm none is left, since a mutant whose proof still holds
// but now warns would otherwise be counted killed.
function relaxWarnings(dest) {
  const lakefile = path.join(dest, 'lakefile.toml');
  const relaxed = fs.readFileSync(lakefile, 'utf8').replace(/\bwarningAsError(\s*=\s*)true\b/g, 'warningAsError$1false');
  fs.writeFileSync(lakefile, relaxed);
  if (/\bwarningAsError\s*=\s*(?!false\b)\S/.test(fs.readFileSync(lakefile, 'utf8'))) {
    throw new ToolError('The copy\'s lakefile.toml still sets warningAsError to something other than false, so a mutant that only warns would be counted killed');
  }
}

// Every enrolled block, as the lean-contract.js driver reads them, so the
// Theorems modules of other protocols resolve in the copy as well.
function allBlocks() {
  const registry = require(path.join(ROOT, 'scripts/load-protocols.js'));
  const listed = leanContract.enrollment(ROOT, registry, registry.discoverPlugins({ projectRoot: ROOT }));
  const relPaths = [...registry.protocolFiles({ projectRoot: ROOT }), ...listed.files];
  return leanContract.leanBlocksFrom(ROOT, relPaths);
}

const bytes = (text, index) => Buffer.byteLength(text.slice(0, index), 'utf8');

function splice(block, site) {
  const buf = Buffer.from(block, 'utf8');
  return Buffer.concat([buf.subarray(0, site.start), Buffer.from(site.replacement, 'utf8'), buf.subarray(site.stop)]).toString('utf8');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const relPath = path.relative(ROOT, path.resolve(args.skill));
  const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const block = leanContract.extractLeanBlock(content);
  if (block === null) usage(`${relPath} has no Lean Definition block`);
  const ns = leanContract.blockNamespace(block);
  // The SKILL.md line the block's first line sits on: sites report lines of the block.
  const firstLine = content.slice(0, content.indexOf(block)).split('\n').length;
  const ground = leanContract.groundSpan(block);
  if (!ns || !ground) usage(`${relPath} has no namespace or no GROUND section`);
  const canonicalTool = leanContract.canonicalToolGroundingText(fs.readFileSync(path.join(ROOT, leanContract.CANONICAL_TOOL_GROUNDING), 'utf8'));
  if (canonicalTool === null) usage(`${leanContract.CANONICAL_TOOL_GROUNDING} has no ToolGrounding text`);
  // The generator replaces the block's GROUND and TOOL GROUNDING copies with the canonical
  // modules, so a block whose copies differ would be read against primitives other than its own.
  const canonicalGround = leanContract.canonicalGroundText(fs.readFileSync(path.join(ROOT, leanContract.CANONICAL_GROUND), 'utf8'));
  if (canonicalGround === null) usage(`${leanContract.CANONICAL_GROUND} has no Ground text`);
  if (ground.text !== canonicalGround) usage(`${relPath}'s GROUND section differs from ${leanContract.CANONICAL_GROUND} — the built contract would read the canonical primitive, not the block's`);
  const toolCopy = leanContract.toolGroundingSpan(block, canonicalTool);
  if (toolCopy && !toolCopy.matches) usage(`${relPath}'s TOOL GROUNDING section does not open with the text of ${leanContract.CANONICAL_TOOL_GROUNDING} — the built contract would read the canonical vocabulary, not the block's`);

  const lake = leanContract.resolveLeanTool('lake', 'LAKE', ROOT);
  if (!lake) usage('No Lean toolchain reachable ($LAKE, PATH, ~/.elan/bin)');

  const started = Date.now();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-mutants-'));
  try {
    copyPackage(tmp);
    const blocks = allBlocks();
    const plan = leanContract.planContracts(tmp, blocks);
    if (!plan.units.some((u) => u.relPath === relPath)) throw new ToolError(`${relPath} is not an enrolled Lean block`, 2);
    leanContract.writeContracts(tmp, plan);

    // Lean's parser reads the block and its Theorems module before anything
    // elaborates them, as the static check does.
    const admitted = leanContract.syntaxVerdict(leanContract.syntax(tmp, [{ relPath, block }], lake, { textRoot: ROOT }));
    if (admitted.error) throw new ToolError(admitted.error);
    if (admitted.problems.length > 0) {
      throw new ToolError(`The syntax audit does not admit ${relPath} or its Theorems module, so nothing is built:\n${admitted.problems.slice(0, 5).map((p) => `${p.relPath}: ${p.message}`).join('\n')}`);
    }

    const theorems = `EpistemicProtocols.${ns}.Theorems`;
    const contract = `Contract.${ns}`;
    // The baseline is held to the ordinary audit — warnings as errors, and the audit's readout
    // for this unit clean — before warnings are relaxed for the mutants: a guarantee still proved
    // by `sorry` would otherwise build and let every mutant read as surviving it.
    const baseline = leanContract.run(lake, ['build', '--wfail', theorems, 'EpistemicProtocols.Ground.Theorems', 'EpistemicProtocols.ToolGrounding.Theorems'], tmp);
    if (baseline.status !== 0) {
      throw new ToolError(`The unmutated contract does not build in the copy with warnings as errors:\n${leanContract.diagnostics(baseline.output).slice(0, 5).join('\n') || baseline.output.slice(-2000)}`);
    }
    const lint = leanContract.run(lake, ['lint', '--', ns], tmp);
    const readout = /^AUDIT (\[.*\])$/m.exec(lint.output);
    let report = null;
    try { report = readout && JSON.parse(readout[1]).find((r) => r.ns === ns); } catch { report = null; }
    if (!report) throw new ToolError(`The audit printed no readout for ${ns} on the unmutated contract:\n${lint.output.slice(-2000)}`);
    if (report.problems.length > 0) {
      throw new ToolError(`The unmutated contract does not pass the audit, so no mutant is read against it:\n${report.problems.slice(0, 5).join('\n')}`);
    }
    relaxWarnings(tmp);

    const blockFile = path.join(tmp, 'Block.lean');
    fs.writeFileSync(blockFile, block);
    const found = leanContract.run(lake, ['exe', 'mutation-sites', blockFile], tmp);
    const line = /^SITES (\[.*\])$/m.exec(found.output);
    if (found.status !== 0 || !line) {
      throw new ToolError(`mutation-sites failed: ${found.output.slice(-2000)}`);
    }
    const groundRange = [bytes(block, ground.start), bytes(block, ground.end)];
    const tool = leanContract.toolGroundingSpan(block, canonicalTool);
    const toolRange = tool && tool.matches ? [bytes(block, tool.start), bytes(block, tool.end)] : null;
    const authoredSites = JSON.parse(line[1]).filter((s) => !(s.start >= groundRange[0] && s.start < groundRange[1])
      && !(toolRange && s.start >= toolRange[0] && s.start < toolRange[1]));
    if (args.only && !authoredSites.some((s) => s.decl === args.only)) {
      const named = [...new Set(authoredSites.map((s) => s.decl))];
      throw new ToolError(`--only ${args.only}: no mutation site in a declaration of that name — the declarations with sites are ${named.join(', ') || 'none'}`, 2);
    }
    const sites = authoredSites.filter((s) => !args.only || s.decl === args.only);

    const results = [];
    for (const site of sites) {
      const mutant = leanContract.planContracts(tmp, [{ relPath, block: splice(block, site) }]);
      if (mutant.files.length !== 1) {
        results.push({ ...site, line: firstLine + site.line - 1, outcome: 'stillborn' });
        continue;
      }
      fs.writeFileSync(path.join(tmp, mutant.files[0].path), mutant.files[0].text);
      const contractBuild = built(lake, contract, tmp);
      const outcome = contractBuild === 'error' ? 'stillborn'
        : contractBuild === 'undecided' ? 'inconclusive'
        : { clean: 'survived', error: 'killed', undecided: 'inconclusive' }[built(lake, theorems, tmp)];
      results.push({ ...site, line: firstLine + site.line - 1, outcome });
      process.stderr.write(`${outcome.padEnd(9)} ${site.decl}:${firstLine + site.line - 1} ${site.label}\n`);
    }

    const count = (o) => results.filter((r) => r.outcome === o).length;
    const show = (s) => JSON.stringify(s.length > 60 ? `${s.slice(0, 57)}...` : s);
    console.log(`Mutation readout — ${relPath} (namespace ${ns}${args.only ? `, only ${args.only}` : ''})`);
    console.log(`${results.length} mutant(s): ${count('killed')} killed by ${theorems}, ${count('survived')} survived, ${count('stillborn')} stillborn (the contract itself does not build), ${count('inconclusive')} inconclusive (a build stopped without an error)`);
    const decls = [...new Set(results.map((r) => r.decl))];
    for (const decl of decls) {
      const own = results.filter((r) => r.decl === decl);
      const survived = own.filter((r) => r.outcome === 'survived');
      console.log(`\n${decl}: ${own.length} mutant(s), ${survived.length} survived`);
      for (const r of survived) console.log(`  survived  line ${r.line}  ${r.label}: ${show(r.original)} → ${show(r.replacement)}`);
    }
    console.log(`\n${Math.round((Date.now() - started) / 1000)}s`);
    if (count('inconclusive') > 0) {
      const undecided = results.filter((r) => r.outcome === 'inconclusive').map((r) => `${r.decl}:${r.line} ${r.label}`);
      throw new ToolError(`${undecided.length} mutant(s) inconclusive — a build stopped without an error Lean reported, so the readout does not say whether a guarantee notices them: ${undecided.join(', ')}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

try {
  main();
} catch (e) {
  if (!(e instanceof ToolError)) throw e;
  console.error(e.message);
  process.exitCode = e.code;
}

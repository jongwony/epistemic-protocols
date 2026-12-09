/**
 * Lean bridge layer: the text that hands an enrolled Definition block to Lean,
 * and the check that runs Lean on it. Extraction of the block and its section
 * markers from Markdown, enrollment of each block as a `Contract.<NS>` module,
 * and `lean-definition`, whose stages and their order are
 * `checkLeanDefinition` below.
 */

const fs = require('fs');
const path = require('path');
const leanContract = require('./lean-contract');

// A Definition block is authored in one of two notations: the DSL (a bare
// ``` fence) or Lean 4 (a ```lean fence, see docs/formal-blocks.md). Both
// carry the same section markers; in Lean the marker opens a module doc
// comment (`/-! ── NAME ──`), optionally closed on the same line (` -/`).
// A bare `-/` line only closes such a comment and is not section content.
const SECTION_HEADER = /^(?:\/-!\s*)?── ([^\n]+?) ──(?:\s*-\/)?$/;

function sectionHeaderName(trimmedLine) {
  const m = SECTION_HEADER.exec(trimmedLine);
  return m ? m[1] : null;
}

function collectSection(lines, start) {
  const collected = [];
  for (let j = start; j < lines.length; j++) {
    const trimmed = lines[j].trim();
    if (trimmed === '```' || sectionHeaderName(trimmed) !== null) break;
    if (trimmed === '-/') continue;
    collected.push(lines[j]);
  }
  return collected.join('\n').replace(/^\n+|\n+$/g, '');
}

function extractFormalSection(content, sectionName) {
  const lines = content.split('\n');
  const at = lines.findIndex(line => sectionHeaderName(line.trim()) === sectionName);
  return at === -1 ? '' : collectSection(lines, at + 1);
}

// True when the Definition block is authored in Lean 4 notation.
function isLeanDefinition(content) {
  return /^## Definition$(?:(?!^```)[\s\S])*?^```lean$/m.test(content);
}

// The Lean Definition block's source, without its fence.
function extractLeanDefinition(content) {
  const m = /^```lean\n([\s\S]*?)^```$/m.exec(content);
  return m ? m[1] : null;
}

// Lean source with comments removed, for token-level predicates that must not
// read doc prose (a doc comment may name `sorry` or `axiom` as words).
function stripLeanComments(source) {
  // Whether the scan is inside an identifier, as Lean's tokenizer reads one: it
  // starts at a letter or `_` (not λ, Π, Σ) and goes on through letters,
  // digits, subscripts, `_`, `'`, `!` and `?`. Inside one a quote is a prime;
  // anywhere else it may open a char literal.
  const identStart = /[\p{L}_]/u;
  const identRest = /[\p{L}\p{N}_'!?₀-ₜᵢ-ᵪⱼ]/u;
  let ident = false;
  let out = '';
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    // A comment separates the tokens on either side of it, as it does for Lean.
    if (source.startsWith('/-', i)) { if (depth === 0) out += ' '; depth++; i++; ident = false; continue; }
    if (depth > 0 && source.startsWith('-/', i)) { depth--; i++; continue; }
    if (depth > 0) { if (source[i] === '\n') out += '\n'; continue; }
    if (source.startsWith('--', i)) {
      const nl = source.indexOf('\n', i);
      if (nl === -1) break;
      i = nl - 1;
      ident = false;
      continue;
    }
    // A char literal ('"', '\'', '\n') is one token: its quote opens no string.
    if (source[i] === "'" && !ident) {
      const char = /^'(?:\\(?:[\\'"ntr]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4})|[^'\\\n])'/u.exec(source.slice(i, i + 8));
      if (char) {
        out += "' '";
        i += char[0].length - 1;
        continue;
      }
    }
    if (source[i] === '"') {
      let end = i + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      out += '""';
      i = end;
      ident = false;
      continue;
    }
    const c = source[i];
    ident = ident ? identRest.test(c) || c === '.' : identStart.test(c) && !'λΠΣ'.includes(c);
    out += c;
  }
  return out;
}

// ============================================================
// Check: Lean Definition
// ============================================================
// A Definition block authored in Lean 4 is a contract only if it elaborates:
// a reference that does not resolve or a type that does not check is a defect
// the DSL could not surface. Elaboration runs with the core Lean toolchain (no
// Std, no Mathlib) when `lean` and `lake` are reachable — `$LEAN`/`$LAKE`,
// PATH, or `~/.elan/bin`. With no toolchain the elaboration verdict is
// reported as not obtained (warn), never as passed.
//
// A theorem is verification, not contract: the block states none, and each
// contract's guarantees are stated and proved together in
// `lean/EpistemicProtocols/<NS>/Theorems.lean`. The judgment is Lean's: the
// checked-in audit (`lean/Audit/`, run as `lake lint` through
// lean-contract.js's one driver) reads declaration ownership, kind, doc
// strings, guarantees, `Nonempty` witnesses and transitive axioms from the
// elaborated environment, and judges TOOL GROUNDING there too: `Op`, a
// `grounding` over the shared annotation type, an interaction-kind `.converge`,
// descriptions that leave the realization to the kind, and every `dispatch`
// operation wired into the contract. This check orchestrates it and keeps what
// is text: extracting the block from Markdown, comparing each block's shared
// sections — GROUND and the vocabulary opening TOOL GROUNDING — against their
// canonical files, the repository inventory under `lean/`, and a token
// preflight over the Lean sources that a cheap scan catches before any build.
// With a toolchain, Lean's parser reads each block and the Theorems and shared
// modules before anything is elaborated (`lake exe syntax-audit`,
// `lean/Audit/Syntax.lean`), and after the build Lean's kernel replays those
// modules (`lake exe kernel-replay`).


// Commands and options that can close a goal, add an assumption, or skip the
// kernel without a declaration the audit would see. A preflight that runs with
// no toolchain: with one, Lean's own parser (the syntax audit) is the authority
// for what the text contains, the audit's axiom and escape readout for what
// reaches the environment, and the kernel replay for what was checked.
const LEAN_FORBIDDEN = [
  [/(?<![\w'.])sorry(?![\w'])/, '`sorry`'],
  [/(?<![\w'.])admit(?![\w'])/, '`admit`'],
  [/(?<![\w'.])sorryAx(?![\w'])/, '`sorryAx`'],
  [/(?<![\w'.])native_decide(?![\w'])/, '`native_decide`'],
  [/(?<![\w'.])implemented_by(?![\w'])/, '`implemented_by`'],
  [/(?<![\w'.])extern(?![\w'])/, '`extern`'],
  [/(?<![\w'.])unsafe(?![\w'])/, '`unsafe`'],
  [/(?<![\w'.])set_option(?![\w'])/, '`set_option`'],
  [/(?<![\w'.])debug\./, 'a `debug.` option'],
  [/#(?:exit|eval|print|reduce)\b/, 'a `#` command'],
  [/(?<![\w'.])(?:run_cmd|run_elab|run_meta|macro_rules|macro|elab_rules|elab|syntax|initialize|builtin_initialize)(?![\w'])/, 'a metaprogramming command'],
];

function leanLint(label, source) {
  const code = stripLeanComments(source);
  const problems = [];
  for (const [pattern, what] of LEAN_FORBIDDEN) {
    if (pattern.test(code)) problems.push(`${label} uses ${what} — a guarantee is proved in core Lean with nothing switched off`);
  }
  return problems;
}

// A Theorems module opens with `module` and imports only what
// `theoremsImportsAllowed` (lean-contract.js) admits. This is the text
// preflight's reading of the imports, which runs with no toolchain; with one,
// the syntax audit's parsed header is the reading that counts.
function leanTheoremsImports(label, source, ns) {
  const allowed = leanContract.theoremsImportsAllowed(ns);
  const problems = [];
  const code = stripLeanComments(source);
  if ((code.split('\n').find(line => line.trim() !== '') || '').trim() !== 'module') {
    problems.push(`${label} does not open with \`module\` — its proofs stay private only under the module system`);
  }
  for (const m of code.matchAll(/^\s*(?:public\s+|meta\s+)*import\s+(?:all\s+)?([\w.]+)/gm)) {
    if (!allowed.has(m[1])) problems.push(`${label} imports \`${m[1]}\` — a Theorems module imports only ${[...allowed].join(', ')}`);
  }
  return problems;
}


function checkLeanDefinition(ctx) {
  const { projectRoot, results, protocolInputs, records, LEAN_CONTRACT_UTILITIES, LEAN_CONTRACT_CONTRIBUTOR_SKILLS, CANONICAL_PROTOCOL_SET } = ctx;
  const CHECK = 'lean-definition';
  const fail = (file, message) => results.fail.push({ check: CHECK, file, message });
  const canonical = (rel, extract) => {
    const full = path.join(projectRoot, rel);
    return fs.existsSync(full) ? extract(fs.readFileSync(full, 'utf8')) : null;
  };
  const canonicalGround = canonical(leanContract.CANONICAL_GROUND, leanContract.canonicalGroundText);
  // With a toolchain, Lean's parser is the authority for what a Lean source
  // contains (decision D7): the syntax audit reads each Theorems header and
  // every command, modifier and term, and the build (warnings as errors) and
  // the audit's axiom readout see what reaches the environment. The text
  // preflight — the token scan and the header test — runs only where no
  // toolchain is reachable.
  const parserReads = Boolean(leanContract.resolveLeanTool('lean', 'LEAN', projectRoot) && leanContract.resolveLeanTool('lake', 'LAKE', projectRoot));
  const tokenPreflight = (label, text) => (parserReads ? [] : leanLint(label, text));
  const headerPreflight = (rel, text, ns) => (parserReads ? [] : leanTheoremsImports(rel, text, ns));
  const canonicalTool = canonical(leanContract.CANONICAL_TOOL_GROUNDING, leanContract.canonicalToolGroundingText);
  // The shared sections: each canonical module and the Theorems module proving its guarantees.
  const SHARED = [
    { ns: 'Ground', module: leanContract.CANONICAL_GROUND, theorems: leanContract.GROUND_THEOREMS },
    { ns: 'ToolGrounding', module: leanContract.CANONICAL_TOOL_GROUNDING, theorems: leanContract.TOOL_GROUNDING_THEOREMS },
  ];
  const blocks = [];
  const failedFiles = new Set();
  const namespaces = new Map();

  // Enrollment: every canonical protocol, every utility listed in
  // LEAN_CONTRACT_UTILITIES, and every contributor skill listed in
  // LEAN_CONTRACT_CONTRIBUTOR_SKILLS hands its Definition block to Lean under
  // the same rules. A protocol with no SKILL.md, an enrolled file with no
  // `## Definition` heading followed by a ```lean fence, a list entry that
  // cannot be enrolled, and a utility or contributor Lean block its list leaves
  // out each fail here rather than dropping out of what gets elaborated and
  // audited. The listed entries come through the one enrollment result the
  // standalone command reads.
  const listed = leanContract.enrollment(projectRoot, { LEAN_CONTRACT_UTILITIES, LEAN_CONTRACT_CONTRIBUTOR_SKILLS, CANONICAL_PROTOCOL_SET }, records);
  for (const { relPath, reason } of listed.problems) fail(relPath, `Not enrolled in the Lean path: ${reason}`);
  for (const relPath of [...protocolInputs(CHECK), ...listed.files]) {
    const content = fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
    if (!isLeanDefinition(content)) {
      fail(relPath, 'Definition block is not a ```lean fence — every canonical protocol, every utility listed in LEAN_CONTRACT_UTILITIES and every contributor skill listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS hands its contract to Lean, and a block outside it is neither elaborated nor audited');
      failedFiles.add(relPath);
      continue;
    }

    const source = extractLeanDefinition(content);
    if (source === null) {
      fail(relPath, 'Definition opens a ```lean fence that never closes');
      continue;
    }
    const problems = tokenPreflight('Lean Definition block', source);
    const ns = leanContract.blockNamespace(source);
    const ground = leanContract.groundSpan(source);
    if (!ns) problems.push('Lean Definition block opens no `namespace`');
    else if (namespaces.has(ns)) problems.push(`Lean Definition block reuses namespace ${ns} of ${namespaces.get(ns)}`);
    if (!ground) problems.push('Lean Definition block has no `── GROUND ──` section followed by `── TYPES ──`');
    else if (ns && source.indexOf(`namespace ${ns}`) > ground.start) problems.push('Lean Definition block opens its namespace after GROUND');
    else if (canonicalGround === null) problems.push(`${leanContract.CANONICAL_GROUND} is missing or has no \`namespace Ground\` … \`end Ground\` text`);
    else if (ground.text !== canonicalGround) problems.push(`GROUND section differs from ${leanContract.CANONICAL_GROUND} — the session primitive is one text across Lean blocks`);
    // The vocabulary is compared where the section exists; a block without one
    // grounds no operation, which the audit reports from the environment.
    if (canonicalTool === null) problems.push(`${leanContract.CANONICAL_TOOL_GROUNDING} is missing or has no \`namespace ToolGrounding\` … \`end ToolGrounding\` text`);
    else {
      const tool = leanContract.toolGroundingSpan(source, canonicalTool);
      if (tool && !tool.matches) problems.push(`TOOL GROUNDING section does not open with the text of ${leanContract.CANONICAL_TOOL_GROUNDING} — the annotation vocabulary and the realization of each interaction kind are one text across Lean blocks`);
      else if (tool && ground && tool.start < ground.end) problems.push('Lean Definition block opens TOOL GROUNDING before GROUND');
    }
    // The block states no theorem, GROUND included: nothing reads a statement there.
    {
      const stated = leanContract.docTheoremNames(source);
      for (const name of stated) {
        problems.push(`Lean Definition block states \`theorem ${name}\` in a doc comment — no audit reads a statement there; state and prove it in ${ns ? leanContract.theoremsModulePath(ns) : 'the protocol\'s Theorems.lean'}`);
      }
    }

    let theoremsRel = null;
    if (ns) {
      namespaces.set(ns, relPath);
      theoremsRel = leanContract.theoremsModulePath(ns);
      const theoremsFull = path.join(projectRoot, theoremsRel);
      if (fs.existsSync(theoremsFull)) {
        const text = fs.readFileSync(theoremsFull, 'utf8');
        const own = [...tokenPreflight(theoremsRel, text), ...headerPreflight(theoremsRel, text, ns)];
        for (const message of own) fail(theoremsRel, message);
        if (own.length > 0) problems.push(`${theoremsRel} does not pass the Lean preflight`);
      } else {
        problems.push(`${theoremsRel} does not exist — a contract's guarantees are stated and proved there, with a \`Nonempty\` witness for each judgment`);
      }
    }
    for (const message of problems) fail(relPath, message);
    if (problems.length > 0) failedFiles.add(relPath);
    blocks.push({ relPath, block: source, theoremsRel });
  }

  for (const { ns, module, theorems } of SHARED) {
    for (const rel of [module, theorems]) {
      const full = path.join(projectRoot, rel);
      if (!fs.existsSync(full)) {
        fail(rel, `Canonical ${ns} file is missing`); failedFiles.add(rel);
        continue;
      }
      const text = fs.readFileSync(full, 'utf8');
      const problems = tokenPreflight(rel, text);
      if (rel === theorems) problems.push(...headerPreflight(rel, text, ns));
      for (const message of problems) fail(rel, message);
      if (problems.length > 0) failedFiles.add(rel);
    }
  }

  // A Lean source the package does not account for, or a symbolic link Lake
  // would follow, is read by no audit; nothing is built while one exists.
  const unaccounted = leanContract.unaccountedLean(projectRoot, blocks);
  for (const { relPath, reason } of unaccounted) fail(relPath, leanContract.UNACCOUNTED_MESSAGE[reason]);
  // A build option in lakefile.toml can change what Lean reads a source as
  // while every audit still passes; nothing is built while one is there.
  const lakefile = leanContract.lakefileProblems(projectRoot);
  for (const { relPath, message } of lakefile) fail(relPath, message);

  if (blocks.length === 0 || unaccounted.length > 0 || lakefile.length > 0) return;
  const lean = leanContract.resolveLeanTool('lean', 'LEAN', projectRoot);
  const lake = lean && leanContract.resolveLeanTool('lake', 'LAKE', projectRoot);
  if (!lean || !lake) {
    for (const { relPath } of blocks) {
      if (!failedFiles.has(relPath)) {
        results.warn.push({ check: CHECK, file: relPath, message: 'No Lean toolchain reachable ($LEAN/$LAKE, PATH, ~/.elan/bin) — elaboration not run for this Lean Definition block' });
      }
    }
    return;
  }

  // Before anything is elaborated, Lean's own parser reads every block, every
  // Theorems module and the shared modules against core Lean's tables (the
  // syntax audit, `lean/Audit/Syntax.lean`). A block it does not admit is not
  // elaborated; a Theorems or shared module it does not admit stops the build,
  // which would elaborate it.
  const parsed = leanContract.syntax(projectRoot, blocks, lake);
  const syntaxVerdict = leanContract.syntaxVerdict(parsed);
  if (syntaxVerdict.error) {
    fail('lean/Audit/Syntax.lean', syntaxVerdict.error);
    return;
  }
  let unparsedModule = false;
  const owners = new Map();
  for (const { relPath, of, message, module } of syntaxVerdict.problems) {
    fail(relPath, message);
    failedFiles.add(relPath);
    if (of) owners.set(`${of}\0${relPath}`, { of, relPath });
    if (module) unparsedModule = true;
  }
  for (const { of, relPath } of owners.values()) {
    fail(of, `${relPath} does not pass the syntax audit`);
    failedFiles.add(of);
  }
  if (unparsedModule) return;

  // The runtime surface: each block elaborates standalone, as a reader loads it.
  for (const { relPath, block } of blocks) {
    if (failedFiles.has(relPath)) continue;
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lean-definition-'));
    const file = path.join(dir, 'Definition.lean');
    fs.writeFileSync(file, block);
    try {
      const run = leanContract.run(lean, [file], projectRoot);
      const diagnostics = leanContract.diagnostics(run.output);
      if (run.status !== 0 || diagnostics.length > 0) {
        fail(relPath, `Lean Definition block does not elaborate cleanly: ${diagnostics.slice(0, 3).join(' | ').replaceAll(dir, '') || `exit ${run.status}`}`);
        failedFiles.add(relPath);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // The package, through the one driver: generated contracts, GROUND, and every
  // Theorems module built with warnings as errors, then the Lean audit.
  const ready = blocks.filter(b => !failedFiles.has(b.relPath));
  const result = leanContract.check(projectRoot, ready, lake, { syntaxAudited: true, inventoried: true });
  const shared = new Set(SHARED.map(({ ns }) => ns));
  const units = [...SHARED.map(({ ns, module }) => ({ relPath: module, ns })), ...result.plan.units];
  if (result.build.status !== 0 || result.build.diagnostics.length > 0) {
    const attributed = new Set();
    for (const { relPath, ns } of units) {
      const own = result.build.diagnostics.filter(line => shared.has(ns)
        ? line.includes(`EpistemicProtocols/${ns}.lean`) || line.includes(`EpistemicProtocols/${ns}/`)
        : line.includes(`Contract/${ns}.lean`) || line.includes(`EpistemicProtocols/${ns}/`));
      if (own.length === 0) continue;
      own.forEach(line => attributed.add(line));
      fail(relPath, `Lean package does not build cleanly: ${own.slice(0, 3).join(' | ')}`);
    }
    if (attributed.size === 0) {
      fail('lakefile.toml', `Lean package does not build cleanly: ${result.build.diagnostics.slice(0, 3).join(' | ') || `exit ${result.build.status}`}`);
    }
    return;
  }
  if (result.auditError) {
    fail('lean/Audit/Main.lean', `The Lean audit (\`lake lint\`) printed an unreadable readout: ${result.auditError}`);
    return;
  }
  if (!result.audit) {
    fail('lean/Audit/Main.lean', `The Lean audit (\`lake lint\`) printed no readout: ${leanContract.diagnostics(result.lint.output).slice(0, 3).join(' | ') || result.lint.output.trim().split('\n').slice(-3).join(' | ') || `exit ${result.lint.status}`}`);
    return;
  }

  // The audit's verdict is its exit status as well as its readout: it exits 1
  // exactly when a report carries a problem, so a status that disagrees with
  // the readout means the readout is not the whole verdict.
  const reports = new Map(result.audit.map(r => [r.ns, r]));
  const passes = [];
  let problemCount = 0;
  for (const { relPath, ns } of units) {
    const report = reports.get(ns);
    if (!report) {
      fail(relPath, `The Lean audit returned no report for ${ns}`);
      problemCount++;
      continue;
    }
    const problems = [...report.problems];
    if (problems.length > 0) {
      for (const message of problems) fail(relPath, message);
      problemCount += problems.length;
      continue;
    }
    const block = blocks.find(b => b.relPath === relPath);
    passes.push({
      check: CHECK,
      file: relPath,
      message: shared.has(ns)
        ? `Canonical ${ns} passes the syntax audit and elaborates, and ${SHARED.find(s => s.ns === ns).theorems} proves its ${report.guarantees.length} guarantee(s); the Lean audit finds no project axiom, and Lean's kernel replays both modules`
        : `Lean Definition block passes the syntax audit and elaborates standalone, and ${block.theoremsRel} proves ${report.guarantees.length} guarantee(s)${report.helpers.length > 0 ? ` with ${report.helpers.length} private helper(s)` : ''}; the Lean audit admits only propext, Classical.choice, Quot.sound and ${report.judgments.length} documented judgment(s), each inhabited by a witness that assumes nothing, and grounds every operation in the shared TOOL GROUNDING vocabulary; Lean's kernel replays the contract and its Theorems module`,
    });
  }
  if (result.lint.status !== 0 && problemCount === 0) {
    fail('lean/Audit/Main.lean', `The Lean audit (\`lake lint\`) exited with status ${result.lint.status} though its readout lists no problem — no unit passes on a readout its own exit status contradicts`);
    return;
  }
  if (result.lint.status === 0 && problemCount > 0) {
    fail('lean/Audit/Main.lean', `The Lean audit (\`lake lint\`) exited with status 0 though its readout lists ${problemCount} problem(s)`);
  }

  // Lean's kernel replays every built declaration (`lake exe kernel-replay`). The build
  // admitted what it rejects only if a check was switched off where the module
  // was built — an option set outside the Lean source, such as
  // `-Ddebug.skipKernelTC` in lakefile.toml — or the environment was altered.
  // A unit passes only on a readout that names every module it was asked to
  // replay; a readout missing, or one naming fewer, vouches for nothing.
  const replay = result.replay.findings;
  if (replay.error) {
    fail('lean/Audit/Replay.lean', replay.error);
    return;
  }
  if (replay.rejected) {
    const { module, declaration, duplicate, excerpt } = replay.rejected;
    const owner = module && units.find(({ ns }) => shared.has(ns)
      ? module === `EpistemicProtocols.${ns}` || module === `EpistemicProtocols.${ns}.Theorems`
      : module === `Contract.${ns}` || module === `EpistemicProtocols.${ns}.Theorems`);
    const where = owner ? owner.relPath : 'lakefile.toml';
    if (duplicate) {
      fail(where, `The kernel replay (\`lake exe kernel-replay\`) cannot vouch for \`${module}\`: ${excerpt} — rename the declaration so each built module's declarations reach the kernel`);
    } else {
      fail(where, `Lean's kernel rejects ${module ? `\`${module}\`` : 'a built module'} when it replays the built declarations (\`lake exe kernel-replay\`)${declaration ? ` at \`${declaration}\`` : ''}: ${excerpt} — the build admitted a declaration the kernel does not, so a check was switched off where it was built (an option set outside the Lean source, such as \`-Ddebug.skipKernelTC\` in lakefile.toml), a part of the build is missing, or the environment was altered`);
    }
    // The replay stops at the first declaration it cannot vouch for, so no
    // unit's replay is vouched for and none passes.
    return;
  }
  results.pass.push(...passes);
}

module.exports = {
  CHECKS: [checkLeanDefinition],
  checkLeanDefinition,
  extractFormalSection,
  extractLeanDefinition,
  isLeanDefinition,
  stripLeanComments,
};

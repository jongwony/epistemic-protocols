#!/usr/bin/env node
/**
 * Known-pass / known-fail proof for the static checks, grouped by the layer
 * file each check lives in. Each rule is shown rejecting a mutated copy of the
 * tree (or a throwaway fixture), never the live tree.
 *
 *   lean-bridge.js         lean-definition reaches every canonical protocol,
 *                          whose Definition block is Lean 4, every utility
 *                          LEAN_CONTRACT_UTILITIES lists, and every contributor
 *                          skill LEAN_CONTRACT_CONTRIBUTOR_SKILLS lists; each
 *                          rule it holds rejects its counterexample
 *   artifact-sync.js       version-staleness measures a change from its base;
 *                          structure holds the section schema and MORPHISM
 *                          anatomy; cross-ref-scan holds the Type signature
 *                          against the MORPHISM
 *   prose-surface.js       artifact-self-containment's path rules fire on a
 *                          backticked path
 *
 * A missing required input fails under every check that requires it; that
 * group mutates the tree once and reads every layer's verdict.
 *
 * Run: node --test scripts/static-checks/static-checks.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '../..');
const checkerRelative = 'scripts/static-checks/static-checks.js';
const require = createRequire(import.meta.url);
const { LEAN_CONTRACT_UTILITIES, LEAN_CONTRACT_CONTRIBUTOR_SKILLS, protocolFiles } = require(path.join(projectRoot, 'scripts/load-protocols.js'));

// Runs the verifier at `checker` (the one inside `root` by default) over `root`.
function run(root, { checker = path.join(root, checkerRelative), env = process.env } = {}) {
  try {
    return JSON.parse(execFileSync('node', [checker, root], {
      encoding: 'utf-8',
      maxBuffer: 1 << 28,
      env
    }));
  } catch (error) {
    assert.equal(error.status, 1, `verifier failed without a check verdict: ${error.stderr}`);
    return JSON.parse(error.stdout);
  }
}

function copyWorkingTree() {
  const root = mkdtempSync(path.join(tmpdir(), 'lean-definition-'));
  cpSync(projectRoot, root, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(projectRoot, source);
      return relative !== '.git'
        && !relative.startsWith(`.git${path.sep}`)
        && relative !== 'node_modules'
        && !relative.startsWith(`node_modules${path.sep}`)
        && relative !== '.claude/worktrees'
        && !relative.startsWith(`.claude${path.sep}worktrees${path.sep}`);
    }
  });
  return root;
}

const clean = run(projectRoot);
const LEAN = 'lean-definition';
const leanVerdicts = [...clean.pass, ...clean.warn].filter((result) => result.check === LEAN);
const leanFailures = clean.fail.filter((result) => result.check === LEAN);

function isLeanProtocol(file) {
  return /^## Definition$(?:(?!^```)[\s\S])*?^```lean$/m.test(readFileSync(path.join(projectRoot, file), 'utf-8'));
}

const leanFiles = protocolFiles({ projectRoot }).filter(isLeanProtocol).sort();
const enrolledLeanFiles = [...leanFiles, ...[...LEAN_CONTRACT_UTILITIES, ...LEAN_CONTRACT_CONTRIBUTOR_SKILLS].map((dir) => `${dir}/SKILL.md`)].sort();
const target = leanFiles[0];
const elaborated = clean.pass.some((r) => r.check === LEAN && r.file === target);

// An environment in which no Lean toolchain resolves (no $LEAN/$LAKE, no elan
// on PATH, a home without ~/.elan): the text preflight is what reads the
// sources there (decision D7).
const noToolchain = {
  ...process.env,
  HOME: mkdtempSync(path.join(tmpdir(), 'no-toolchain-')),
  PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
  LEAN: '',
  LAKE: '',
};

// One copy of the tree per mutation group; `mutate` rewrites a file relative
// to the copy and `failures` reruns the verifier there; `bare` reruns it with
// no toolchain reachable.
function withCopy(body) {
  const root = copyWorkingTree();
  const originals = new Map();
  const file = (relative) => path.join(root, relative);
  const read = (relative) => readFileSync(file(relative), 'utf-8');
  const write = (relative, text) => {
    if (!originals.has(relative)) originals.set(relative, existsSync(file(relative)) ? read(relative) : null);
    mkdirSync(path.dirname(file(relative)), { recursive: true });
    writeFileSync(file(relative), text);
  };
  const remove = (relative) => {
    if (!originals.has(relative)) originals.set(relative, read(relative));
    rmSync(file(relative), { force: true });
  };
  const restore = () => {
    for (const [relative, text] of originals) {
      if (text === null) rmSync(file(relative), { force: true });
      else writeFileSync(file(relative), text);
    }
    originals.clear();
  };
  const failures = () => run(root).fail.filter((r) => r.check === LEAN).map((r) => r.message);
  const bare = () => run(root, { env: noToolchain }).fail.filter((r) => r.check === LEAN).map((r) => r.message);
  try {
    body({ root, read, write, remove, restore, failures, bare, verdict: () => run(root) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const skill = readFileSync(path.join(projectRoot, target), 'utf-8');
const fence = skill.indexOf('```lean\n') + '```lean\n'.length;
const close = skill.indexOf('\n```', fence);
const block = skill.slice(fence, close);
const withBlock = (body) => skill.slice(0, fence) + body + skill.slice(close);
const ns = /^namespace (\w+)/m.exec(block)[1];
const theoremsRelative = `lean/EpistemicProtocols/${ns}/Theorems.lean`;
const theorems = readFileSync(path.join(projectRoot, theoremsRelative), 'utf-8');
const endNs = theorems.lastIndexOf(`\nend ${ns}`);
const beforeEnd = (text) => `${theorems.slice(0, endNs)}\n${text}\n${theorems.slice(endNs)}`;
const expectSome = (messages, needle) => assert.ok(messages.some((m) => m.includes(needle)), `expected "${needle}" in:\n${messages.join('\n')}`);

// A utility plugin for enrollment fixtures: `enrolled` carries the target's
// Lean block under its own namespace, `blockless` a bare ``` block,
// `unlisted` a Lean block of yet another namespace, and `unclosed` a ```lean
// fence that never closes. `listUtilities` rewrites a tree's registry to
// enroll the utilities the live registry lists plus `dirs`.
const UTILITY = 'fixture-utility';
const UTILITY_NS = 'FixtureUtility';
const utilitySkill = (name) => `${UTILITY}/skills/${name}`;
const renameNs = (text, to) => text.replace(new RegExp(`\\b${ns}\\b`, 'g'), to);
const utilityManifest = `${JSON.stringify({ name: UTILITY, version: '0.0.1', description: 'A fixture utility.' }, null, 2)}\n`;
const utilityFiles = {
  [`${UTILITY}/.claude-plugin/plugin.json`]: utilityManifest,
  [`${UTILITY}/.codex-plugin/plugin.json`]: utilityManifest,
  [`${utilitySkill('enrolled')}/SKILL.md`]: withBlock(renameNs(block, UTILITY_NS)),
  [`${utilitySkill('blockless')}/SKILL.md`]: '---\nname: blockless\ndescription: A fixture utility.\n---\n\n## Definition\n\n```\nFLOW: none\n```\n',
  [`${utilitySkill('unlisted')}/SKILL.md`]: withBlock(renameNs(block, `${UTILITY_NS}Unlisted`)),
  [`${utilitySkill('unclosed')}/SKILL.md`]: `---\nname: unclosed\ndescription: A fixture utility.\n---\n\n## Definition\n\n\`\`\`lean\nnamespace ${UTILITY_NS}Unclosed\n`,
};
const REGISTRY = 'scripts/load-protocols.js';
const LIST_DECLARATION = /^const LEAN_CONTRACT_UTILITIES = Object\.freeze\(\[[^\]]*\]\);$/m;
const listUtilities = (registry, dirs) => {
  assert.equal((registry.match(new RegExp(LIST_DECLARATION.source, 'gm')) || []).length, 1, `precondition: ${REGISTRY} declares LEAN_CONTRACT_UTILITIES once`);
  return registry.replace(LIST_DECLARATION, () => `const LEAN_CONTRACT_UTILITIES = Object.freeze(${JSON.stringify([...LEAN_CONTRACT_UTILITIES, ...dirs])});`);
};
// Contributor skills for enrollment fixtures, under `.claude/skills/`, where no
// plugin carries them: `enrolled` carries the target's Lean block under its
// own namespace, `headless` a ```lean fence under no `## Definition` heading,
// `blockless` a bare ``` block, `unlisted` a Lean block of yet another
// namespace, and `unclosed` a ```lean fence that never closes.
// `listContributors` rewrites a tree's registry to enroll the contributor
// skills the live registry lists plus `dirs`.
const CONTRIBUTOR_NS = 'FixtureContributor';
const contributorSkill = (name) => `.claude/skills/fixture-${name}`;
const contributorHead = (name) => `---\nname: fixture-${name}\ndescription: A fixture contributor skill.\n---\n\n`;
const contributorFiles = {
  [`${contributorSkill('enrolled')}/SKILL.md`]: withBlock(renameNs(block, CONTRIBUTOR_NS)),
  [`${contributorSkill('headless')}/SKILL.md`]: `${contributorHead('headless')}\`\`\`lean\nnamespace ${CONTRIBUTOR_NS}Headless\nend ${CONTRIBUTOR_NS}Headless\n\`\`\`\n`,
  [`${contributorSkill('blockless')}/SKILL.md`]: `${contributorHead('blockless')}## Definition\n\n\`\`\`\nFLOW: none\n\`\`\`\n`,
  [`${contributorSkill('unlisted')}/SKILL.md`]: withBlock(renameNs(block, `${CONTRIBUTOR_NS}Unlisted`)),
  [`${contributorSkill('unclosed')}/SKILL.md`]: `${contributorHead('unclosed')}## Definition\n\n\`\`\`lean\nnamespace ${CONTRIBUTOR_NS}Unclosed\n`,
};
const CONTRIBUTOR_LIST_DECLARATION = /^const LEAN_CONTRACT_CONTRIBUTOR_SKILLS = Object\.freeze\(\[[^\]]*\]\);$/m;
const listContributors = (registry, dirs) => {
  assert.equal((registry.match(new RegExp(CONTRIBUTOR_LIST_DECLARATION.source, 'gm')) || []).length, 1, `precondition: ${REGISTRY} declares LEAN_CONTRACT_CONTRIBUTOR_SKILLS once`);
  return registry.replace(CONTRIBUTOR_LIST_DECLARATION, () => `const LEAN_CONTRACT_CONTRIBUTOR_SKILLS = Object.freeze(${JSON.stringify([...LEAN_CONTRACT_CONTRIBUTOR_SKILLS, ...dirs])});`);
};
// A copy of the tree lean-contract.js reads: the registry, the canonical
// shared modules, every protocol plugin, every utility plugin the live
// registry lists, and every contributor skill it lists.
function copyLeanInputs(root) {
  const plugins = [...protocolFiles({ projectRoot }), ...LEAN_CONTRACT_UTILITIES].map((p) => p.split('/')[0]);
  for (const relative of ['scripts', 'lean/EpistemicProtocols', ...new Set(plugins), ...LEAN_CONTRACT_CONTRIBUTOR_SKILLS]) {
    cpSync(path.join(projectRoot, relative), path.join(root, relative), { recursive: true });
  }
}

describe('lean bridge: lean-definition', () => {
  it('reaches every protocol whose Definition block is Lean, with no failure', () => {
    assert.ok(leanFiles.length > 0, 'no Lean Definition block found — the check has nothing to reach');
    const verdictFiles = leanVerdicts.map((result) => result.file).filter((file) => file.endsWith('SKILL.md'));
    assert.deepEqual(verdictFiles.sort(), enrolledLeanFiles);
    assert.deepEqual(leanFailures, []);
  });

  it('rejects sorry, forks of GROUND, forbidden escapes, and foreign imports before any build', () => {
    withCopy(({ write, restore, failures, bare }) => {
      write(target, withBlock(`${block}\ntheorem mutation_open : 1 = 2 := sorry`));
      expectSome(bare(), '`sorry`');
      if (elaborated) assert.ok(failures().length > 0, 'with a toolchain, the syntax audit rejects `sorry`');
      restore();

      write(target, skill.replace('── GROUND ──', '── GROUND ──\nA forked primitive.'));
      expectSome(failures(), 'GROUND section differs');
      restore();

      // An annotation added to the block's copy of the vocabulary is a fork of
      // the canonical text, whatever it would elaborate to.
      const vocabulary = '| dispatch | interaction (kind : Interaction)';
      assert.ok(skill.includes(vocabulary), 'precondition: the block carries the TOOL GROUNDING vocabulary');
      write(target, skill.replace(vocabulary, '| dispatch | inspect | interaction (kind : Interaction)'));
      expectSome(failures(), 'TOOL GROUNDING section does not open with the text of');
      restore();

      // Codex review of #961: each of these elaborated cleanly or hid a proof gap.
      const escapes = [
        ['set_option warn.sorry false in\ntheorem mutation_cheat : 1 = 2 := by admit', '`set_option`'],
        ['theorem mutation_cheat : 1 = 2 := sorryAx _ true', '`sorryAx`'],
        ['macro "mutation_axiom" : command => `(axiom mutationFalse : False)\nmutation_axiom', 'a metaprogramming command'],
        ['@[implemented_by id] def mutation_impl (n : Nat) : Nat := n\ntheorem mutation_native : False := by native_decide', '`native_decide`'],
        ['unsafe def mutation_unsafe : Nat := 0', '`unsafe`'],
        ['set_option debug.skipKernelTC true in\ntheorem mutation_skip : True := trivial', 'a `debug.` option'],
        // A char literal's quote opens no string, so it hides nothing that follows it.
        ['private def mutationQuote : Char := \'"\'\nset_option debug.skipKernelTC true in\ntheorem mutation_hidden : True := trivial\nprivate def mutationClose : String := ""', 'a `debug.` option'],
        // A quote after a Unicode identifier character is a prime, so no char literal swallows the string's quote.
        ['private def mutationα\' (s : String) : String := s\nprivate def mutationPrime : String := mutationα\'"\' ab"\nset_option debug.skipKernelTC true in\ntheorem mutation_primed : True := trivial\nprivate def mutationPrimeClose : String := "x"', 'a `debug.` option'],
        // A prefix `!` is an operator, not part of an identifier, so the quote after it opens a char literal.
        ['private def mutationBang : Bool := !\'"\'.isAlpha\nset_option debug.skipKernelTC true in\ntheorem mutation_banged : True := trivial\nprivate def mutationBangClose : String := "x"', 'a `debug.` option'],
        // `!` and `?` repeat inside an identifier, so a quote after `name!!` is still a prime.
        ['private def mutationTwice!! (s : String) : String := s\nprivate def mutationTwice : String := mutationTwice!!\'"\' ab"\nset_option debug.skipKernelTC true in\ntheorem mutation_twice : True := trivial\nprivate def mutationTwiceClose : String := "x"', 'a `debug.` option'],
        // A comment separates the tokens on either side of it, so it joins nothing into a name.
        ['theorem mutation_joined : 1 = 2 := id/- separated -/sorry', '`sorry`'],
      ];
      // The text preflight, with no toolchain, names each escape; with one, Lean's
      // parser, the build and the audit reject it instead (decision D7).
      for (const [text, needle] of escapes) {
        write(theoremsRelative, beforeEnd(text));
        expectSome(bare(), needle);
        if (elaborated) assert.ok(failures().length > 0, `with a toolchain, the escape still fails: ${text}`);
        restore();
      }

      write(theoremsRelative, theorems.replace(/^(public import [^\n]*)$/m, '$1\nimport Lean'));
      expectSome(failures(), 'imports `Lean`');
      expectSome(bare(), 'imports `Lean`');
      restore();

      // A comment before `module` on its line leaves the header as Lean reads it.
      assert.ok(/^module\n/.test(theorems), 'precondition: the Theorems module opens with `module`');
      write(theoremsRelative, `/- header -/${theorems}`);
      assert.ok(!bare().some((m) => m.includes('does not open with `module`')), 'a comment before `module` is no missing header');
      restore();

      // With a toolchain, a token the scan would flag is no failure where Lean's
      // parser reads no forbidden construct (decision D7); a real one still fails.
      if (elaborated) {
        write(target, withBlock(`${block}\nprivate def syntax? : Bool := true`));
        const named = failures();
        assert.ok(!named.some((m) => m.includes('metaprogramming command')), `a name the token scan matches is no failure with a toolchain: ${named.join(' | ')}`);
        restore();
        write(target, withBlock(block.replace(/\nend (\w+)\s*$/, '\nmacro_rules | `(mutation) => `(0)\nend $1\n')));
        expectSome(failures(), 'macro_rules');
        restore();
      }

      // With a toolchain, Lean's parser reads the header (decision D7): `module`
      // and an import on one line is a header Lean accepts, and nothing fails it.
      if (elaborated) {
        write(theoremsRelative, theorems.replace(/^module\n/, 'module '));
        const after = failures();
        assert.ok(!after.some((m) => m.includes('does not open with `module`') || m.includes('opens with `module`')), `a one-line header Lean accepts is no missing header: ${after.join(' | ')}`);
        restore();
      }
    });
  });

  it('keeps theorem statements out of the block, and requires the Theorems module', () => {
    const closing = skill.indexOf('\n/-! ── CONVERGENCE ──');
    const grounded = skill.indexOf('/-! ── GROUND ──');
    assert.ok(closing !== -1 && grounded !== -1, 'no GROUND or CONVERGENCE section found to place a statement near');
    withCopy(({ write, remove, restore, failures }) => {
      write(target, `${skill.slice(0, closing)}\n/-!\ntheorem mutation_stated : True\n-/\n${skill.slice(closing)}`);
      expectSome(failures(), 'states `theorem mutation_stated` in a doc comment');
      restore();

      write(target, `${skill.slice(0, grounded)}/-!\ntheorem mutation_early : True\n-/\n\n${skill.slice(grounded)}`);
      expectSome(failures(), 'states `theorem mutation_early` in a doc comment');
      restore();

      remove(theoremsRelative);
      expectSome(failures(), `${theoremsRelative} does not exist`);
      restore();
    });
  });

  it('accounts for every Lean file under lean/, at any depth', () => {
    withCopy(({ write, restore, failures }) => {
      for (const orphan of ['lean/Orphan.lean', `lean/EpistemicProtocols/${ns}/Nested/Orphan.lean`]) {
        write(orphan, 'theorem orphan : True := trivial\n');
        expectSome(failures(), 'is neither a canonical shared section');
        restore();
      }
    });
  });

  it('admits no build option in lakefile.toml that can change what Lean reads a source as', () => {
    withCopy(({ read, write, restore, failures }) => {
      const lakefile = read('lakefile.toml');
      const lib = 'globs = ["EpistemicProtocols.+"]';
      assert.ok(lakefile.includes(lib), 'precondition: lakefile.toml declares the EpistemicProtocols lib');
      for (const [line, needle] of [
        ['moreLeanArgs = ["-Ddebug.skipKernelTC=true"]', '`moreLeanArgs` in `[[lean_lib]]`'],
        ['plugins = ["libMeaning"]', '`plugins` in `[[lean_lib]]`'],
        ['leanOptions = { warningAsError = true, autoImplicit = true }', '`leanOptions.autoImplicit`'],
      ]) {
        write('lakefile.toml', lakefile.replace(lib, `${lib}\n${line}`));
        expectSome(failures(), needle);
        restore();
      }
      // Lake resolves a target's modules under its srcDir, and builds from a
      // root lakefile.lean over lakefile.toml; either would build sources
      // the audits did not read.
      const src = 'srcDir = "lean"\nglobs = ["EpistemicProtocols.+"]';
      assert.ok(lakefile.includes(src), 'precondition: the EpistemicProtocols lib reads srcDir "lean"');
      write('lakefile.toml', lakefile.replace(src, 'srcDir = "elsewhere"\nglobs = ["EpistemicProtocols.+"]'));
      expectSome(failures(), '`srcDir = "elsewhere"` is not a source tree lean-definition reads');
      restore();
      write('lakefile.lean', 'import Lake\nopen Lake DSL\npackage «epistemic-protocols»\n');
      expectSome(failures(), 'lakefile.lean sits beside lakefile.toml');
      restore();
      // lean-toolchain selects the parser, elaborator and kernel every stage runs.
      write('lean-toolchain', read('lean-toolchain').replace(/^leanprover\//, 'someone/'));
      expectSome(failures(), 'is not a release of the official Lean repository');
      restore();
    });
  });

  // The generator replaces a block's GROUND with the canonical module, so the
  // standalone driver's plan leaves out a block whose copy differs, as the
  // static check fails it.
  it('plans no contract from a block whose GROUND differs from the canonical text', () => {
    withCopy(({ root, write }) => {
      const grounded = block.indexOf('def fuse');
      assert.ok(grounded !== -1, 'precondition: the block carries GROUND\'s `fuse`');
      const changed = block.replace(/(def fuse[^\n]*:=)[^\n]*/, '$1 c');
      assert.notEqual(changed, block, 'precondition: `fuse` was changed');
      write(target, withBlock(changed));
      const leanContract = require(path.join(root, 'scripts/static-checks/lean-contract.js'));
      const plan = leanContract.planContracts(root, [{ relPath: target, block: changed }]);
      assert.deepEqual(plan.units, []);
      assert.ok(plan.skipped.some((u) => u.relPath === target && u.reason.includes('GROUND section differs')), JSON.stringify(plan.skipped));
    });
  });

  it('reads guarantees, judgments, and axioms from elaboration, not from text', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    withCopy(({ write, restore, failures, verdict }) => {
      write(target, withBlock(`${block}\ntheorem mutation_inline : True := trivial`));
      expectSome(failures(), `\`theorem mutation_inline\` is proved in \`Contract.${ns}\``);
      restore();

      write(target, withBlock(`${block}\naxiom mutation_assumed : 1 = 2`));
      expectSome(failures(), "`axiom mutation_assumed` has no doc comment");
      restore();

      // A judgment is a documented axiom of the block, and its type must be inhabited.
      write(target, withBlock(`${block}\n/-- **Your judgment**: nothing. -/\naxiom mutationEmpty : Empty`));
      expectSome(failures(), 'has no `Nonempty` instance');
      restore();

      // Two commands on one line escape any line-anchored pattern; the
      // environment still holds the axiom.
      write(theoremsRelative, beforeEnd('private theorem mutation_first : True := trivial axiom mutationSneaky : False'));
      expectSome(failures(), `\`axiom ${ns}.mutationSneaky\` is declared in \`EpistemicProtocols.${ns}.Theorems\``);
      restore();

      // An underscore-prefixed name hides nothing (codex review of this change).
      write(theoremsRelative, beforeEnd('axiom _mutationCheat : False\ntheorem _mutation_unchecked : False := _mutationCheat'));
      expectSome(failures(), `\`axiom ${ns}._mutationCheat\` is declared in \`EpistemicProtocols.${ns}.Theorems\``);
      restore();

      write(theoremsRelative, beforeEnd('theorem mutation_unrelated : 1 + 1 = 2 := rfl'));
      expectSome(failures(), `guarantee \`${ns}.mutation_unrelated\` states nothing about the contract`);
      restore();

      write(theoremsRelative, beforeEnd('def mutation_def : Nat := 0'));
      expectSome(failures(), `\`${ns}.mutation_def\` is a public definition`);
      restore();

      // A private theorem is a helper, not a guarantee, and is admitted.
      const helpersBefore = (theorems.match(/^private theorem /gm) || []).length;
      write(theoremsRelative, beforeEnd('private theorem mutation_helper : True := trivial'));
      const helped = verdict();
      assert.deepEqual(helped.fail.filter((r) => r.check === LEAN), []);
      expectSome(helped.pass.filter((r) => r.check === LEAN && r.file === target).map((r) => r.message), `${helpersBefore + 1} private helper(s)`);
      restore();

      // With every theorem private, the contract guarantees nothing.
      write(theoremsRelative, theorems.replace(/^theorem /gm, 'private theorem '));
      expectSome(failures(), 'states no public theorem');
      restore();

      write(target, withBlock(`${block}\ndef mutation_dangling : Nat := undeclaredReference`));
      expectSome(failures(), 'does not elaborate');
      restore();
    });
  });

  // TOOL GROUNDING is judged from the elaborated `grounding`: each mutation
  // below still elaborates, and the audit rejects it (lake test runs the same
  // rules over lean/Tests fixtures).
  it('reads TOOL GROUNDING from elaboration: convergence, realization, and dispatch wiring', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    const arm = (op) => new RegExp(`^(  \\| \\.${op}\\s+=> \\()([^,]+), "`, 'm');
    const converge = arm('converge').exec(block);
    const other = [...block.matchAll(/^  \| \.(\w+)\s+=> \(\.(?:sense|observe|transform), "/gm)].find((m) => m[1] !== 'converge');
    assert.ok(converge && other, 'precondition: the block grounds .converge and an operation that is neither an interaction nor a dispatch');
    const mutated = block
      .replace(arm('converge'), '$1.sense, "TextPresent+Proceed: ')
      .replace(arm(other[1]), '$1.dispatch, "');
    withCopy(({ write, failures }) => {
      write(target, withBlock(mutated));
      const messages = failures();
      expectSome(messages, `\`${ns}.grounding .converge\` is annotated \`ToolGrounding.Annot.sense\``);
      expectSome(messages, `the description of \`${ns}.Op.converge\` opens with \`TextPresent\``);
      expectSome(messages, `\`${ns}.Op.${other[1]}\` is a \`dispatch\` operation no contract declaration other than \`grounding\` names`);
    });
  });

  // Two readers, one text: Lean and the runtime reader read the block alike only
  // while it adds no syntax and takes no name the reader knows as another.
  it('reads the block with Lean\'s parser before elaboration, and rejects a contract name that shadows a core one', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    const endBlock = block.lastIndexOf(`\nend ${ns}`);
    const inBlock = (text) => withBlock(`${block.slice(0, endBlock)}\n${text}\n${block.slice(endBlock)}`);
    withCopy(({ write, restore, failures }) => {
      write(target, inBlock('local infixl:30 " orElse " => and'));
      expectSome(failures(), 'the command `Lean.Parser.Command.mixfix` is not admitted');
      restore();

      write(target, inBlock('def decide (p : Prop) [Decidable p] : Bool := true'));
      expectSome(failures(), `\`${ns}.decide\` shadows \`Decidable.decide\``);
      restore();
    });
  });

  // The standalone driver builds modules by name, so a block whose Theorems
  // module has no source is reported on the block before the build, and the
  // other units are still built, audited and replayed.
  it('reports a block with no Theorems module on the block, and verifies the rest', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    withCopy(({ root, remove }) => {
      remove(theoremsRelative);
      const leanContract = require(path.join(root, 'scripts/static-checks/lean-contract.js'));
      const lake = leanContract.resolveLeanTool('lake', 'LAKE', root);
      const registry = require(path.join(root, 'scripts/load-protocols.js'));
      const listed = leanContract.enrollment(root, registry, registry.discoverPlugins({ projectRoot: root }));
      const blocks = leanContract.leanBlocksFrom(root, [...registry.protocolFiles({ projectRoot: root }), ...listed.files]);
      const result = leanContract.check(root, blocks, lake);
      assert.deepEqual(result.missingTheorems.map((u) => u.relPath), [target]);
      assert.ok(result.missingTheorems[0].message.includes('state and prove the contract\'s guarantees there'));
      assert.ok(!result.plan.units.some((u) => u.ns === ns), 'the unit is left out of what is built');
      assert.equal(result.build.status, 0, 'the other units build');
      assert.ok(result.audit && result.audit.every((r) => r.problems.length === 0), 'the other units pass the audit');
      assert.equal(result.replay.status, 0, 'the other units replay');
    });
  });

  // The kernel replay catches what a build admitted with its check switched off
  // outside the Lean source. The driver is called past the syntax audit, which
  // rejects the configuration item this forgery needs, and past the lakefile
  // check, which rejects the option that switches the kernel off. The bypass
  // covers only the forged unit: before it, every source the copy builds passes
  // the syntax audit and the inventory, and after the forgery the syntax audit
  // finds problems in the forged Theorems module alone.
  it('replays every built module in Lean\'s kernel', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    withCopy(({ root, write, read }) => {
      const leanContract = require(path.join(root, 'scripts/static-checks/lean-contract.js'));
      const lake = leanContract.resolveLeanTool('lake', 'LAKE', root);
      const registry = require(path.join(root, 'scripts/load-protocols.js'));
      const listed = leanContract.enrollment(root, registry, registry.discoverPlugins({ projectRoot: root }));
      const blocks = leanContract.leanBlocksFrom(root, [...registry.protocolFiles({ projectRoot: root }), ...listed.files]);
      const audited = () => leanContract.syntaxVerdict(leanContract.syntax(root, blocks, lake));
      const baseline = audited();
      assert.equal(baseline.error, null, 'precondition: the syntax audit runs to a verdict');
      assert.deepEqual(baseline.problems, [], 'precondition: every source the copy builds passes the syntax audit');
      assert.deepEqual(leanContract.unaccountedLean(root, blocks), [], 'precondition: every Lean file is accounted for');
      write('lakefile.toml', read('lakefile.toml').replace('globs = ["EpistemicProtocols.+"]', 'globs = ["EpistemicProtocols.+"]\nmoreLeanArgs = ["-Ddebug.skipKernelTC=true"]'));
      write(theoremsRelative, beforeEnd('private theorem mutation_forged : False := by decide +kernel\ntheorem mutation_forged_guarantee (o : Op) : o ≠ o := mutation_forged.elim'));
      const forged = audited();
      assert.ok(forged.problems.length > 0 && forged.problems.every((p) => p.relPath === theoremsRelative), 'the syntax audit finds the forgery, and only in the forged Theorems module');
      // The lakefile check stops this build first; the replay is read here as
      // the layer behind it, so the check that runs before the build is skipped.
      const stopped = leanContract.check(root, blocks, lake, { syntaxAudited: true });
      assert.ok(stopped.lakefile.some((p) => p.message.includes('`moreLeanArgs`')) && stopped.build === null, 'the lakefile check stops the build');
      const result = leanContract.check(root, blocks, lake, { syntaxAudited: true, inventoried: true });
      assert.equal(result.build.status, 0, 'precondition: the build admits the forgery');
      assert.notEqual(result.replay.status, 0, 'the kernel replay rejects it');
      assert.equal(result.replay.rejected, `EpistemicProtocols.${ns}.Theorems`);
    });
  });
});

// The mutation readout (scripts/lean-mutants.js) reads the sites `lake exe
// mutation-sites` prints and splices each one into the block by byte offset.
// The readout is review material and rebuilds a mutant per site, so it runs in
// no check; this reads only the hand-off: the fields the readout uses, and that
// each site's offsets select its `original` text in the block.
describe('lean mutation sites: the readout\'s hand-off', () => {
  it('prints the fields lean-mutants.js reads, at offsets that select each site\'s original text', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    const leanContract = require(path.join(projectRoot, 'scripts/static-checks/lean-contract.js'));
    const lake = leanContract.resolveLeanTool('lake', 'LAKE', projectRoot);
    const dir = mkdtempSync(path.join(tmpdir(), 'mutation-sites-'));
    try {
      const file = path.join(dir, 'Block.lean');
      writeFileSync(file, block);
      const found = leanContract.run(lake, ['exe', 'mutation-sites', file], projectRoot);
      const line = /^SITES (\[.*\])$/m.exec(found.output);
      assert.ok(found.status === 0 && line, `mutation-sites printed no readout: ${found.output.slice(-500)}`);
      const sites = JSON.parse(line[1]);
      assert.ok(sites.length > 0, 'the block has mutation sites');
      const bytes = Buffer.from(block, 'utf8');
      for (const site of sites) {
        for (const key of ['start', 'stop', 'line']) assert.equal(typeof site[key], 'number', `site.${key} is a number`);
        for (const key of ['decl', 'label', 'original', 'replacement']) assert.equal(typeof site[key], 'string', `site.${key} is a string`);
        assert.equal(bytes.subarray(site.start, site.stop).toString('utf8'), site.original, `the offsets of ${site.decl} ${site.label} select its original text`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('lean bridge: lean-definition enrolls the utilities LEAN_CONTRACT_UTILITIES lists', () => {
  it('holds a listed utility to the protocol rules, and fails an unlisted utility Lean fence (closed or not), a listed skill without one, and a listed canonical protocol', () => {
    const coreDir = path.dirname(target);
    withCopy(({ read, write, verdict }) => {
      for (const [relative, text] of Object.entries(utilityFiles)) write(relative, text);
      write(`lean/EpistemicProtocols/${UTILITY_NS}/Theorems.lean`, renameNs(theorems, UTILITY_NS));
      write(REGISTRY, listUtilities(read(REGISTRY), [utilitySkill('enrolled'), utilitySkill('blockless'), coreDir]));
      const result = verdict();
      const failed = result.fail.filter((r) => r.check === LEAN);
      const failedFor = (file) => failed.filter((r) => r.file === file).map((r) => r.message);
      for (const name of ['unlisted', 'unclosed']) {
        expectSome(failedFor(`${utilitySkill(name)}/SKILL.md`), 'carries a ```lean fence but is not listed in LEAN_CONTRACT_UTILITIES');
      }
      expectSome(failedFor(`${utilitySkill('blockless')}/SKILL.md`), 'is not a ```lean fence');
      expectSome(failedFor(target), 'is a canonical protocol (CANONICAL_PROTOCOL_SET)');
      const expected = [...['unlisted', 'unclosed', 'blockless'].map((name) => `${utilitySkill(name)}/SKILL.md`), target];
      assert.deepEqual(failed.map((r) => r.file).filter((file) => !expected.includes(file)), [], 'no other Lean failure');

      // The listed utility is reached like a protocol: a pass once elaborated, the toolchain warn otherwise.
      const enrolled = `${utilitySkill('enrolled')}/SKILL.md`;
      const reached = [...result.pass, ...result.warn].filter((r) => r.check === LEAN && r.file === enrolled);
      assert.equal(reached.length, 1, `expected one lean-definition verdict for ${enrolled}`);
      if (elaborated) assert.ok(result.pass.includes(reached[0]), `expected ${enrolled} to pass: ${reached[0].message}`);
      // The canonical protocol it lists is still enrolled as a protocol.
      if (elaborated) assert.ok(result.pass.some((r) => r.check === LEAN && r.file === target), `expected ${target} to still pass as a protocol`);
    });
  });
});

describe('lean bridge: lean-definition enrolls the contributor skills LEAN_CONTRACT_CONTRIBUTOR_SKILLS lists', () => {
  it('holds a listed contributor skill to the protocol rules; fails a listed path whose file, Definition heading or Lean fence is gone, an unlisted contributor Lean fence (closed or not), and a listed plugin skill; reports the enrollment result the standalone command reports; and leaves the packaged plugin set without it', () => {
    const coreDir = path.dirname(target);
    withCopy(({ root, read, write, verdict }) => {
      for (const [relative, text] of Object.entries(contributorFiles)) write(relative, text);
      write(`lean/EpistemicProtocols/${CONTRIBUTOR_NS}/Theorems.lean`, renameNs(theorems, CONTRIBUTOR_NS));
      write(REGISTRY, listContributors(read(REGISTRY), [...['enrolled', 'absent', 'headless', 'blockless'].map(contributorSkill), coreDir]));
      const result = verdict();
      const failed = result.fail.filter((r) => r.check === LEAN);
      const failedFor = (file) => failed.filter((r) => r.file === file).map((r) => r.message);
      const skillFile = (name) => `${contributorSkill(name)}/SKILL.md`;
      for (const name of ['unlisted', 'unclosed']) {
        expectSome(failedFor(skillFile(name)), 'carries a ```lean fence but is not listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS');
      }
      expectSome(failedFor(skillFile('absent')), 'no SKILL.md is at this path');
      for (const name of ['headless', 'blockless']) {
        expectSome(failedFor(skillFile(name)), 'is not a ```lean fence');
      }
      expectSome(failedFor(target), 'is not a `.claude/skills/<skill>` directory');
      const expected = [...['unlisted', 'unclosed', 'absent', 'headless', 'blockless'].map(skillFile), target];
      assert.deepEqual(failed.map((r) => r.file).filter((file) => !expected.includes(file)), [], 'no other Lean failure');

      // The listed contributor skill is reached like a protocol: a pass once elaborated, the toolchain warn otherwise.
      const enrolled = skillFile('enrolled');
      const reached = [...result.pass, ...result.warn].filter((r) => r.check === LEAN && r.file === enrolled);
      assert.equal(reached.length, 1, `expected one lean-definition verdict for ${enrolled}`);
      if (elaborated) assert.ok(result.pass.includes(reached[0]), `expected ${enrolled} to pass: ${reached[0].message}`);
      // The plugin skill it lists is still enrolled as a protocol.
      if (elaborated) assert.ok(result.pass.some((r) => r.check === LEAN && r.file === target), `expected ${target} to still pass as a protocol`);

      // One enrollment result: what the check failed as not enrolled is what
      // `enrollment` returns for this tree, and the standalone command prints
      // each of those lines.
      const registry = require(path.join(root, REGISTRY));
      const { enrollment } = require(path.join(root, 'scripts/static-checks/lean-contract.js'));
      const problems = enrollment(root, registry, registry.discoverPlugins({ projectRoot: root })).problems.map((p) => `${p.relPath} — ${p.reason}`);
      assert.equal(problems.length, 4, problems.join('\n'));
      const prefix = 'Not enrolled in the Lean path: ';
      assert.deepEqual(failed.filter((r) => r.message.startsWith(prefix)).map((r) => `${r.file} — ${r.message.slice(prefix.length)}`).sort(), [...problems].sort());
      const cli = spawnSync(process.execPath, [path.join(root, 'scripts/static-checks/lean-contract.js'), 'generate', root], { encoding: 'utf-8' });
      assert.equal(cli.status, 1);
      const printed = cli.stderr.split('\n');
      for (const problem of problems) assert.ok(printed.includes(`not enrolled: ${problem}`), `expected the command to print: ${problem}\n${cli.stderr}`);

      // Enrollment reaches the Lean path only: the packaged plugin set is built
      // from plugin discovery, which holds no contributor skill.
      const { PLUGINS } = require(path.join(root, 'scripts/package.js'));
      assert.ok(PLUGINS.length > 0, 'precondition: the copied tree packages its plugins');
      assert.deepEqual(PLUGINS.filter((p) => p.dir.startsWith('.') || p.skill.startsWith('fixture-')), [], 'a contributor skill is in no packaged plugin set');
      assert.ok(!registry.discoverPlugins({ projectRoot: root }).some((r) => path.relative(root, r.skillMdPath).startsWith('.claude')), 'plugin discovery holds no contributor skill');
    });
  });
});

describe('fail closed: a missing required input fails under each check that requires it', () => {
  it('fails a missing or non-Lean protocol, a missing index or onboard source, and a Rules label outside Rules', () => {
    const [missing, nonLean, displaced] = leanFiles.filter((file) => file !== target);
    const missingId = missing.split('/')[0];
    withCopy(({ read, write, remove, verdict }) => {
      remove(missing);
      write(nonLean, read(nonLean).replace('```lean\n', '```\n'));
      remove('CLAUDE.md');
      remove('.claude/skills/onboard/references/scenarios.md');

      // The label moves out of Rules rather than vanishing: a whole-file search
      // still finds it, and only a search confined to Rules does not.
      const text = read(displaced);
      const rules = text.indexOf('\n## Rules\n');
      const after = text.indexOf('\n## ', rules + 1);
      const end = after === -1 ? text.length : after;
      assert.ok(rules !== -1 && text.slice(rules, end).includes('**Round composition**'), `precondition: ${displaced} carries the label in Rules`);
      write(displaced, `${text.slice(0, rules)}${text.slice(rules, end).replaceAll('**Round composition**', 'Round composition')}${text.slice(end)}\n## Appendix\n\n**Round composition** stated outside Rules.\n`);

      const result = verdict();
      const failed = (check) => result.fail.filter((r) => r.check === check).map((r) => r.message);
      const registryGap = `Canonical protocol "${missingId}"`;
      for (const check of [LEAN, 'structure', 'emit-load-discipline', 'framing-readout-enforcement']) {
        expectSome(failed(check), registryGap);
      }
      assert.ok(result.fail.some((r) => r.check === LEAN && r.file === nonLean && r.message.includes('is not a ```lean fence')), `expected a non-Lean failure for ${nonLean}`);
      expectSome(failed('routing-index-contract'), 'CLAUDE.md not found');
      expectSome(failed('onboard-sync'), 'scenarios.md not found');
      assert.ok(result.fail.some((r) => r.check === 'emit-load-discipline' && r.file === displaced && r.message.includes('in ## Rules: Round composition')), `expected the displaced label to fail for ${displaced}`);
    });
  });

  // The audit's verdict is its exit status as well as its readout. The
  // counterexample needs the package to build, so it runs on its own tree.
  it('fails an audit whose exit status its readout does not account for', { skip: !elaborated && 'no Lean toolchain reachable' }, () => {
    withCopy(({ read, write, verdict }) => {
      const main = read('lean/Audit/Main.lean');
      const verdictLine = 'return if reports.any (fun r => !r.problems.isEmpty) then 1 else 0';
      assert.ok(main.includes(verdictLine), 'precondition: the audit driver returns its verdict on one line');
      write('lean/Audit/Main.lean', main.replace(verdictLine, 'return 1'));
      const result = verdict();
      expectSome(result.fail.filter((r) => r.check === LEAN).map((r) => r.message), 'exited with status 1 though its readout lists no problem');
      assert.deepEqual(result.pass.filter((r) => r.check === LEAN), [], 'no unit passes on a readout its audit exit contradicts');
    });
  });
});

describe('artifact sync: structure and the Type signature against the MORPHISM', () => {
  const failed = (result, check) => result.fail.filter((r) => r.check === check && r.file === target).map((r) => r.message);
  const { deficit, resolution } = /Type:\s*`\(([A-Za-z]+),[^)]*\)\s*→\s*([A-Za-z]+)`/.exec(skill).slice(1).reduce((acc, v, i) => ({ ...acc, [i ? 'resolution' : 'deficit']: v }), {});

  it('requires the TOOL GROUNDING section, the FLOW → MORPHISM → TYPES order, and every MORPHISM clause', () => {
    const flow = skill.indexOf('── FLOW ──');
    const morphism = skill.indexOf('── MORPHISM ──');
    assert.ok(flow !== -1 && morphism > flow && /^preserves:/m.test(skill), 'precondition: FLOW precedes MORPHISM, which carries a preserves: line');
    withCopy(({ write, verdict }) => {
      write(target, skill
        .replace('── TOOL GROUNDING ──', '── TOOLING ──')
        .replace('── FLOW ──', '── WOLF ──').replace('── MORPHISM ──', '── FLOW ──').replace('── WOLF ──', '── MORPHISM ──')
        .replace(/^preserves:/m, 'keeps:'));
      const messages = failed(verdict(), 'structure');
      expectSome(messages, 'Missing required section: "── TOOL GROUNDING ──"');
      expectSome(messages, 'must run FLOW → MORPHISM → TYPES');
      expectSome(messages, 'MORPHISM missing required clause "preserves:"');
    });
  });

  it('fails a MORPHISM whose deficit, source, or terminal disagrees with the Type signature', () => {
    const section = skill.slice(skill.indexOf('── MORPHISM ──'), skill.indexOf('── TYPES ──'));
    const terminal = new RegExp(`^(\\s*→\\s*)${resolution}\\b`, 'm');
    const source = section.split('\n').slice(1).find((line) => line.trim() && !line.trim().startsWith('→'));
    assert.ok(terminal.test(section) && new RegExp(`^deficit:\\s+${deficit}\\b`, 'm').test(section) && source, 'precondition: the MORPHISM names the signature\'s deficit and resolution');
    const mutated = section
      .replace(new RegExp(`^(deficit:\\s+)${deficit}\\b`, 'm'), '$1SomeOtherDeficit')
      .replace(terminal, '$1SomeOtherResolution')
      .replace(source, deficit);
    withCopy(({ write, verdict }) => {
      write(target, skill.replace(section, mutated));
      const messages = failed(verdict(), 'cross-ref-scan');
      expectSome(messages, `does not name the Type signature's deficit "${deficit}"`);
      expectSome(messages, `does not terminate in the Type signature's resolution "${resolution}"`);
      expectSome(messages, `MORPHISM starts from the deficit "${deficit}"`);
    });
  });
});

describe('artifact sync: version-staleness', () => {
  // A throwaway repository, verified by the live checker: one plugin, a trunk
  // that origin/main points at, and a branch whose change is committed — the
  // clean tree a CI checkout sees.
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && key !== 'GITHUB_BASE_REF'));
  const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: 'pipe', env: gitEnv });
  const staleness = (root, env = gitEnv) => {
    const result = run(root, { checker: path.join(projectRoot, checkerRelative), env });
    return {
      fail: result.fail.filter((r) => r.check === 'version-staleness').map((r) => r.message),
      pass: result.pass.filter((r) => r.check === 'version-staleness').map((r) => r.message),
    };
  };
  const manifest = (version) => `${JSON.stringify({ name: 'plug', version }, null, 2)}\n`;

  it('measures a committed change from the merge-base with origin/main and requires a higher version', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'version-staleness-'));
    const put = (relative, text) => {
      mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
      writeFileSync(path.join(root, relative), text);
    };
    try {
      git(root, ['init', '-q', '-b', 'main', '.']);
      git(root, ['config', 'user.email', 'fixture@example.invalid']);
      git(root, ['config', 'user.name', 'fixture']);
      put('plug/.claude-plugin/plugin.json', manifest('1.0.0'));
      put('plug/skills/x/SKILL.md', 'base\n');
      git(root, ['add', '-A']);
      git(root, ['commit', '-qm', 'base']);
      git(root, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      git(root, ['checkout', '-q', '-b', 'feature']);
      put('plug/skills/x/SKILL.md', 'changed\n');
      git(root, ['commit', '-qam', 'change without a bump']);
      assert.equal(git(root, ['status', '--porcelain']), '', 'precondition: a clean tree');

      expectSome(staleness(root).fail, 'no version bump');

      put('plug/.claude-plugin/plugin.json', manifest('0.9.0'));
      git(root, ['commit', '-qam', 'a lower version']);
      expectSome(staleness(root).fail, 'is not greater than 1.0.0');

      put('plug/.claude-plugin/plugin.json', manifest('1.0.1'));
      git(root, ['commit', '-qam', 'a higher version']);
      const bumped = staleness(root);
      assert.deepEqual(bumped.fail, []);
      expectSome(bumped.pass, 'the merge-base with origin/main');

      // A pull request whose base branch was never fetched has nothing to
      // measure from, and says so rather than comparing HEAD with itself.
      expectSome(staleness(root, { ...gitEnv, GITHUB_BASE_REF: 'unfetched' }).fail, 'is not fetched');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when the base version is not x.y.z or absent, rather than accepting any change', () => {
    for (const [baseManifest, label] of [
      [manifest('1.2'), 'non-semver base'],
      [`${JSON.stringify({ name: 'plug' }, null, 2)}\n`, 'base without a version'],
    ]) {
      const root = mkdtempSync(path.join(tmpdir(), 'version-staleness-base-'));
      const put = (relative, text) => {
        mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
        writeFileSync(path.join(root, relative), text);
      };
      try {
        git(root, ['init', '-q', '-b', 'main', '.']);
        git(root, ['config', 'user.email', 'fixture@example.invalid']);
        git(root, ['config', 'user.name', 'fixture']);
        put('plug/.claude-plugin/plugin.json', baseManifest);
        put('plug/skills/x/SKILL.md', 'base\n');
        git(root, ['add', '-A']);
        git(root, ['commit', '-qm', 'base']);
        git(root, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
        git(root, ['checkout', '-q', '-b', 'feature']);
        put('plug/skills/x/SKILL.md', 'changed\n');
        put('plug/.claude-plugin/plugin.json', manifest('0.0.1'));
        git(root, ['commit', '-qam', 'change with a lower-looking version']);
        expectSome(staleness(root).fail, 'not x.y.z, so no bump can be established');
      } catch (e) {
        e.message = `${label}: ${e.message}`;
        throw e;
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });
});

describe('lean bridge: the standalone lean-contract.js command enrolls every protocol', () => {
  it('fails generate when a block is left out of the plan, naming the block and why', () => {
    const target = protocolFiles({ projectRoot })[0];
    const root = mkdtempSync(path.join(tmpdir(), 'lean-contract-cli-'));
    try {
      copyLeanInputs(root);
      for (const file of ['.claude-plugin']) {
        if (existsSync(path.join(projectRoot, file))) cpSync(path.join(projectRoot, file), path.join(root, file), { recursive: true });
      }
      const cli = path.join(projectRoot, 'scripts/static-checks/lean-contract.js');
      const generate = () => spawnSync(process.execPath, [cli, 'generate', root], { encoding: 'utf-8' });
      assert.equal(generate().status, 0, 'precondition: the copied tree enrolls every protocol');

      const full = path.join(root, target);
      writeFileSync(full, readFileSync(full, 'utf-8').replace('inductive Continuation | stop | proceed', 'inductive Continuation | stop | proceed | pause'));
      const drifted = generate();
      assert.equal(drifted.status, 1);
      assert.match(drifted.stderr, new RegExp(`not enrolled: ${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} — TOOL GROUNDING vocabulary differs`));

      rmSync(path.join(root, 'lean/EpistemicProtocols/ToolGrounding.lean'));
      const missing = generate();
      assert.equal(missing.status, 1);
      assert.match(missing.stderr, /ToolGrounding\.lean is missing/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('lean bridge: the standalone lean-contract.js command enrolls the listed utilities', () => {
  it('generates a listed utility\'s contract, and fails an unlisted utility Lean fence (closed or not), a listed skill without one, and a listed canonical protocol', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lean-contract-utility-'));
    try {
      copyLeanInputs(root);
      const put = (relative, text) => {
        mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
        writeFileSync(path.join(root, relative), text);
      };
      const registry = readFileSync(path.join(root, REGISTRY), 'utf-8');
      const enroll = (dirs) => put(REGISTRY, listUtilities(registry, dirs));
      const cli = path.join(projectRoot, 'scripts/static-checks/lean-contract.js');
      const generate = () => spawnSync(process.execPath, [cli, 'generate', root], { encoding: 'utf-8' });
      const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const enrolled = `${utilitySkill('enrolled')}/SKILL.md`;
      put(`${UTILITY}/.claude-plugin/plugin.json`, utilityFiles[`${UTILITY}/.claude-plugin/plugin.json`]);
      put(enrolled, utilityFiles[enrolled]);

      enroll([utilitySkill('enrolled')]);
      const listed = generate();
      assert.equal(listed.status, 0, listed.stderr);
      assert.ok(listed.stdout.split('\n').includes(path.join('lean', '.contract', 'Contract', `${UTILITY_NS}.lean`)), listed.stdout);
      // Enrollment leaves the utility a utility to the registry.
      const { protocolFiles: rootProtocolFiles } = require(path.join(root, REGISTRY));
      assert.ok(!rootProtocolFiles({ projectRoot: root }).includes(enrolled), 'a listed utility is not a protocol file');

      enroll([]);
      const unlisted = generate();
      assert.equal(unlisted.status, 1);
      assert.match(unlisted.stderr, new RegExp(`not enrolled: ${escape(enrolled)} — carries a \`\`\`lean fence but is not listed`));

      // A fence that never closes extracts no block, and still fails unlisted.
      const unclosed = `${utilitySkill('unclosed')}/SKILL.md`;
      put(unclosed, utilityFiles[unclosed]);
      enroll([utilitySkill('enrolled')]);
      const open = generate();
      assert.equal(open.status, 1);
      assert.match(open.stderr, new RegExp(`not enrolled: ${escape(unclosed)} — carries a \`\`\`lean fence but is not listed`));
      rmSync(path.join(root, unclosed));

      enroll([utilitySkill('enrolled')]);
      put(enrolled, utilityFiles[enrolled].replace('```lean\n', '```\n'));
      const blockless = generate();
      assert.equal(blockless.status, 1);
      assert.match(blockless.stderr, new RegExp(`not enrolled: ${escape(enrolled)} — no Lean Definition block`));
      put(enrolled, utilityFiles[enrolled]);

      const coreDir = path.dirname(target);
      enroll([utilitySkill('enrolled'), coreDir]);
      const core = generate();
      assert.equal(core.status, 1);
      assert.match(core.stderr, new RegExp(`not enrolled: ${escape(target)} — listed in LEAN_CONTRACT_UTILITIES but is a canonical protocol`));

      enroll([utilitySkill('enrolled'), utilitySkill('absent')]);
      const absent = generate();
      assert.equal(absent.status, 1);
      assert.match(absent.stderr, /no active utility plugin carries this SKILL\.md/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('lean bridge: the standalone lean-contract.js command enrolls the listed contributor skills', () => {
  it('generates a listed contributor skill\'s contract, and fails an unlisted contributor Lean fence (closed or not), a listed skill whose fence is gone, and a listed skill whose file is gone', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lean-contract-contributor-'));
    try {
      copyLeanInputs(root);
      const put = (relative, text) => {
        mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
        writeFileSync(path.join(root, relative), text);
      };
      const registry = readFileSync(path.join(root, REGISTRY), 'utf-8');
      const enroll = (dirs) => put(REGISTRY, listContributors(registry, dirs));
      const cli = path.join(projectRoot, 'scripts/static-checks/lean-contract.js');
      const generate = () => spawnSync(process.execPath, [cli, 'generate', root], { encoding: 'utf-8' });
      const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const enrolled = `${contributorSkill('enrolled')}/SKILL.md`;
      put(enrolled, contributorFiles[enrolled]);

      enroll([contributorSkill('enrolled')]);
      const listed = generate();
      assert.equal(listed.status, 0, listed.stderr);
      assert.ok(listed.stdout.split('\n').includes(path.join('lean', '.contract', 'Contract', `${CONTRIBUTOR_NS}.lean`)), listed.stdout);
      // Enrollment leaves the contributor skill outside plugin discovery.
      const { discoverPlugins } = require(path.join(root, REGISTRY));
      assert.ok(!discoverPlugins({ projectRoot: root }).some((r) => path.relative(root, r.skillMdPath) === enrolled), 'a listed contributor skill is no plugin record');

      enroll([]);
      const unlisted = generate();
      assert.equal(unlisted.status, 1);
      assert.match(unlisted.stderr, new RegExp(`not enrolled: ${escape(enrolled)} — carries a \`\`\`lean fence but is not listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS`));

      // A fence that never closes extracts no block, and still fails unlisted.
      const unclosed = `${contributorSkill('unclosed')}/SKILL.md`;
      put(unclosed, contributorFiles[unclosed]);
      enroll([contributorSkill('enrolled')]);
      const open = generate();
      assert.equal(open.status, 1);
      assert.match(open.stderr, new RegExp(`not enrolled: ${escape(unclosed)} — carries a \`\`\`lean fence but is not listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS`));
      rmSync(path.join(root, unclosed));

      enroll([contributorSkill('enrolled')]);
      put(enrolled, contributorFiles[enrolled].replace('```lean\n', '```\n'));
      const blockless = generate();
      assert.equal(blockless.status, 1);
      assert.match(blockless.stderr, new RegExp(`not enrolled: ${escape(enrolled)} — no Lean Definition block`));

      rmSync(path.join(root, enrolled));
      const absent = generate();
      assert.equal(absent.status, 1);
      assert.match(absent.stderr, new RegExp(`not enrolled: ${escape(enrolled)} — listed in LEAN_CONTRACT_CONTRIBUTOR_SKILLS but no SKILL\\.md is at this path`));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('prose surface: artifact-self-containment path rules', () => {
  const { checkSurfaceLeaks } = require(path.join(projectRoot, 'scripts/static-checks/artifact-self-containment.js'));
  const leaks = (text) => {
    const bucket = { pass: [], fail: [], warn: [] };
    checkSurfaceLeaks(text, 'fixture:SKILL.md', 'artifact-self-containment', bucket);
    return bucket;
  };

  it('fails a backticked docs/ or .claude/ path and warns on a backticked principles/ path', () => {
    assert.match(leaks('Read `docs/guide.md` first.').fail.map((r) => r.message).join('\n'), /repo docs path/);
    assert.match(leaks('See `.claude/rules/x.md`.').fail.map((r) => r.message).join('\n'), /\.claude contributor path/);
    assert.match(leaks('See `principles/x.md`.').warn.map((r) => r.message).join('\n'), /principles directory/);
  });

  it('still ignores inline code for non-path rules and fenced examples for path rules', () => {
    const bucket = leaks('Name `mission-bridge.md` as a literal.\n\n```\ndocs/example.md\n```\n');
    assert.deepEqual(bucket.fail, []);
    assert.deepEqual(bucket.warn, []);
  });
});

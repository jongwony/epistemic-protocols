# Verification & Packaging

## Static Checks

Run the static checks before commits:

```bash
node scripts/static-checks/static-checks.js .
```

**The scripts are the check inventory.** `static-checks.js` names the layer files it runs, and each layer file's `CHECKS` list is what runs; what each check does, which files it walks, and what it treats as fail versus warn are read from those files themselves. A prose inventory here would be a hand-maintained copy with nothing re-running it: correct on the day it was written, then quietly asserting an earlier reading of a file that has since moved — and a reader who trusts it stops at a contradiction the script never raised.

What this page carries instead is the part the script does not: why a check exists where the reason is not obvious from its code, and what to do when one fires.

### Why certain checks exist

- **codex-manifest-sync** — `version-staleness` reads only the Claude manifest's version, so a Codex manifest left at the old version passes it; that miss is how the "version bump missed codex-plugin" drift kept recurring.
- **framing-readout-enforcement** — protocol surfacing is a framing readout of the work in play, not a progress meter, and a progress-bar glyph in a core protocol `SKILL.md` is the mechanical trace of that drift. Utility skills may draw bars and are out of scope.
- **routing-index-contract** — enforces the routing contract (structure plus pointers) rather than mirrored content, so protocol drift is caught without re-creating the co-change chain that mirroring the protocol table into an instruction file would impose.
- **emit-load-discipline** — a packaged `SKILL.md` cannot reach an output style at runtime, so a protocol's round-composition and form-feedback rules must be inscribed in its own `## Rules` section. The check guards that the labels `REQUIRED_RULES` names exist there; whether the wording is still right is review's, and the audit is the "Round composition / Form feedback wording change" row in [co-change.md](co-change.md).
- **lean-definition** — a Definition block authored in Lean 4 is a contract only if it elaborates, so what the block declares is the elaborator's to judge, and what text matching cannot establish — declaration ownership, axioms, how TOOL GROUNDING annotates and hands off — is the checked-in audit's (`lean/Audit/`, run as `lake lint`). The check orchestrates that run and keeps only what is text. What it enrolls and rejects is read from `scripts/static-checks/lean-bridge.js` and `lean-contract.js`, what the audit reads from `lean/Audit/`, and the order of the stages from `checkLeanDefinition` in `lean-bridge.js`, which runs the syntax audit and the standalone block elaboration and then `check` in `lean-contract.js` for the package stages; [formal-blocks.md](formal-blocks.md) §Lean Notation says why that order. With no toolchain reachable it warns that elaboration was not run rather than passing. Whether the model realizes the elaborated contract at runtime stays with `/realize`.
  - **Domain.** lean-definition defends what an author writes in the repository — the SKILL.md Lean blocks, the Theorems and shared modules, and the tracked files that select how they build (`lakefile.toml` or a `lakefile.lean`, the `lean/` tree's layout) — as `checkLeanDefinition` reads them on a fresh checkout; `check` in `lean-contract.js`, the standalone entry point, reads the same build-selecting files and the blocks' GROUND and TOOL GROUNDING copies against the canonical modules, and runs the package stages without the text preflight or the standalone block elaboration. Local machine state — a stale or partial `.lake`, a hand-picked selection of modules to replay, a CLI invoked other than as the check invokes it — and a compromised toolchain or environment are outside it; where a check also fails closed on one of them, that is not a defended case. The text preflight that runs without a toolchain is best-effort: where a toolchain is present Lean's parser, through the syntax audit, is the authority, the preflight's tokenizer reading Lean text only approximately, and with no toolchain only the warn verdict rests on it.
  - **Two readers, one meaning.** The runtime model reads a block's text as Lean's standard syntax and the names it knows; Lean reads whatever the block makes those mean. A notation, a macro, an option, an opened namespace, an instance, or a declaration that takes a name the reader already knows can make Lean read `||` as `and`, `==` as always `true`, or `decide` as a function that always returns `true`, while the text still reads as the core meaning, and every guarantee can still prove. Two checks close named shapes of that change, and what each admits or rejects is read from its declarations rather than restated here. The syntax audit (`lean/Audit/Syntax.lean`, run as `lake exe syntax-audit`) reads each source with Lean's own parser against core Lean's parser tables, never elaborated — a text token scan cannot be the authority here, because a tokenizer of its own reads a different text than Lean does; it admits the kinds `allowedKinds` names, every core term form except those `walk` excludes (`contextSwitchKinds` and the quotation kinds), the namespaces `openableNamespaces` names, the instance and namespace shapes its `command` and `declaration` checks state, and no name part that mixes Latin letters with Greek or Cyrillic ones (`mixesScripts`); a lookalike within one script is not read. The shadowing rule (`lean/Audit/Check.lean`, `auditShadowing` with `bareNames` and `aliasMethod`) reads the elaborated environment — the declarations an author wrote, structure fields included, with a type the block copies from GROUND read as the block declares it (`resolvePrefix`); `aliasMethod` follows the head constant of each definition's own body, looking a prefix up by its unmangled name, so a private alias, and a type reached only by unfolding further (`id (List Nat)`, a `let` body, an applied alias such as `Id (List Nat)`), are outside it. Both compare declarations and their names; neither reads how a name resolves at the place it is used — scope opened inside a declaration's body, a local binder or `variable`, a local instance, a receiver's type, an alias's arguments, a parent structure — so a meaning reached that way is outside what they establish.
  - **Kernel replay.** A build that switched the kernel check off, from an option the Lean sources never show (a `lakefile.toml` argument, for one), can carry a proof of `False` that the audit's axiom readout does not show, since that proof rests on no axiom. After the build, `lake exe kernel-replay` (`lean/Audit/Replay.lean`) replays the built modules (`replayModules` in `lean-contract.js`) through Lean's kernel, as the toolchain's `leanchecker` does but in one process, and a declaration it cannot vouch for fails the check. It re-checks every proof whatever options built it; it does not establish a meaning that build options — `moreLeanArgs`, `plugins`, `leanOptions` — give the source, which the lakefile check below reads instead.
  - **Build options.** An argument `lakefile.toml` passes to Lean, a plugin, or a Lean option beyond `warningAsError` can change what Lean reads a source as while every source still parses and every proof still replays, and no Lean source shows it. So the tables that set how sources build hold only the keys `lakefileProblems` in `lean-contract.js` names, read over the TOML subset the file uses, and anything else stops lean-definition before the build; `lean-toolchain` names a release of the official Lean repository. A `srcDir` is read where the file writes it; an omitted one, which Lake resolves to the package root, is not.
- **version-staleness** — a plugin shipped with changed content under an unchanged version reaches users as the version they already hold, so a changed plugin must carry a higher `plugin.json` version than it had at the base its change lands on. That base is the merge-base with the pull request's base branch in CI, else with `origin/main`, else `HEAD`; measuring from it is what lets a clean CI checkout see a committed change, and it is why the `lean` workflow checks out full history. A branch that bumped in an earlier commit is not asked to bump again.
- **language-purity** — warn level under a Stage 1 surface posture. Promotion to fail is gated on Stage 2 retention evidence accumulating across multiple PRs and contributors, not on a single clean run.

### Repair

When a check fires, the fix is usually one of these:

| Check | Repair |
|---|---|
| `codex-manifest-sync` | Bump the Codex manifest to the Claude version in the same commit |
| `framing-readout-enforcement` | Delete the progress-bar glyph from the protocol `SKILL.md` |
| `lean-definition` | Restore a shared section — GROUND, or the vocabulary opening TOOL GROUNDING — to its canonical module's text, and change the canonical module when the vocabulary itself changes; annotate `.converge` as an interaction; drop a realization restated at the head of a description; wire a `dispatch` operation into the declaration that decides when it hands off; prove or remove the `sorry`; give an axiom judgment in the block a doc comment saying what is judged, and a `Nonempty` instance for its type in the Theorems module that uses no judgment's value; restate any other `axiom` as a judgment or a parameter; move an in-block proof or a doc-comment statement to `lean/EpistemicProtocols/<Namespace>/Theorems.lean` as a theorem stated and proved together; make a public theorem there say something about the contract, or make it `private`; write a construct the syntax audit rejects in syntax its allowlist admits, or add the node kind to that allowlist once it is checked to extend no syntax and switch no option or namespace; rename a declaration that shadows a core or GROUND name; when the kernel replay rejects a module, remove what let its build skip the kernel — an option passed in `lakefile.toml`, a stale or partial `.lake` build — or rename a declaration two modules carry differently; fix the error the message quotes — `check` in `scripts/static-checks/lean-contract.js` (`node scripts/static-checks/lean-contract.js check .`) runs the Lean stages on their own, and `checkLeanDefinition` in `lean-bridge.js` is the whole check; `lake test` runs the audit's own fixtures |
| `packaged-agent-contract-sync` | Sync the drifted surface — agent or `SKILL.md` — named in the message |
| `version-staleness` | Bump the named plugin's `.claude-plugin/plugin.json` above its version at the base the message names, and its `.codex-plugin/plugin.json` to match; with no base (a shallow CI checkout), fetch full history |
| `routing-index-contract` | Restore the Protocol Index routing pointers (`route/README.md`, `SKILL.md`, `README`), or remove the reintroduced inline catalog |

## Tests

The command is in `CLAUDE.md` §Development, with the note on why the
static-check test takes its own invocation.

`scripts/package.test.js` enforces the hand-maintained expected release-ZIP list; the static suite does not inspect that list, so a skill missing from it fails here and nowhere else.

## Review Criteria Not Yet Static Failures

Use these during protocol edits and reviews. Do not promote them to static failure until a pilot protocol shows the criterion is stable with low false positives.

- Residual unknowns are declared with disposition. Empty residuals must be explicitly declared; silent absence is not enough.
- A Lean contract's definitions against its guarantees: `node scripts/lean-mutants.js <SKILL.md>` changes one site of the block's definitions at a time — which changes, `lean/Audit/Mutants.lean` says — rebuilds the Theorems module against each, and lists the changes no guarantee notices. A block deliberately states no theorem for what a reader takes from its definitions, so a survivor is not a defect by itself: the reviewer judges whether the behavior it changes is one the contract promises, and only that judgment adds a theorem.
- These checks compile invariants only: do not freeze horizon content, philosophical lens choice, or broad exploratory context into runtime/static requirements.

## Packaging Contract

`scripts/package.js` uses one deterministic `SKILL.md` archive builder for both the GitHub Release and Codex submission ZIPs. Read the script for what it strips, includes, and overrides; the constants it defines — the description-length threshold, the line-count guideline, the submission set — are defined there and are not restated here.

Two properties are worth knowing before reading it, because neither is obvious from the code alone:

- **A `SKILL.md`'s body is preserved verbatim; its frontmatter is not.** `transformSkillMd()` parses the frontmatter, drops the strip-fields, and reserializes it, so the packaged file is not byte-identical to the source. Everything below the frontmatter is passed through unchanged — the packaging never rewrites the contract text — so what a runtime user reads there is what the repository holds.
- **The packaged description is the `SKILL.md` description.** The build fails on a description over the packaged limit, and `package.test.js` asserts both that each packaged description equals its source and that it fits that limit — so an over-limit description is shortened at its source.

## Runtime Contract Surfaces

`artifact-self-containment` does not inspect source prose in isolation. It checks the runtime-contract view that users actually encounter: the packaged `SKILL.md`, the plugin `description` metadata, and the packaged support entries a `SKILL.md` loads or links to.

The boundary this enforces — which surfaces may be depended on from a packaged runtime contract, and which are governance surfaces that may not — is stated in `AGENTS.md` §Settled Directions (Surface authority order), and the claim-strength buckets those surfaces fall into are in `AGENTS.md` §Runtime Contract.

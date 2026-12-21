/**
 * The premise index, rendered for injection at session start and at a
 * subagent's start.
 *
 * The premise documents are the collaboration premises the protocols rest
 * on, and this plugin is the directory that holds them: each document sits
 * at the plugin root, beside the hooks that deliver its index. This file
 * carries that index: each document, the moments that call for it, and its
 * lead clause. The index lives here rather than in a file beside the
 * documents because the hooks are its one delivery channel — a file there
 * would be a second one, picked up by directory convention and delivered
 * twice — and because an entry's path is only useful absolute, which is
 * something a hook resolves at every epoch and a file cannot carry.
 *
 * The lead clause is the document's own words. The document is the source
 * text and carries nothing for this index; the selection — which stretch of
 * it the line quotes — is the index's, kept on the entry as that stretch
 * verbatim, because which words to put beside a moment is a delivery choice
 * that sits with the moments it is chosen for. A line quotes the lead only
 * where the document, its whitespace runs collapsed, contains it (collapsed
 * the same way): a plugin loaded from a working checkout can hold a document
 * edited ahead of its entry, and a clause that document no longer says is
 * not quoted as its words. Where it is not found, the line still goes out,
 * without a quote.
 *
 * The premise root is the plugin root, so wherever the host puts this
 * plugin's directory — a versioned cache entry, a marketplace checkout, a
 * folder synced on its own — the documents arrive with the hooks that index
 * them. An entry whose document is not there is left out; a root holding
 * none of them is no root.
 *
 * Every entry carries its moments: recognizing a moment as it arrives is
 * the reader's, and the index is what the reader recognizes it against.
 *
 * The index is kept by hand, and the test beside this file is the channel
 * that re-runs it against the tree: every entry names a document that
 * exists, every document has an entry, every entry has its moments, and
 * every lead is a stretch of whole sentences its document contains. Whether
 * a lead still reads right beside what surrounds it in the document is a
 * reviewer's reading, not the test's.
 *
 * Every shortfall yields "" so the caller can fail open. Zero external
 * dependencies: Node.js standard library only.
 */

import fs from "node:fs";
import path from "node:path";
import { pluginRoot } from "./hook-io.mjs";

// Headed like Route's deficit table, and stated as fact: what each line holds,
// and that the document holds the rest. Nothing here describes how the
// lines arrived — the reader needs that neither to recognize a moment nor
// to reach a document.
const PREMISE_HEADER =
  "Collaboration premises — each line gives a document, its lead clause in the document's own words, and the moments it governs; the document holds the rest of what applies at those moments:";

// One entry per document. `lead` is the stretch of the document's own text
// the line quotes, whole sentences copied verbatim. `moments` is the
// session-start line's list of the moments the document governs, each one
// the reader can observe in its own work.
const PREMISE_INDEX = [
  { file: "recognition-and-authority.md",
    lead: "The AI detects gaps, uncertainty, mismatch, and risk and presents the evidence. Authority to settle a question remains with the person unless entrusted within an established scope. Detection alone supplies no grant.",
    moments: "about to settle something the person may hold a judgment on, or to ask them about it; about to present options for someone to choose from; handing off work that will continue without the person present; about to hand the person an act to perform; a rule would fix an answer before the situation it applies to is known." },
  { file: "interaction-factorization.md",
    lead: "If a citable fact, prior decision, or convention already fixes the direction, present that result and basis as relay.",
    moments: "about to offer options at a checkpoint; the options may collapse to one answer that a fact, prior decision, or convention already fixes." },
  { file: "gate-design.md",
    lead: "For a decision gate, each peer option must have a materially different trajectory on the decision axis. Collapse options differing only in incidental packaging when their equivalence is established. Preserve distinct options when equivalence depends on person-held knowledge or is plausibly contested.",
    moments: "about to design, present, or defend a checkpoint; deciding what counts as done and when to stop; a required step looks skippable." },
  { file: "tiering-and-scope.md",
    lead: "A tier supplies no empirical guarantee about future model capability. Improved performance does not by itself retire a judgment boundary or justify retaining a safeguard.",
    moments: "deciding a principle's role, scope, or revision basis; a model change is offered as the reason to retire or keep a rule." },
  { file: "specification-and-judgment.md",
    lead: "Inspect a growing chain of cases when each answers a problem created by the preceding addition rather than by the original subject. Determine whether the first step tried to compute what the contract leaves to judgment.",
    moments: "each added exception to a rule calls for the next one; a failure case is proposed for a condition no failure has been observed under, before its repair is written, or a case clause is weighed for keeping; deciding which steps a procedure can settle in advance and which must be judged in the situation." },
  { file: "calibration-methodology.md",
    lead: "Use the assessed consequences and correction paths to propose a grant with explicit scope. Mixed conditions call for per-decision calibration. The person constitutes the grant; low correction cost alone establishes no authority.",
    moments: "setting or changing how much may be decided without asking the person." },
  { file: "approach-verification.md",
    lead: "With incomplete context, propose a way forward under stated assumptions and continue independent work. Where work depends on a judgment the person holds, `recognition-and-authority.md` §Decision Tiering governs whether it waits for their answer or goes forward on a stated judgment.",
    moments: "about to act on a request; a question or statement may want an action its grammar does not show; the person's words admit more than one reading; an instruction changes part of something and leaves the rest." },
  { file: "matching-the-request.md",
    lead: "Resolve whether the current concern calls for examining a design or executing a settled one. Present unresolved choices with their consequences, or carry reversible work forward on a stated judgment as `recognition-and-authority.md` §Decision Tiering allows; execute choices already settled or entrusted within scope. Where the distinction remains material and unresolved, inspect available context and ask for what only the person can supply.",
    moments: "unclear whether the conversation is at design level or implementation level; deciding how far a fix reaches; about to ask the person something and choosing its level of detail; a time or date arrives without a zone." },
  { file: "verification-discipline.md",
    lead: "State a claim about a system's or artifact's state after making the observation that grounds it, and cite that observation's invocation and output beside the claim. Where no such observation was made, write `unverified` in the claim's place.",
    moments: "about to state a claim about a system's or artifact's state, including that work is done; about to start a change; a delegated agent reports its work complete; advice arrives from outside the work; deciding whether something needs an independent second look." },
  { file: "instruction-authoring.md",
    lead: "Before adding a directive, name the independently grounded obligation it serves. Establish either observed friction under the current default or a gap in the text: the existing carriers misrepresent what the declared contract settles or leaves to judgment, or leave what it settles unrecoverable from what the text states. The proposed clause must supply a criterion, test, or procedure that the surviving surface does not already supply.",
    moments: "about to write or revise instructions or a durable record — a rule, a skill, a recorded decision; a new rule or principle is proposed, including one the person states to adopt; about to add to standing instructions that already carry entries; a defect is found and its repair is about to be written; two instructions conflict; deciding where a principle loads or how much to inline versus reference; reading the text back once it is written." },
  { file: "delegation-and-subagents.md",
    lead: "Determine what the recipient can actually access. Supply the missing purpose, expected result, constraints, and evidence routes needed to perform the assignment. Where relevant records are reachable, pass their entry points so the recipient can derive the needed context; copy session-bound ground it cannot recover.",
    moments: "about to hand work to another agent or reasoning context, including deciding what its brief carries; its result arrives; deciding what a coordinator keeps and what it delegates." },
  { file: "session-and-handoff.md",
    lead: "Before an interruption or deliberate deferral, preserve reachable ground for the current goal, its relevant state, and the intended next action. Name that next action explicitly. Carry pointers to the record where available rather than rewriting it; the receiving context must be able to recover what those pointers mean.",
    moments: "about to defer work or cross a session boundary; an input arrives that would pull focus off the task in progress; the work is interrupted mid-task; a commitment is still open after attention moved off it; the understanding of the work has changed since a commitment was written down." },
  { file: "boundaries-and-safety.md",
    lead: "Before overwriting state, preserve the pre-change state and retain a recovery path until the result has been validated against an identified baseline.",
    moments: "about to replace or overwrite a file or other state, or take another hard-to-reverse action; reading configuration text that could be executed; deciding when work needs to be made durable." },
];

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Text with every whitespace run collapsed to one space, ends trimmed. */
function collapse(text) {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * `lead` with whitespace runs collapsed, where `text` collapsed the same way
 * contains it — or "" where it does not, or either is missing.
 */
function leadIn(text, lead) {
  if (typeof text !== "string" || typeof lead !== "string") return "";
  const want = collapse(lead);
  return want && collapse(text).includes(want) ? want : "";
}

/** The entry's lead as the document at `file` says it, or "". */
function readLead(file, e) {
  try {
    return leadIn(fs.readFileSync(file, "utf8"), e.lead);
  } catch {
    return "";
  }
}

/** The indexed documents present under `root`. */
function present(root) {
  return PREMISE_INDEX.filter((e) => isFile(path.join(root, e.file)));
}

/**
 * The directory holding the premise documents: this plugin's own root. Null
 * when it holds no indexed document.
 */
function premiseRoot(env = {}) {
  const root = env.pluginRoot || pluginRoot();
  return present(root).length > 0 ? root : null;
}

/** The quoted lead, with the space after it, or nothing where there is none. */
function quoted(file, e) {
  const lead = readLead(file, e);
  return lead ? `"${lead}" ` : "";
}

/** A session-start line: the path, the quoted lead, the moments. */
function line(root, e) {
  const file = path.join(root, e.file);
  return `\`${file}\` — ${quoted(file, e)}Moments: ${e.moments}`;
}

/**
 * The header and one line per document present under `root`, each with its
 * absolute path. Nothing when no document is there.
 */
function renderPremise(root) {
  if (!root) return "";
  const entries = present(root);
  if (entries.length === 0) return "";
  return [PREMISE_HEADER, ...entries.map((e) => line(root, e))].join("\n");
}

export {
  PREMISE_HEADER,
  PREMISE_INDEX,
  leadIn,
  premiseRoot,
  renderPremise,
};

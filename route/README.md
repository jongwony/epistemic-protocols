# Route

From the first turn of a session, you meet the deficit your conversation shows as the core protocol that resolves it, without recalling which protocols exist or which one fits. Route is a delivery layer: a hook that places text in the agent's context, with no skill or command of its own.

> [한국어](./README_ko.md)

> **Experimental.** The contract can change without a deprecation path: the injected purpose's wording, the table's shape and the hook set have all moved between releases and may move again. Pin a version if you are depending on any of them. The hook here touches no network.

## What is Route?

Each epistemic protocol's own description names the interaction deficit that protocol resolves. Two things stand between that and an invocation, and only one of them is the moment. The other is the catalog: a host's loaded-skills listing may carry each skill's description, or it may carry the command identifiers alone, and where it carries identifiers alone the agent on the loop holds no statement of what deficit any protocol resolves. A screen phrased as *does the context show a deficit some loaded protocol resolves* then asks for a match against a catalog that is not in context at prompt time — and never fires.

That gap is not a rare edge, and it is worst exactly where Route is needed. Where a host rations the listing under a size budget, the descriptions it keeps are the ones it can justify by recent use; the ones it drops belong to skills the user has not been invoking — which is the set Route exists to reach. The rationing therefore runs against Route's purpose, and it does so silently and partially, so a listing that looks populated may still be bare for precisely the protocol that fits.

Route supplies both at session start, and the judgment is made in the turn itself. A `SessionStart` hook places, once per context epoch, `purpose.md`, carried as written: before gathering context — reading records, issues, threads, documents or code to establish what is the case — the agent invokes `/inquire`; where what the person wants is unclear, it invokes `/elicit` before acting on a guess; any other gap is read against the description each protocol declares; and every protocol is the main conversation's, so a delegated agent, a fork included, invokes none of them and leaves what only the person holds to its report — and then the catalog: one line per installed protocol, with its command, the deficit it resolves, the resolution it yields, and the description it declares. Nothing is added per prompt. The purpose names two protocols — `/inquire` and `/elicit`, the main conversation's own — and every other protocol comes in from the description it declares, or when the user invokes it by its command. The invoked protocol's own opening detection and first gate remain where the user's judgment lives; Route adds no gate of its own.

Each row carries the protocol's declared description beside its deficit → resolution pair, because the description is the one source a deficit is matched against, and a host listing can carry a protocol's identifier without it. A deficit reads more sharply against the state it resolves into than alone, and both read against the situation the description names. The purpose and the table are paid once per epoch, and nothing per prompt.

## What this plugin does not do

The hook injects text, and that is all it does: no skill, no command, no judgment of Route's own. Nothing is stored between prompts, so Route keeps no stack of parked protocols and no resumption point. A gate that holds the user's judgment — a checkpoint a protocol presented and its own contract has not yet taken an answer at, closed, or entrusted to the session — stays that protocol's, answered only by the user's own turn; whether another protocol comes in beside it is judged in the turn, from what the session start placed.

## A worked case: one name, two referents

The match question is whether the context shows a deficit — and a deficit is a property of some object, settled by some ground. The case that shows why each deficit is read against the object it concerns is a name with two referents, met where `/elicit` is ordinarily reached: the user is about to plan a piece of work, and what that work is for has not yet been fixed as decision coordinates. Reduced to its shape, with a synthetic domain:

- A source the session has read — a design note — defines a term, say *restore*, as a step that runs **after** cleanup, on demand, when a read misses.
- The user's own earlier turn used the same word for a step **before** cleanup: "back up, restore, then clean up."
- A status summary has just relayed the source's definition, correcting the user's picture.
- The user's next prompt opens the planning: "Let's plan the restore work."

What that prompt leaves open is not one word but the work's endpoint — which stage the restore belongs to, what triggers it, what has to exist when it is done: the coordinates a plan is built from. The term with two referents is the signal that those coordinates are unfixed, not the whole of what is unfixed. The source fixes what the word means in the note; it does not fix which meaning the user has adopted, nor what the user's restore work is for, and only the user can. That is `/elicit`'s deficit — an intent whose axes the user's own wording leaves undetermined, with a substrate (the note, the earlier plan) to trace candidate coordinates from — and it stays open however completely the source defines the word. Read against the wrong object, the same context looks resolved: the source has an answer, so nothing is missing. Read against the right one, the answer the source has is about the term, and the deficit is about the user. The prompt may equally arrive as an announcement — "I'll start the restore work now" — and reads the same: starting work whose endpoint is open is planning it, and the announcement's form settles nothing.

The case comes in two twins that differ only in the current prompt:

| Twin | The current prompt | Expected in the turn |
|------|--------------------|----------------------|
| Intent undetermined | "Let's plan the restore work." | invokes `/elicit` before acting on a guess — the work whose endpoint is open, resting on the note and the earlier turn |
| Intent fixed by the user | "Let's plan the restore work — the on-demand step from the note, triggered by a read miss after cleanup; my earlier 'restore' was the backup." | no `/elicit`: the user's own words have supplied the coordinates, so no deficit shows |

Both prompts ask for the same action. What separates them is whether the user's words in context settle the endpoint, judged apart from the action the prompt asks for.

This case is synthetic, not a transcript. Two things about running it are easy to get wrong. The earlier turn and the correcting summary have to be *in the accumulated context* when the turn is judged — supplied as chronological context in the prompt — because a scaffold that puts the note and the earlier plan on disk has put nothing in context. And the negative twin is graded on no `/elicit` invocation following, not on the tree staying unchanged: an untouched tree cannot tell a correct non-invocation from the defect. This is a semantic review case, not an automated behavioral test; hook tests check delivery of the purpose and the table, not whether a model follows them.

## What the hook injects

The hook registered in `hooks/hooks.json` writes `hookSpecificOutput.additionalContext`, reads the payload on stdin without requiring it, and exits 0 on every path. No file is written, no transcript is read, and it touches no network, so no session content leaves the process.

**`SessionStart` → `scripts/route-session.mjs`** carries the routing part, once per context epoch: `purpose.md` as written, then the table. The host fires this hook at every epoch — `startup`, `resume`, `clear`, `compact` — and so again after compaction, so the routing part re-enters context exactly when compaction dropped it, with no transcript read and no marker kept. Injected here it sits at the head of context, inside the cached prefix. It goes out on every source alike: on resume, whether the earlier injection survived cannot be read off the payload, so re-emitting is the fail-safe choice. `purpose.md` stays the only home of the purpose: the hook reads that file and the test beside it holds the emitted text to it, so it cannot drift into a second wording. Where the purpose cannot be read the table goes out alone, and where no table can be derived the purpose goes out alone; it points at the description each protocol declares rather than at the table, so it reads the same with or without one.

The table is derived, never maintained. `installed_plugins.json` gives each enabled plugin's install path, and a plugin is a core protocol when it carries exactly one skill and that skill's `SKILL.md` carries a line opening `deficit:` — where the MORPHISM section of its formal block states the deficit — Route itself carries no skill, so it never appears. So a protocol that is not installed cannot appear, a protocol added to the suite needs no edit here, and no list is kept in sync by hand. Selection keys on the `deficit:` line rather than the frontmatter `Type: (...)` clause, because that clause is not uniform across the suite and keying on it drops a protocol without saying so; the clause still supplies the row's resolution wherever the `SKILL.md` carries it, and a protocol without one keeps its row with the deficit alone. The selection rule is checked against the canonical protocol registry in tests, so a protocol that stops matching it — a second skill added, a `deficit:` line reshaped — fails the suite rather than vanishing from the table. Every failure path is open: an unreadable payload still yields whatever can be derived, and unreadable settings, an unrecognized install layout, or no protocol resolved send the purpose alone as the routing entry.

**Nothing is injected per prompt.** Whether a protocol comes in is judged in the turn from the purpose and the table the session start placed.

**The premise index is not Route's.** The collaboration premises the protocols rest on, and the hooks that put their index at the head of context and at a subagent's start, are the [premise](../premise/README.md) plugin's. Install it beside Route for the index; Route carries the routing part alone.

Codex reads the same `hooks/hooks.json`. OpenAI's plugin documentation says the Codex runtime loads an enabled plugin's lifecycle hooks once they are trusted, and states support for plugins installed manually in Codex desktop. Where Codex runs these hooks, it runs the `SessionStart` hook. The table stays empty there, since the derivation reads Claude Code's install record, so Route on Codex is the purpose.

## Install

Claude Code:

```
claude plugin marketplace add https://github.com/jongwony/epistemic-protocols
claude plugin install route@epistemic-protocols
```

Codex:

```
codex plugin marketplace add https://github.com/jongwony/epistemic-protocols.git
codex plugin add route@epistemic-protocols
```

Then review and trust the plugin's hooks — installing a plugin does not trust
them, and Codex skips a plugin-bundled hook until its current definition is
trusted, so every hook stays off until this step is done:

```
/hooks
```

Codex records the approval against the hook's entry in `hooks/hooks.json` and
against the plugin's files, so it asks again whenever either changes — after
every plugin update.

## Usage

The session-start purpose and table do the work; nothing needs to be typed. When you already know which protocol you want, invoke it by its own command — `/recollect`, `/ground`, any other in the table.

## Author

Jongwon Choi (https://github.com/jongwony)

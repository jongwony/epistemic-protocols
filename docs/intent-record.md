# Intent record — what a change in flight is for

A change in flight carries its direction in one record: what is wanted, why, under which constraints, and what is still open. The record is the unit's chart. The unit is one outcome: every issue that serves it — each change toward it, and each step or decision the outcome still waits on after a merge — belongs to the unit and reads the same record. A session that picks any of that work up reads the record there instead of being told, and work found later that serves the same outcome joins the unit and reaches the record without anyone's recall. `AGENTS.md` §Settled Directions, **Intent binding** names where this repository keeps the record and how a branch reaches it; an adopting project binds its own home and keeps this shape.

The record lives outside the tree. A file committed on the branch would sit in every diff, die at an unsettled moment, and reach no sibling branch working the same unit.

## Sections

Write these in order. Omit a section only when it would be empty, and say nothing in a section that another one already carries.

- **Problem** — the situation that made this change worth doing, in terms a reader outside the work can check. Cite the evidence: an issue, a pull request, a session id, an observed failure.
- **Proposed outcome** — what is true when the change has landed. Not the steps; the state.
- **Affected** — the surfaces, plugins, and pull requests this reaches, and the ones it deliberately does not.
- **Constraints** — what bounds the work: a value the author fixed, a cost being answered, a boundary the change must not cross. Each constraint says what it answers to, so a later reader can tell a decision from a habit.
- **Open questions** — what is not settled, and who settles it. An open question left here is visible to the next session; one left in a session is not.

## Lifecycle

- **Created** with the unit's first issue, or with the pull request where no issue anchors the change, before a session other than the author's picks the work up. The session filing an issue first looks for the record, open or closed, whose outcome the issue serves; a new record is written only where none does.
- **Revised** by a decision line on the record at the moment the direction changes — one line saying what was chosen, the reason in a clause, and what was set aside, each with why not in a clause. A decision does not rewrite the sections above; the line is what a later reader dates the change by, and it is the current direction, not its history: the derivation behind it goes to the commit that lands the change.
- **Regrouped** when Open questions has accumulated more lines than it holds questions — items written at different moments, from different sources, each standing on its own. The section is rewritten as the independent axes the unit must decide, each naming the items it absorbed, and every item that is not an axis is classified by why it is not: a projection stays as a value of the axis that determines it, and one belonging to a different object leaves with its destination stated. This is the one revision that rewrites a section, and it changes no direction — a direction changed while regrouping is its own decision line, written first.
- **Closed** when the unit holds no open issue, by the session that closes its last one — itself, or through the merge of a pull request it lands or watches, one it opened, reviewed or was asked to watch — or by the session orchestrating the unit. Every step the outcome calls for after a merge — a deploy, a verification — and every decision it waits on is an issue of the unit, filed before the merge it follows, so a unit with no open issue holds nothing the outcome still waits on, rather than only having merged. The session that closes an issue, itself or through such a merge, reads in the same pass whether the unit still holds an open one, and where none remains closes the record. Every close of the record leaves a closing note on it — what landed, the commits that carry its then-record and the pull requests that landed them, and what stays as knowledge. Before the close, an open question the outcome waits on becomes a decision issue, which keeps the unit open; one it does not wait on goes into the closing note. A record kept in a pull request body holds that pull request as its one item and closes with it, by the session that closes or lands that pull request or watches it.
- **Reopened** when an issue serving the same outcome attaches to the closed record. The session whose own act left the record holding an open issue — its attach of that issue, or a close of its own that left one open — reopens it, with a line naming that issue. Work found after the close that continues the outcome goes to the record it serves; only work toward a different outcome starts a successor unit, whose record links this one's closing note. A record left open with no open item, or closed while it holds one, is surfaced by the adopting project's own review rather than closed or reopened by a session that only finds it.
- **Kept.** The record is not deleted when the unit closes. While closed it indexes the then-record and a session reads it as history; reopened, it states the direction again.

## What does not go here

- **A then-record.** The derivation of a decision — the evidence weighed, the alternatives worked through, the provenance of a value — routes to the commit message (`AGENTS.md` §Settled Directions, Ledger binding). The decision line above keeps the choice, its one-clause reason, and each alternative set aside with why not, because a reader needs those to act — a later session meets a re-raised alternative here first; it does not carry the derivation, and the record points at the commits that do, which cite the decision line by its id rather than restating it.
- **A standing convention.** Anything that keeps binding after the close belongs on a surface that survives it: `AGENTS.md`, a file under `.claude/rules/`, or a packaged `SKILL.md`.
- **A transcript or a session dump.** The record carries the direction, not the deliberation that produced it. Point at the session and let the reader open it.
- **State.** Progress, status, and whether a check is green are read from their source at need, never copied here.

## Basis

The record earns its place under four conditions, and the lifecycle above is shaped to meet each: it is consulted whenever it would be relevant, so a session reads it before changing anything (constancy); it is reachable from where the session already stands, so the branch or pull request the session works on leads to it (accessibility); what it says is acted on without being re-derived, which is why it carries no state that could be stale (endorsement); and what it says was put there on purpose, which is why a decision line is written by the person who decided (past endorsement). The derivation and the sources are in the commit that landed this file.

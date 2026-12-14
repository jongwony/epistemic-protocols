# Premise

These documents state premises for structured human-AI collaboration. Adopt each for the scope it governs, with its prerequisites and point-of-need references available to the intended reader. The documents provide instructions; they do not enforce execution.

This directory is also a plugin: the documents sit at its root, beside the hooks that put their index in front of the agent. Wherever a host places the plugin's directory — a versioned cache entry, a marketplace checkout, a folder synced on its own — the documents arrive with the index that points at them.

## Adopting

- Install this plugin to deliver the premise index at session start and at a subagent's start (see [Install](#install)).
- Or copy or adapt selected premises into your own instruction system. Resolve their cited dependencies; a subset is coherent only when its obligations and required ground still reach its readers.

Avoid delivering the same index twice. When replacing a manual import with hook delivery, verify the new route before removing the old one.

## What the hooks inject

The hooks registered in `hooks/hooks.json` all write `hookSpecificOutput.additionalContext`, read the payload on stdin without requiring it, and exit 0 on every path. No file is written, no transcript is read, and none of them touches the network, so no session content leaves the process.

**`SessionStart` → `scripts/premise-session.mjs`** puts the index at the head of context once per context epoch — `startup`, `resume`, `clear`, `compact` — so it re-enters exactly when compaction dropped it. The index lives in `scripts/premise-index.mjs`: each document, the moments that call for it, and the document's lead clause. The hooks are its one delivery channel: a file beside the documents would be a second one, picked up by directory convention and delivered twice, and an entry's path is only useful absolute, which a file cannot carry. The lead clause is the document's own words, and which of them is the index's choice: each entry carries its lead as whole sentences copied verbatim from the document, which itself carries nothing for the index, and the hook quotes that lead into the line only where the document still says it — a document edited ahead of its entry gets its line without a quote. So a line reads as path, the document's own words, then the moments it governs, each one a moment the agent can observe in its own work. The premise root is this plugin's own root, so every path names a document that arrived with the hook. The test beside the index holds it to the documents in both directions, holds each lead to whole sentences its document says verbatim, and keeps the index under the host's 10,000-character cap for one injected context. An index that cannot be resolved is left out, and the session starts.


**`SubagentStart` → `scripts/premise-subagent.mjs`** puts the same premise index into a subagent's own context, before its first prompt. A subagent that starts fresh holds none of the session's context — no session-start hook runs for it, and its brief is what it knows — so without this it meets its moments with no index at all. A fork inherits the conversation, index included, and gets nothing here; any other agent type is taken as starting fresh. The output carries `additionalContext` and no other field.

Codex reads the same `hooks/hooks.json`. OpenAI's plugin documentation says the Codex runtime loads an enabled plugin's lifecycle hooks once they are trusted, and states support for plugins installed manually in Codex desktop. Where Codex runs these hooks, it runs every hook in this file, `SubagentStart` included, adding that hook's context to the subagent's.

## Install

Claude Code:

```
claude plugin marketplace add https://github.com/jongwony/epistemic-protocols
claude plugin install premise@epistemic-protocols
```

Codex:

```
codex plugin marketplace add https://github.com/jongwony/epistemic-protocols.git
codex plugin add premise@epistemic-protocols
```

An account that added the marketplace before premise existed refreshes it first — `claude plugin marketplace update epistemic-protocols` or `codex plugin marketplace upgrade epistemic-protocols`, or `git pull` in a local checkout added as the marketplace — or the install does not find premise.

On Claude Code, a route older than 0.29.0 installed beside it can also send the premise index, so the session can get it twice: update route with `claude plugin update route@epistemic-protocols`.

Then review and trust the plugin's hooks — installing a plugin does not trust them, and Codex skips a plugin-bundled hook until its current definition is trusted, so every hook stays off until this step is done:

```
/hooks
```

Codex records the approval against the hook's entry in `hooks/hooks.json` and against the plugin's files, so it asks again whenever either changes — after every plugin update.

## Verifying

Inspect the canonical index in [`scripts/premise-index.mjs`](./scripts/premise-index.mjs), then ask a fresh session to reproduce a complete entry and resolve its path. Compare the response with the current entry, including its trigger conditions. This checks what reached that session, not future sessions generally.

Start a fresh subagent and check that the same index reaches its context. Merely finding the document on disk establishes no delivery to a reader. Only remove an existing manual import or instruction-file pointer once the hook supplies the same reachable index; if delivery is absent, keep the working manual route while checking that the plugin is installed, enabled, and its hooks trusted.

## Adapting

An adopted premise governs within its declared scope. The adopting project's instruction surface states that scope and supplies the environment-specific bindings. For a disagreement about a general principle within that scope, reason from the adopted premise.

Keep project-specific values, artifacts, and conventions on project surfaces. A citation to a general premise must support the actual claim; it cannot lend general authority to an unrelated local choice. Conversely, a general premise must resolve for a reader without this repository's private context.

At revision, read each purportedly general sentence as such a reader. Move a project-dependent claim to its proper surface; preserve in general form any independent obligation that would otherwise be lost. Maintain the references needed to reach it before it binds.

## Evals

[`evals/premise/`](../evals/premise/README.md), outside this plugin, holds the premise application cases and the harness that measures whether a delivered premise is applied at its moment.

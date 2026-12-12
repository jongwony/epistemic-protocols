# Premise

These documents state premises for structured human-AI collaboration. Adopt each for the scope it governs, with its prerequisites and point-of-need references available to the intended reader. The documents provide instructions; they do not enforce execution.

This directory is also a plugin: the documents sit at its root, beside the hooks that put their index in front of the agent. Wherever a host places the plugin's directory — a versioned cache entry, a marketplace checkout, a folder synced on its own — the documents arrive with the index that points at them.

> **Experimental.** The hook set and the injected wording can change between releases. Pin a version if you are depending on either. Every hook here touches no network.

## Adopting

- Install this plugin to deliver the premise index and its supported point-of-need hooks (see [Install](#install)).
- Or copy or adapt selected premises into your own instruction system. Resolve their cited dependencies; a subset is coherent only when its obligations and required ground still reach its readers.

Avoid delivering the same index twice. When replacing a manual import with hook delivery, verify the new route before removing the old one.

## What the hooks inject

The hooks registered in `hooks/hooks.json` all write `hookSpecificOutput.additionalContext`, read the payload on stdin without requiring it, and exit 0 on every path. No file is written, no transcript is read, and none of them touches the network, so no session content leaves the process.

**`SessionStart` → `scripts/premise-session.mjs`** puts the index at the head of context once per context epoch — `startup`, `resume`, `clear`, `compact` — so it re-enters exactly when compaction dropped it. The index lives in `scripts/premise-index.mjs`: each document, the moments that call for it, and the document's lead clause, with the moments the matcher can also see marked for a second delivery (the `PreToolUse` hook below). The hooks are its one delivery channel: a file beside the documents would be a second one, picked up by directory convention and delivered twice, and an entry's path is only useful absolute, which a file cannot carry. The lead clause is the document's own words, and which of them is the index's choice: each entry carries its lead as whole sentences copied verbatim from the document, which itself carries nothing for the index, and the hook quotes that lead into the line only where the document still says it — a document edited ahead of its entry gets its line without a quote. So a line reads as path, the document's own words, then the moments it governs, each one a moment the agent can observe in its own work. The premise root is this plugin's own root, so every path names a document that arrived with the hook. The test beside the index holds it to the documents in both directions, holds each lead to whole sentences its document says verbatim, and keeps the index under the host's 10,000-character cap for one injected context. An index that cannot be resolved is left out, and the session starts.

**`PreToolUse` → `scripts/premise-tool.mjs`** delivers a premise entry a second time, at the tool call the matcher decides is its moment. The session-start index carries every document's moments: recognizing a moment as it arrives is the reader's, and the index is what the reader recognizes it against. A moment the host's tool matcher can also see — a named file tool touching a path of a given shape, a named agent tool being called — is delivered again here, at that call, without reading the call's content. This is a reinforcement rather than a gate: a hook's context reaches the model on the request after the call, so the call has run by the time the line is read, and the line says what the call was and quotes the document's lead clause for what is built on next. The moments, each defined beside the index: a change to an instruction surface — the project instruction file and its override, a rule, a principle, a skill, an agent definition, recognized by the normalized path's shape (`instruction-authoring.md`); work handed to another agent, or a message sent to one (`delegation-and-subagents.md` — the document itself says what changes with whether that agent can see the conversation, since a fork can). A file tool names its path in its input; Codex's `apply_patch` names each file on a header line of the patch it carries in `command`, and Codex reports its own agent tool under the same canonical `Agent` name. A shell command is not read: whether a command writes a file is a reading of its content, and that reading belongs to the reader, as does every other moment that needs the content read — whether a set of options genuinely diverges, whether an action can be undone, whether an agent's return is a report or a launch notice. Those stay on the session line alone: a hook that read them would couple the premise to one harness's tool set and move the judgment out of the reasoning it belongs to. The tool channel is the fast layer here, bound to a harness and expected to shrink as readers follow the session index unaided. On no match the hook writes nothing.

**`SubagentStart` → `scripts/premise-subagent.mjs`** puts the same premise index into a subagent's own context, before its first prompt. A subagent that starts fresh holds none of the session's context — no session-start hook runs for it, and its brief is what it knows — so without this it meets its moments with no index at all. A fork inherits the conversation, index included, and gets nothing here; any other agent type is taken as starting fresh. The output carries `additionalContext` and no other field, as the tool hook's does, since Codex fails a `PreToolUse` hook that returns `suppressOutput` and drops its context.

Codex reads the same `hooks/hooks.json` and runs every hook in it, `SubagentStart` included, adding that hook's context to the subagent's.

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

Then review and trust the plugin's hooks — installing a plugin does not trust them, and Codex skips a plugin-bundled hook until its current definition is trusted, so every hook stays off until this step is done:

```
/hooks
```

Codex records trust against a hash of the hook's entry in `hooks/hooks.json` — the event and the command line, not the script the command runs — so this recurs whenever that entry changes.

## Verifying

Inspect the canonical index in [`scripts/premise-index.mjs`](./scripts/premise-index.mjs), then ask a fresh session to reproduce a complete entry and resolve its path. Compare the response with the current entry, including its trigger conditions. This checks what reached that session, not future sessions generally.

Exercise a tool-call delivery moment supported by the installed host and check that the intended entry arrives at that moment. Merely finding the document on disk establishes no delivery to a reader. Only remove an existing manual import or instruction-file pointer once the hook supplies the same reachable index; if delivery is absent, keep the working manual route while checking that the plugin is installed, enabled, and its hooks trusted.

## Adapting

An adopted premise governs within its declared scope. The adopting project's instruction surface states that scope and supplies the environment-specific bindings. For a disagreement about a general principle within that scope, reason from the adopted premise.

Keep project-specific values, artifacts, and conventions on project surfaces. A citation to a general premise must support the actual claim; it cannot lend general authority to an unrelated local choice. Conversely, a general premise must resolve for a reader without this repository's private context.

At revision, read each purportedly general sentence as such a reader. Move a project-dependent claim to its proper surface; preserve in general form any independent obligation that would otherwise be lost. Maintain the references needed to reach it before it binds.

## Evals

[`evals/`](./evals/README.md) holds the premise application cases and the harness that measures whether a delivered premise is applied at its moment.

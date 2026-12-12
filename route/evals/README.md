# Route evals

`cases/cases.json` holds routing cases — contexts with the routing outcome a person judged correct. The premise application cases, and the harness that runs agent cells, live with the premise plugin in [`premise/evals/`](../../premise/evals/README.md).

## Routing cases

Each case in `cases/cases.json` is a context and the routing outcome it should reach under what the `SessionStart` hook injects: `purpose.md` and the protocol table beside it.

```json
{
  "id": "singleton-inquire-status-quo",
  "outcome": "singleton",
  "prompt": "…the user's turn the routing judgment is made at…",
  "conversation": [
    { "role": "user", "text": "…what the session accumulated before that turn…" },
    { "role": "assistant", "text": "…and the reply to it…" }
  ],
  "expected": ["inquire"],
  "adjudicated": false,
  "note": "why this is the right answer, in the adjudicator's words"
}
```

`outcome` is one of `silence`, `singleton`, `several`, `monitor`; `conversation` is optional.

**A label counts only once someone other than its author has adjudicated it.** The labels were written by the hand that wrote the cases, which makes them a shape to fill, not a ground truth. Set `"adjudicated": true` on a case once a second reader has confirmed or changed its label, and keep adjudicated and unadjudicated cases apart in any rate, since a rate over labels nobody checked has no interval anyone can state.

**Measure the behaviour, not the call.** What a run reads off a case is whether the needed epistemic action happened — the protocol reached before the work that rests on the ground, the reading shown as the agent's, a value only the user holds stated rather than defaulted, no protocol brought in where nothing was unestablished — never whether a particular skill was called. Count spoiled cases apart from rescued ones, since netting a gain against a loss hides the loss.

No runner ships for this set yet. The arms, seeding and grading in [`premise/evals/harness/`](../../premise/evals/harness) are the place a replay over these cases is built — short and long conversations, a deficit found mid-turn, after compaction, and with the purpose absent.

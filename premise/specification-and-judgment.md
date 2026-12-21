# Specification and Judgment

Use this document to distinguish what a specification determines from what it leaves to judgment. `recognition-and-authority.md` supplies the live-ground and authority constraints.

## Determinate and Indeterminate Steps (Architectural)

A **determinate** step has an outcome fixed by the specification for its inputs. State the procedure and its outcomes, including failure cases within the declared input domain.

An **indeterminate** step requires judgment the specification does not settle. State its subject, relevant evidence, and required output form without writing in its answer. This is a boundary of the contract under examination, not a claim that no possible procedure could ever address the question.

Assess determinacy against that contract and its ground, rather than the difficulty of a case or the capability of the reader. Better performance does not by itself establish that a formerly open judgment is now fixed.

## What a Type Layer Does on the Indeterminate Side (Architectural)

A type can constrain the form a judgment takes and the material it ranges over. Downstream handling can rely on those declared forms; it cannot infer semantic correctness merely from their being inhabited.

Narrow the carrier only as far as the obligation requires. Preserve independently necessary distinctions, including a constant value when holding it fixed is itself the invariant. Remove repeated content that carries no independent obligation.

Keep the substantive answer runtime-bound. An explicit withdrawal, deferral, or inability-to-assess path may preserve state or termination obligations without deciding the judgment on the user's behalf.

## Unobserved Failure Cases (Architectural)

When a failure case is proposed for a condition with no observed failure, establish from the evidence whether the condition lies within the declared input domain of what the obligation governs and what fails if it occurs, preserving any limitation the evidence leaves rather than simulating a result.

Where the domain includes it, the step is determinate: derive the repair from the obligation across that domain. Where the specification does not settle whether the domain includes it, the step is indeterminate: narrowing the domain or extending the specification to it is a judgment that stays with its holder.

Whether a clause is being written or repaired, a case with no observed failure, whose failure does not arise on every ordinary use of the step the obligation governs, can be left to a multi-turn exchange. Leave it there where the principle that remains, with the evidence the reader has or receives, makes the case recognizable in the exchange — to the reader in what the environment returns, or to the person in what the reader reports under `recognition-and-authority.md` §Decision Tiering — so the turn that recognizes it can handle or correct it before an effect that turn could not undo. State the obligation as that principle, repairing it where it does not yet carry the obligation, and remove the case-specific handling it makes unnecessary, an existing case clause included; the case alone then calls for no narrowing or extension. A principle that would extend the specification over a domain it has not settled is itself an extension and stays with its holder, and a turn that needs the person while the reader runs without them is not available.

## Cases in Place of a Judgment (Architectural)

Inspect a growing chain of cases when each answers a problem created by the preceding addition rather than by the original subject. Determine whether the first step tried to compute what the contract leaves to judgment.

Repair that error by removing the surrogate answer and its dependent machinery. Retain the subject, evidence, narrowed carrier, and independently required state or termination handling. Instruct the reader to judge; if the needed capability or evidence is absent, preserve that limitation rather than simulating a result.

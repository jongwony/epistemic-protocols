/-! A contract that breaks the audit's contract-side rules. -/

namespace Bad

structure Tag where
  n : Nat

/-- Judge the tag of a number. -/
axiom tagOf : Nat → Tag

axiom undocumented : Nat

/-- Judge an element of the empty type. -/
axiom never : Empty

theorem inContract : True := trivial

-- Shadows the core `decide` with its own type.
def decide (p : Prop) [Decidable p] : Bool := true

-- Shadows the core `discard` with another type: a different type is reported all the same.
def discard (n : Nat) : Nat := n

end Bad

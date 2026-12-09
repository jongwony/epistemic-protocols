import EpistemicProtocols.Ground

/-! A contract that breaks the audit's contract-side rules. -/

-- A root constant named like the contract's namespace: the source still opens `Bad`, so every
-- declaration below is still written bare inside it.
def Bad : Nat := 0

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

-- Shadows `decide` one namespace deeper: inside `namespace Sub` the text writes it bare.
namespace Sub
def decide (p : Prop) [Decidable p] : Bool := false
end Sub

-- Shadows `Classical.em`, which a block reads under `open Classical in`.
def em (p : Prop) : Prop := p

-- Dotted under a type: the rule reads no bare `set` for it, so it reports no shadow of
-- `MonadStateOf.set`. Inside the body of another `Tag.` declaration Lean would read a bare `set` as
-- this one; the rule does not read that spelling.
def Tag.set (t : Tag) (n : Nat) : Tag := { t with n }

-- A type the block declares under a core namespace's name: a sibling declaration in `Bad` writes
-- `Function.comp` and Lean reads this one, where the runtime reader reads the core `Function.comp`.
structure Function where
  n : Nat
def Function.comp (f : Function) : Function := f

-- A method on an alias of a core type: dot notation `c.length` reads it, not `List.length`.
abbrev Ctx := List Nat
def Ctx.length (_ : Ctx) : Nat := 42

-- A declaration dotted under a function is no method on an alias: no value has `next` as its type,
-- so dot notation never reaches `next.inj`, and the rule reports nothing for it.
def next (n : Nat) : Nat := Nat.succ n
def next.inj (n : Nat) : Nat := n

-- A method on an alias of a function type: dot notation `p.comp` reads it, not `Function.comp`.
abbrev Pred := Nat → Prop
def Pred.comp (p : Pred) (_f : Nat → Nat) : Pred := p

-- A chain of aliases: dot notation on an `Outer` value tries `Inner.size` on the way to `List`,
-- and on an `Inner` value tries `List.length`.
abbrev Inner := List Nat
abbrev Outer := Inner
def Inner.size (_ : Inner) : Nat := 7
def Outer.size (_ : Outer) : Nat := 8
def Inner.length (_ : Inner) : Nat := 9

-- An alias of a core definition that has the method itself: `StateT.run`, before what `StateT`
-- unfolds to.
abbrev Machine := StateT Nat Id
def Machine.run (_ : Machine Nat) : Nat := 0

-- A method on an alias whose type has no method of that name: nothing to shadow.
abbrev Pair := Nat × Nat
def Pair.total (p : Pair) : Nat := p.1 + p.2

-- `protected`: never reached by its last component alone, so not a shadow of the core `id`.
protected def id (n : Nat) : Nat := n

-- A field the block names under a core namespace's name: `Classical.em` written in the block is
-- this projection for Lean, the core `Classical.em` for the runtime reader.
structure Classical where
  em : Nat

-- A field of a `private` structure: `Packet.id` is reached through the structure's private
-- name, so its field is not the bare `id`, and nothing is shadowed.
private structure Packet where
  id : Nat

-- A method on the block's copy of a GROUND alias: in a generated module `Context` is
-- `Ground.Context`, an alias of `List`, so the method is read like `Ctx.length` above.
open Ground in
def Context.filter {P : Type} (c : Context P) (_ : Turn P → Bool) : Context P := c

end Bad

-- Declared after the namespace closes: the text names it bare at the root.
def discard (n : Nat) : Nat := n + 1

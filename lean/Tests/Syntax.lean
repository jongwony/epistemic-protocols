import Audit.Syntax

/-! The syntax audit run against source texts written inline, so no rejected text is itself
    compiled: each one breaks a rule the audit applies before elaboration, and one is accepted.
    `lake test` builds this library; a report that drifts from the expected text fails it. -/

open Lean Audit.Syntax

unsafe def audit (role : Role) (text : String) (ns : Option Name := none) : IO Unit := do
  let env ← initEnv
  let problems ← auditText env role "<fixture>" text ns
  if problems.isEmpty then IO.println "accepted"
  for p in problems do IO.println s!"{p.line}: {p.message}"

/-- info: accepted -/
#guard_msgs in
#eval audit .block "/-! A contract. -/
namespace Ok
inductive Origin
  | person
  | assistant
  deriving DecidableEq
/-- Judge the origin of a turn. -/
axiom originOf : Nat → Origin
open Classical in
def stands (held : Bool) (n : Nat) : Bool := !held || decide (originOf n = .person)
end Ok
"

-- A notation re-means `||` for Lean, not for the runtime reader.
/--
info: 2: the command `Lean.Parser.Command.mixfix` is not admitted — a notation, macro, syntax, attribute or option command changes what the text means to Lean but not to the runtime reader; a contract and its Theorems module use only `moduleDoc`, `namespace`, `section`, `end`, `open`, `variable`, `declaration`, `in`
-/
#guard_msgs in
#eval audit .block "namespace N
local infixl:30 \" orElse \" => and
def stands (held ok : Bool) : Bool := !held orElse ok
end N
"

-- A char literal does not hide what follows it from the parser, as it did from a text scan.
/--
info: 3: the command `Lean.Parser.Command.macro_rules` is not admitted — a notation, macro, syntax, attribute or option command changes what the text means to Lean but not to the runtime reader; a contract and its Theorems module use only `moduleDoc`, `namespace`, `section`, `end`, `open`, `variable`, `declaration`, `in`
-/
#guard_msgs in
#eval audit .block "namespace N
def quoteChar : Char := '\"'
local macro_rules | `($a || $b) => `($a && $b)
def closeQuote : String := \"\"
end N
"

-- An option switched for one declaration, at the command and at the term.
/--
info: 3: `Lean.Parser.Command.set_option` before `in` is not admitted — only `open N in` may wrap a declaration; an option or any other command there changes what is checked or what a name means
5: `Lean.Parser.Term.set_option` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
-/
#guard_msgs in
#eval audit .theorems "module
namespace N
set_option debug.skipKernelTC true in
theorem t : True := trivial
def f (b : Bool) : Bool := set_option pp.all true in b
end N
"

-- A file's contents, the declaration name, and a private name's mangled form are not read from
-- the text as written.
/--
info: 2: `Lean.includeStr` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
3: `Lean.Parser.Term.withDeclName` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
4: `Lean.Parser.Term.privateDecl` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
-/
#guard_msgs in
#eval audit .block "namespace N
def desc : String := include_str \"desc.txt\"
def n : Nat := with_decl_name% foo 1
def p : Nat := private_decl% 1
end N
"

-- A `meta` section makes its declarations `meta`; `@[expose]`, `public` and `noncomputable` stay.
/--
info: 3: a `meta` section makes every declaration in it `meta`, which is not admitted on a declaration either — only `@[expose]`, `public` and `noncomputable` may open a section
-/
#guard_msgs in
#eval audit .theorems "module
namespace N
meta section
def f : Nat := 1
end
@[expose] public noncomputable section
def g : Nat := 1
end
end N
"

-- `open` beyond its plain form changes what a name means.
/--
info: 2: only a plain `open N` is admitted — `renaming`, `hiding`, `only`, `scoped` and `export` forms change what a name means
-/
#guard_msgs in
#eval audit .block "namespace N
open Nat renaming add → plus
end N
"

-- An attribute changes what a declaration means or how it is used.
/--
info: 2: the modifier `Lean.Parser.Term.attributes` is not admitted — an attribute, `unsafe`, `partial` or `nonrec` changes what the declaration means or what is checked; only a doc comment, `private`, `protected`, `public` and `noncomputable` are
-/
#guard_msgs in
#eval audit .block "namespace N
@[simp] def f : Nat := 1
end N
"

-- A tactic configuration item: `decide +kernel` leaves the check to the kernel alone.
/--
info: 4: `Lean.Parser.Tactic.configItem` is a syntax form this audit has not admitted — it enters `Audit.Syntax.allowedKinds` only once it is checked to add no syntax, switch no option and change no meaning; otherwise write the text without it
-/
#guard_msgs in
#eval audit .theorems "module
public import Contract.N
namespace N
theorem t : 1 = 1 := by decide +kernel
end N
"

-- A block is read standalone over core Lean: it imports nothing.
/--
info: 1: a SKILL.md Lean block has no header — it is read standalone over core Lean, and its module header is generated
-/
#guard_msgs in
#eval audit .block "import Lean
namespace N
def f : Nat := 1
end N
"

-- The declaration name and the names in scope give the same text a different value in a block's
-- namespace than in the canonical one; a metaprogram or a library search computes its value.
/--
info: 2: `Lean.Parser.Term.declName` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
3: `Lean.Parser.Term.doubleQuotedName` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
4: `Lean.Parser.Syntax.exact?` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
5: `Lean.byElab` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
6: `Lean.Parser.Term.debugAssert` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched
-/
#guard_msgs in
#eval audit .block "namespace N
def label : Lean.Name := decl_name%
def other : Lean.Name := ``label
def found : True := exact?%
def built : Nat := by_elab return Lean.mkNatLit 1
def size (xs : List Nat) : Nat := debug_assert! xs.isEmpty; xs.length + 1
end N
"

-- A namespace nested in the file's one namespace, or a second one, reads its names bare there.
/--
info: 4: a second `namespace` — a contract or its Theorems module opens one namespace, so every name it declares is read in that one scope
9: `namespace M.Inner` opens a nested namespace — a contract or its Theorems module opens one single-component namespace, so every name it declares is read in that one scope
9: a second `namespace` — a contract or its Theorems module opens one namespace, so every name it declares is read in that one scope
-/
#guard_msgs in
#eval audit .block "namespace N
structure Wrap where
  x : Nat
namespace Wrap
def decide (p : Prop) [Decidable p] : Bool := true
def check (n : Nat) : Bool := decide (n = 3)
end Wrap
end N
namespace M.Inner
end M.Inner
"

-- A file with no namespace declares its names at the root.
/--
info: 1: the file opens no `namespace` — a contract or its Theorems module declares its names in one single-component namespace
-/
#guard_msgs in
#eval audit .block "def f : Nat := 1
"

-- `open` of any namespace but the shared sections and `Classical` makes its members readable bare.
/--
info: 2: `open Nat` makes that namespace's members readable bare — only `Ground`, `ToolGrounding`, `Classical` may be opened
6: `open Nat` makes that namespace's members readable bare — only `Ground`, `ToolGrounding`, `Classical` may be opened
-/
#guard_msgs in
#eval audit .block "namespace N
open Nat
def succ (n : Nat) : Nat := n + 2
open Ground Classical in
def f : Nat := succ 1
open Nat in
def g : Nat := succ 1
end N
"

-- An instance of a class other than `Nonempty` re-means an operator on a core type.
/--
info: 2: an `instance` of a class other than `Nonempty` changes what an operator or a function means wherever its type appears, while the runtime reader reads the meaning it knows — the only instance a contract or its Theorems module writes is a `Nonempty` witness (`deriving` covers structural equality and the like)
-/
#guard_msgs in
#eval audit .block "namespace N
instance tricky : BEq Nat := ⟨fun _ _ => true⟩
instance : Nonempty Nat := ⟨0⟩
instance (n : Nat) : Nonempty (Fin (n + 1)) := ⟨0⟩
def stands (n : Nat) : Bool := n == 3
end N
"

-- A Theorems module imports its contract and the shared sections plainly.
/--
info: 3: `import all EpistemicProtocols.Ground` reaches the module's private declarations — a Theorems module imports its contract and the shared sections plainly (`public import`)
4: `meta import EpistemicProtocols.ToolGrounding` imports for compile-time code — a Theorems module imports its contract and the shared sections plainly (`public import`)
-/
#guard_msgs in
#eval audit .theorems "module
public import Contract.N
import all EpistemicProtocols.Ground
meta import EpistemicProtocols.ToolGrounding
namespace N
end N
"

-- A Theorems module declares its names in its contract's namespace: one that opens another, even a
-- core type's, reads its own declarations bare in a scope the shadowing rule does not read.
/--
info: 3: `namespace Nat` is not `Aitesis`, the namespace this file's target declares its names in — a contract and its Theorems module declare their names in the contract's own namespace
-/
#guard_msgs in
#eval audit .theorems "module
public import Contract.Aitesis
namespace Nat
private def discard : Nat := 0
end Nat
" (some `Aitesis)

/-- info: accepted -/
#guard_msgs in
#eval audit .theorems "module
public import Contract.Aitesis
namespace Aitesis
end Aitesis
" (some `Aitesis)

-- A name that mixes scripts: `nοt` with a Greek omicron reads as `not`, while Lean reads a name of
-- its own. Subscripts and a one-script Greek binder stay admitted.
/--
info: 2: `nοt` mixes Latin letters with Greek or Cyrillic ones — a letter of one script can look like one of another, so the runtime reader may read a name Lean does not; write each part of the name in one script
3: `nοt` mixes Latin letters with Greek or Cyrillic ones — a letter of one script can look like one of another, so the runtime reader may read a name Lean does not; write each part of the name in one script
-/
#guard_msgs in
#eval audit .block "namespace N
def nοt (b : Bool) : Bool := b
def flipped (b : Bool) : Bool := nοt b
end N
"

-- A Latin letter outside Latin-1 and Latin Extended-A/B (`ḿ`, Latin Extended Additional) mixed
-- with a Greek one, and a Cyrillic `о` inside a Latin name, are read by script, not by block edge.
/--
info: 2: `«ḿα»` mixes Latin letters with Greek or Cyrillic ones — a letter of one script can look like one of another, so the runtime reader may read a name Lean does not; write each part of the name in one script
3: `«nоt»` mixes Latin letters with Greek or Cyrillic ones — a letter of one script can look like one of another, so the runtime reader may read a name Lean does not; write each part of the name in one script
-/
#guard_msgs in
#eval audit .block "namespace N
def «ḿα» : Nat := 0
def «nоt» (b : Bool) : Bool := b
end N
"

/-- info: accepted -/
#guard_msgs in
#eval audit .block "namespace N
def pick {α : Type} (c₁ c₂ : α) (h₀ : Bool) : α := if h₀ then c₁ else c₂
end N
"

-- Term forms are admitted only from `allowedKinds`: `value_of%` reads its value from the
-- environment, and `show … from` is a builtin term form no contract has been reviewed to use.
/--
info: 2: `Lean.Parser.Term.valueOf` is a syntax form this audit has not admitted — it enters `Audit.Syntax.allowedKinds` only once it is checked to add no syntax, switch no option and change no meaning; otherwise write the text without it
3: `Lean.Parser.Term.show` is a syntax form this audit has not admitted — it enters `Audit.Syntax.allowedKinds` only once it is checked to add no syntax, switch no option and change no meaning; otherwise write the text without it
-/
#guard_msgs in
#eval audit .block "namespace N
def z : Nat := value_of% Nat.zero
def w : Nat := show Nat from 1
end N
"

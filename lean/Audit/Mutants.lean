import Lean

/-! The mutation-site finder the contract mutation readout reads (`scripts/lean-mutants.js`).

It parses one Lean Definition block with core Lean's parser tables, without elaborating it, and
lists the places where a one-token or one-branch change flips what a definition computes: a boolean
connective, a negation, a boolean literal, the branches of an `if`, and a bare constructor `.ctor`
returned by a `match` arm (an arm returning a constructor applied to arguments, or written
qualified, gives no site). A change that leaves the text as it was is no site. Only the bodies of `def`, `abbrev` and `instance` declarations are read — a
declaration's type, an `inductive`, a `structure`, an `axiom` or a `theorem` carries no computation
the readout mutates. Each site is a byte range of the block and the text that replaces it; the
readout splices it in and rebuilds, so whether a mutant is killed is the build's to decide. -/

open Lean

namespace Audit.Mutants

/-- One mutation: replace the bytes `[start, stop)` of the block with `replacement`. -/
structure Site where
  decl : String
  line : Nat
  label : String
  start : Nat
  stop : Nat
  original : String
  replacement : String
  deriving ToJson, FromJson, Inhabited

/-- The block text between two byte offsets. -/
def slice (text : String) (start stop : Nat) : String :=
  String.fromUTF8! (text.toUTF8.extract start stop)

/-- The byte range a syntax node spans in the block, when it carries source positions. -/
def range? (stx : Syntax) : Option (Nat × Nat) := do
  let s ← stx.getPos?
  let e ← stx.getTailPos?
  return (s.byteIdx, e.byteIdx)

/-- Swapped connectives: the node kind, the atom it carries, and the atom that replaces it. -/
def connectives : List (Name × String × String) := [
  (`«term_||_», "||", "&&"), (`«term_&&_», "&&", "||"),
  (`«term_∧_», "∧", "∨"), (`«term_∨_», "∨", "∧")]

/-- Dropped negations: the node kind and its atom. -/
def negations : List (Name × String) := [(`«term!_», "!"), (`«term¬_», "¬")]

structure Ctx where
  text : String
  fmap : FileMap
  decl : String

def mkSite (c : Ctx) (label : String) (start stop : Nat) (replacement : String) : Site :=
  { decl := c.decl, line := (c.fmap.toPosition ⟨start⟩).line, label, start, stop,
    original := slice c.text start stop, replacement }

/-- The right-hand side of a `match` alternative: its last argument. -/
def altRhs (alt : Syntax) : Syntax := alt.getArgs.back?.getD .missing

/-- The sites inside one declaration body. -/
partial def sites (c : Ctx) (stx : Syntax) : Array Site := Id.run do
  let mut out : Array Site := #[]
  match stx with
  | .ident _ raw _ _ =>
    let s := raw.toString
    if s == "true" || s == "false" then
      if let some (a, b) := range? stx then
        out := out.push (mkSite c "flip boolean literal" a b (if s == "true" then "false" else "true"))
    return out
  | .node _ k args =>
    if let some (_, atom, repl) := connectives.find? (·.1 == k) then
      for arg in args do
        if arg.isAtom && arg.getAtomVal == atom then
          if let some (a, b) := range? arg then
            out := out.push (mkSite c s!"swap {atom} for {repl}" a b repl)
    if let some (_, atom) := negations.find? (·.1 == k) then
      for arg in args do
        if arg.isAtom && arg.getAtomVal == atom then
          if let some (a, b) := range? arg then
            out := out.push (mkSite c s!"drop {atom}" a b "")
    if k == `termIfThenElse || k == `termDepIfThenElse then
      let thenIdx? := args.findIdx? fun a => a.isAtom && a.getAtomVal == "then"
      let elseIdx? := args.findIdx? fun a => a.isAtom && a.getAtomVal == "else"
      if let (some ti, some ei) := (thenIdx?, elseIdx?) then
        if let (some t, some e) := (args[ti + 1]?, args[ei + 1]?) then
          if let (some (ts, te), some (es, ee)) := (range? t, range? e) then
            let middle := slice c.text te es
            out := out.push (mkSite c "swap if branches" ts ee
              (slice c.text es ee ++ middle ++ slice c.text ts te))
    if k == ``Parser.Term.matchAlts then
      let rhss := (args.flatMap (·.getArgs)).filter (·.isOfKind ``Parser.Term.matchAlt) |>.map altRhs
      let ctors := rhss.filter (·.isOfKind ``Parser.Term.dotIdent)
      let texts := ctors.filterMap fun r => (range? r).map fun (a, b) => slice c.text a b
      for r in ctors do
        if let some (a, b) := range? r then
          let own := slice c.text a b
          let mut seen : Array String := #[]
          for other in texts do
            if other != own && !seen.contains other then
              seen := seen.push other
              out := out.push (mkSite c "swap match constructor" a b other)
    for arg in args do
      out := out ++ sites c arg
    return out
  | _ => return out

/-- The declaration kinds whose bodies are mutated. -/
def bodyKinds : List Name :=
  [``Parser.Command.definition, ``Parser.Command.abbrev, ``Parser.Command.instance]

/-- The body kinds of those declarations: what follows the signature. -/
def valueKinds : List Name :=
  [``Parser.Command.declValSimple, ``Parser.Command.declValEqns, ``Parser.Command.whereStructInst]

/-- The declared name of a declaration node, or `instance` for an anonymous one. -/
def declName (decl : Syntax) : String :=
  match decl.getArgs.find? (·.isOfKind ``Parser.Command.declId) with
  | some id => id[0].getId.toString
  | none =>
    match (decl.getArgs.find? (fun a => a.isOfKind nullKind && a.getNumArgs > 0 &&
        a[0].isOfKind ``Parser.Command.declId)) with
    | some n => n[0][0].getId.toString
    | none => "instance"

/-- The sites of one command: each `def`, `abbrev` or `instance` it declares, also under `… in`. -/
partial def commandSites (text : String) (fmap : FileMap) (cmd : Syntax) : Array Site :=
  if cmd.isOfKind ``Parser.Command.in then
    commandSites text fmap cmd[2]
  else if cmd.isOfKind ``Parser.Command.declaration then
    let decl := cmd[1]
    if bodyKinds.contains decl.getKind then
      let c : Ctx := { text, fmap, decl := declName decl }
      let all := decl.getArgs.foldl (init := #[]) fun acc a =>
        if valueKinds.contains a.getKind then acc ++ sites c a else acc
      all.filter fun s => s.original != s.replacement
    else #[]
  else #[]

/-- Parse a block and list its sites, or report the parser's first error. -/
def blockSites (env : Environment) (path : String) : IO (Except String (Array Site)) := do
  let text ← IO.FS.readFile path
  let ctx := Parser.mkInputContext text path
  let fmap := ctx.fileMap
  let (_, state, msgs) ← Parser.parseHeader ctx
  let mut st := state
  let mut log := msgs
  let mut out : Array Site := #[]
  repeat
    let before := st.pos
    let pmctx : Parser.ParserModuleContext := { env, options := {} }
    let (stx, st', log') := Parser.parseCommand ctx pmctx st log
    st := st'; log := log'
    if stx.isOfKind ``Parser.Command.eoi then break
    out := out ++ commandSites text fmap stx
    -- A command that consumed nothing would be parsed again forever.
    if st.pos ≤ before then
      return .error s!"Lean's parser made no progress at byte {before.byteIdx} — the block does not parse as written"
  if log.hasErrors then
    let first := log.toList.find? (·.severity == .error)
    return .error (← match first with
      | some m => m.toString
      | none => pure "parse error")
  return .ok out

end Audit.Mutants

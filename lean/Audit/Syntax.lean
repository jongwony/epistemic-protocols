import Lean

/-! The syntax audit, read from Lean's own parser before anything is elaborated.

A Lean source is read by two readers: Lean, and the model reading the SKILL.md block at runtime.
This audit narrows what a source may write, closing named shapes in which the two would read it
differently: each file is parsed with the running toolchain's builtin parser tables and the
syntax `Init` adds — no extension the text or its imports declare — and every node it yields is
checked against what this file admits, without elaborating a command. A node kind is admitted only
from `allowedKinds`, term forms included; a new one enters it by review. Closed here: a syntax
extension, an attribute, a modifier, an option, a term or tactic form not on the list (those
`contextSwitchKinds` names and quotations are reported with their reason), an `open` beyond its
plain form or of a namespace `openableNamespaces` does not name, a second or a multi-component
`namespace`, and an `instance` of a class other than `Nonempty`. A name the text writes that means a declaration of the
module's own is the environment audit's (`Audit.Check`, shadowing). How a name resolves where it
is used — a local binder, a local instance, a scope opened inside a declaration — is not read
here. A parse error is a problem as well: the parse is the reading this audit vouches for. -/

open Lean

namespace Audit.Syntax

/-- Which file is read: a SKILL.md Lean block as the runtime reader loads it (no header), a
    canonical shared module (`module` header, no imports), or a Theorems module (`module` header
    and imports, which the static check names). -/
inductive Role
  | block
  | shared
  | theorems
  deriving BEq, Inhabited, Repr

def Role.ofString? : String → Option Role
  | "block" => some .block
  | "shared" => some .shared
  | "theorems" => some .theorems
  | _ => none

structure Problem where
  line : Nat
  message : String
  deriving ToJson, FromJson, Inhabited, BEq

/-- One file's reading: the problems found, and the modules its header imports as Lean's parser
    reads them, for the caller to hold against the imports the file's role allows. -/
structure FileReport where
  path : String
  problems : Array Problem := #[]
  imports : Array String := #[]
  deriving ToJson, FromJson, Inhabited

/-- The commands a contract or its Theorems module is made of. -/
def commandKinds : List Name := [
  ``Parser.Command.moduleDoc, ``Parser.Command.namespace, ``Parser.Command.section,
  ``Parser.Command.end, ``Parser.Command.open, ``Parser.Command.variable,
  ``Parser.Command.declaration, ``Parser.Command.in]

/-- The declarations a `declaration` command may carry. `opaque` stays for a judgment in a block
    that has not taken the `axiom` form. -/
def declarationKinds : List Name := [
  ``Parser.Command.definition, ``Parser.Command.theorem, ``Parser.Command.abbrev,
  ``Parser.Command.axiom, ``Parser.Command.inductive, ``Parser.Command.structure,
  ``Parser.Command.instance, ``Parser.Command.opaque]

/-- The declaration modifiers that change no meaning and switch no check off. -/
def modifierKinds : List Name := [
  ``Parser.Command.docComment, ``Parser.Command.private, ``Parser.Command.protected,
  ``Parser.Command.noncomputable, ``Parser.Command.public]

/-- Term forms whose value is not read from the text as written — it depends on where they are
    elaborated (an option, an opened namespace, `unsafe`, the declaration name, the names in
    scope, the library a search runs over), on a file outside the text, or on a metaprogram they
    run — named so the report says why; `allowedKinds` admits none of them. -/
def contextSwitchKinds : List Name := [
  ``Parser.Term.set_option, ``Parser.Term.open, ``Parser.Term.unsafe,
  ``Parser.Term.withDeclName, ``Parser.Term.declName, ``Parser.Term.privateDecl,
  ``Parser.Term.debugAssert,
  ``Parser.Term.doubleQuotedName, ``Parser.Term.leading_parser, ``Parser.Term.trailing_parser,
  `Lean.includeStr, `Lean.byElab, `Lean.Parser.Syntax.exact?]

/-- A quotation builds syntax for a metaprogram; a contract has none. -/
def isQuotationKind (k : Name) : Bool :=
  match k with
  | .str _ s => s.endsWith "quot" || s.endsWith "Quot" || s == "quotSeq"
  | _ => false

/-- Every node kind a contract or its Theorems module may contain: the pieces of the commands and
    declarations above, the term forms, binders, match and structure instance pieces, and the
    tactics the Theorems modules use with their own pieces. Term forms are admitted from here like
    every other kind, not from the term category the running toolchain registers. A kind enters
    this list only once it is checked to add no syntax, switch no option and read its value from
    the text as written; a tactic configuration item (`decide +kernel`) is not one. -/
def allowedKinds : List Name := [
  -- commands and their pieces
  ``Parser.Command.abbrev, ``Parser.Command.axiom, ``Parser.Command.ctor,
  ``Parser.Command.declId, ``Parser.Command.declModifiers, ``Parser.Command.declSig,
  ``Parser.Command.declValEqns, ``Parser.Command.declValSimple, ``Parser.Command.declaration,
  ``Parser.Command.definition, ``Parser.Command.derivingClass, ``Parser.Command.docComment,
  ``Parser.Command.end, ``Parser.Command.extends, ``Parser.Command.in,
  ``Parser.Command.inductive, ``Parser.Command.instance, ``Parser.Command.moduleDoc,
  ``Parser.Command.namespace, ``Parser.Command.open, ``Parser.Command.openSimple,
  ``Parser.Command.optDeclSig, ``Parser.Command.optDeriving, ``Parser.Command.private,
  ``Parser.Command.protected, ``Parser.Command.noncomputable, ``Parser.Command.public,
  ``Parser.Command.opaque, ``Parser.Command.section, ``Parser.Command.sectionHeader,
  ``Parser.Command.structFields, ``Parser.Command.structParent,
  ``Parser.Command.structSimpleBinder, ``Parser.Command.structure,
  ``Parser.Command.structureTk, ``Parser.Command.theorem, ``Parser.Command.variable,
  -- term forms: each a notation or term the corpus writes, read from its text alone
  ``Parser.Term.anonymousCtor, ``Parser.Term.app, ``Parser.Term.arrow, ``Parser.Term.byTactic,
  ``Parser.Term.cdot, ``Parser.Term.depArrow, ``Parser.Term.dotIdent, ``Parser.Term.forall,
  ``Parser.Term.fun, ``Parser.Term.hole, ``Parser.Term.let, ``Parser.Term.match,
  ``Parser.Term.paren, ``Parser.Term.proj, ``Parser.Term.prop, ``Parser.Term.structInst,
  ``Parser.Term.subst, ``Parser.Term.syntheticHole, ``Parser.Term.tuple, ``Parser.Term.type,
  ``Parser.Term.typeAscription, `Lean.«term∀__,_», `Lean.«term∃__,_», `List.«term_<+:_», `«term!_»,
  `termDepIfThenElse, `termIfThenElse, `«term[_]», `«term_!=_», `«term_&&_», `«term_++_»,
  `«term_+_», `«term_::_», `«term_<_», `«term_==_», `«term_=_», `«term__[_]'_», `«term__[_]_?»,
  `«term_||_», `«term_×__1», `«term_×_», `«term_↔_», `«term_∈_», `«term_∉_», `«term_∧_»,
  `«term_∨_», `«term_≠_», `«term_≤_», `«term_⊕_», `«term{_:_//_}», `«term¬_», `«termΣ_,_»,
  `«term∃_,_»,
  -- term pieces: binders, match, let, structure instances
  ``Parser.Term.attrKind, ``Parser.Term.basicFun, ``Parser.Term.ellipsis,
  ``Parser.Term.explicitBinder, ``Parser.Term.fromTerm, ``Parser.Term.hygienicLParen,
  ``Parser.Term.implicitBinder, ``Parser.Term.instBinder, ``Parser.Term.strictImplicitBinder,
  ``Parser.Term.letConfig, ``Parser.Term.letDecl,
  ``Parser.Term.letId, ``Parser.Term.letIdDecl, ``Parser.Term.letPatDecl,
  ``Parser.Term.matchAlt, ``Parser.Term.matchAlts, ``Parser.Term.matchAltsWhereDecls,
  ``Parser.Term.matchDiscr, ``Parser.Term.namedArgument, ``Parser.Term.optEllipsis,
  ``Parser.Term.structInstField, ``Parser.Term.structInstFieldDef,
  ``Parser.Term.structInstFields, ``Parser.Term.structInstLVal, ``Parser.Term.sufficesDecl,
  ``Parser.Term.typeSpec, ``Parser.Termination.suffix,
  `Lean.binderIdent, `Lean.bracketedExplicitBinders, `Lean.explicitBinders,
  `Lean.unbracketedExplicitBinders, `Lean.«binderPred∈_», `Lean.cdot, `Lean.cdotTk,
  -- tactics and their pieces
  ``Parser.Tactic.allGoals, ``Parser.Tactic.assumption, ``Parser.Tactic.cases,
  ``Parser.Tactic.constructor, ``Parser.Tactic.decide, ``Parser.Tactic.elimTarget,
  ``Parser.Tactic.exact, ``Parser.Tactic.first, ``Parser.Tactic.induction,
  ``Parser.Tactic.inductionAlt, ``Parser.Tactic.inductionAltLHS, ``Parser.Tactic.inductionAlts,
  ``Parser.Tactic.intro, ``Parser.Tactic.location, ``Parser.Tactic.locationHyp,
  ``Parser.Tactic.obtain, ``Parser.Tactic.omega, ``Parser.Tactic.optConfig,
  ``Parser.Tactic.paren, ``Parser.Tactic.rcases, `Lean.Parser.Tactic.rcasesPat.clear,
  `Lean.Parser.Tactic.rcasesPat.ignore, `Lean.Parser.Tactic.rcasesPat.one,
  `Lean.Parser.Tactic.rcasesPat.paren, `Lean.Parser.Tactic.rcasesPat.tuple,
  ``Parser.Tactic.rcasesPatLo, ``Parser.Tactic.rcasesPatMed, ``Parser.Tactic.refine,
  ``Parser.Tactic.renameI, ``Parser.Tactic.«repeat'», ``Parser.Tactic.rintro,
  `Lean.Parser.Tactic.rintroPat.one, ``Parser.Tactic.rwRule, ``Parser.Tactic.rwRuleSeq,
  ``Parser.Tactic.rwSeq, ``Parser.Tactic.simp, ``Parser.Tactic.simpAll,
  ``Parser.Tactic.simpArgs, ``Parser.Tactic.simpLemma, ``Parser.Tactic.simpPre,
  ``Parser.Tactic.simpa, ``Parser.Tactic.simpaArgsRest, ``Parser.Tactic.split,
  ``Parser.Tactic.subst, `Lean.Parser.Tactic.tacticHave__, `Lean.Parser.Tactic.tacticLet__,
  `Lean.Parser.Tactic.tacticRfl, ``Parser.Tactic.tacticSeq, ``Parser.Tactic.tacticSeq1Indented,
  `Lean.Parser.Tactic.tacticSuffices_, ``Parser.Tactic.unfold,
  `Lean.Parser.Tactic.«tacticNext_=>_», `Lean.Parser.Tactic.«tactic_<;>_»,
  `«tacticBy_cases_:_»,
  -- atoms' carriers and literals
  `char, `fieldIdx, `group, `hygieneInfo, `null, `num, `str]

/-- What `Init`'s parser tables say about a node kind. -/
structure Tables where
  terms : NameSet
  allowed : NameSet

def tables (env : Environment) : Except String Tables := do
  let cats := (Parser.parserExtension.getState env).categories
  let some termCat := cats.find? `term | throw "the `term` parser category is missing"
  let terms := termCat.kinds.foldl (init := {}) fun acc k _ => acc.insert k
  return { terms, allowed := allowedKinds.foldl (·.insert ·) {} }

/-- A node that is not empty: an optional piece the text actually wrote. -/
def written (stx : Syntax) : Bool :=
  match stx with
  | .node _ k args => k != nullKind || !args.isEmpty
  | .missing => false
  | _ => true

/-- The node an optional piece holds, when the text wrote one. -/
def optional? (stx : Syntax) : Option Syntax :=
  if stx.isOfKind nullKind then stx.getArgs[0]? else some stx

structure State where
  problems : Array Problem := #[]
  /-- Where a problem was already reported, so a node the shape checks named is not reported
      again by the walk. -/
  reported : Array String.Pos.Raw := #[]
  /-- The `namespace` commands read so far. -/
  namespaces : Nat := 0
  /-- The first `namespace` the file opens, with where it is written. -/
  opened : Option (Name × Nat) := none

abbrev M := StateM State

def report (ctx : Parser.InputContext) (stx : Syntax) (msg : String) : M Unit := do
  let line := (ctx.fileMap.toPosition (stx.getPos?.getD 0)).line
  let p : Problem := { line, message := msg }
  unless (← get).problems.contains p do
    modify fun s => { s with problems := s.problems.push p,
                             reported := s.reported.push (stx.getPos?.getD 0) }

/-- Whether a problem was already reported where `stx` starts. -/
def reportedAt (stx : Syntax) : M Bool :=
  return (← get).reported.contains (stx.getPos?.getD 0)

/-- The scripts whose letters a reader can take for one another's. -/
inductive Script | latin | greek | cyrillic | other
  deriving BEq

/-- Whether `n` lies in one of the closed ranges `rs`. -/
def inRanges (n : Nat) (rs : List (Nat × Nat)) : Bool :=
  rs.any fun (lo, hi) => lo ≤ n && n ≤ hi

/-- The Latin-script letters, by Unicode block: Basic Latin, the Latin-1 Supplement letters,
    Latin Extended-A and -B, IPA Extensions, Latin Extended Additional, Latin Extended-C, -D and
    -E, the fullwidth Latin letters, and the Latin-script letters of Letterlike Symbols (`ℯ`,
    `ℊ`, `ℎ`, `ℴ`, the Kelvin sign …). -/
def latinRanges : List (Nat × Nat) :=
  [(0x41, 0x5A), (0x61, 0x7A), (0xC0, 0xD6), (0xD8, 0xF6), (0xF8, 0x24F), (0x250, 0x2AF),
   (0x1E00, 0x1EFF), (0x2C60, 0x2C7F), (0xA720, 0xA7FF), (0xAB30, 0xAB6F),
   (0xFF21, 0xFF3A), (0xFF41, 0xFF5A),
   (0x2102, 0x2102), (0x2107, 0x2107), (0x210A, 0x2113), (0x2115, 0x2115), (0x2119, 0x211D),
   (0x2124, 0x2124), (0x2128, 0x2128), (0x212A, 0x212D), (0x212F, 0x2131), (0x2133, 0x2134),
   (0x2139, 0x2139), (0x2145, 0x2149)]

/-- The Greek-script letters: Greek and Coptic, Greek Extended, and the Greek-script letters of
    Letterlike Symbols (the ohm sign, the double-struck π, γ, Γ, Π). -/
def greekRanges : List (Nat × Nat) :=
  [(0x370, 0x3FF), (0x1F00, 0x1FFF), (0x2126, 0x2126), (0x213C, 0x213F)]

/-- The Cyrillic-script letters: Cyrillic, Cyrillic Supplement, Extended-A, -B and -C. -/
def cyrillicRanges : List (Nat × Nat) :=
  [(0x400, 0x52F), (0x1C80, 0x1C8F), (0x2DE0, 0x2DFF), (0xA640, 0xA69F)]

/-- The script of a letter, by the Unicode blocks above. Digits, subscripts, `_`, `'`, `!`, `?`,
    Common-script letters (the mathematical alphanumerics) and the letters of every other script
    belong to none of the three. -/
def scriptOf (c : Char) : Script :=
  let n := c.toNat
  if inRanges n latinRanges then .latin
  else if inRanges n greekRanges then .greek
  else if inRanges n cyrillicRanges then .cyrillic
  else .other

/-- A name component that mixes Latin letters with Greek or Cyrillic ones: `nοt` with a Greek
    omicron reads as `not` while Lean reads a name of its own. A component in one script — `α`,
    `c₁` — is not. -/
def mixesScripts (s : String) : Bool :=
  match (s.toList.map scriptOf).filter (· != .other) with
  | [] => false
  | x :: rest => rest.any (· != x)

/-- Every node under `stx`: a node kind, a term form included, must be one `allowedKinds` names; a
    context switch `contextSwitchKinds` lists and a quotation are reported with their reason. -/
partial def walk (ctx : Parser.InputContext) (t : Tables) (stx : Syntax) : M Unit := do
  match stx with
  | .node _ k args =>
    if k == choiceKind then
      report ctx stx "the text parses more than one way here, so this audit cannot vouch for the reading Lean takes — write it so it parses one way"
      return
    if k == ``Parser.Term.attrKind then
      if args.any written then
        report ctx stx "`scoped` or `local` here registers an extension the runtime reader does not see — declare it plainly"
        return
    if contextSwitchKinds.contains k || (t.terms.contains k && isQuotationKind k) then
      report ctx stx s!"`{k}` takes its value from where it is elaborated, from outside the text or from a metaprogram, or quotes syntax for one — a contract and its proofs are read from their own text in one context with nothing switched"
      return
    if !t.allowed.contains k then
      unless ← reportedAt stx do
        report ctx stx s!"`{k}` is a syntax form this audit has not admitted — it enters `Audit.Syntax.allowedKinds` only once it is checked to add no syntax, switch no option and change no meaning; otherwise write the text without it"
      return
    for a in args do walk ctx t a
  | .ident _ _ val _ =>
    if val.components.any fun c => match c with | .str _ part => mixesScripts part | _ => false then
      report ctx stx s!"`{val}` mixes Latin letters with Greek or Cyrillic ones — a letter of one script can look like one of another, so the runtime reader may read a name Lean does not; write each part of the name in one script"
  | _ => pure ()

/-- The namespaces a plain `open` may name: the shared sections every block carries, and
    `Classical`, which blocks open for a declaration. Opening any other namespace makes its members
    readable bare, so a name the text writes can mean a member the runtime reader does not see. -/
def openableNamespaces : List Name := [`Ground, `ToolGrounding, `Classical]

/-- The namespaces a plain `open` names that `openableNamespaces` does not admit. -/
def openedOutside (openSimple : Syntax) : Array Syntax :=
  openSimple[0].getArgs.filter fun i => !openableNamespaces.contains i.getId

/-- The head of a type as written: the function an application applies, through parentheses. -/
partial def typeHead (stx : Syntax) : Syntax :=
  if stx.isOfKind ``Parser.Term.app then typeHead stx[0]
  else if stx.isOfKind ``Parser.Term.paren then typeHead stx[1]
  else stx

/-- The shape of one declaration: its kind and its modifiers. -/
def declaration (ctx : Parser.InputContext) (stx : Syntax) : M Unit := do
  let mods := stx[0]
  let decl := stx[1]
  unless declarationKinds.contains decl.getKind do
    report ctx decl s!"`{decl.getKind}` is not a declaration a contract or its Theorems module uses — only {", ".intercalate (declarationKinds.map fun k => s!"`{k.getString!}`")}"
  if decl.isOfKind ``Parser.Command.instance then
    let head := typeHead decl[4][1][1]
    unless head.isIdent && head.getId == `Nonempty do
      report ctx decl s!"an `instance` of a class other than `Nonempty` changes what an operator or a function means wherever its type appears, while the runtime reader reads the meaning it knows — the only instance a contract or its Theorems module writes is a `Nonempty` witness (`deriving` covers structural equality and the like)"
  for m in mods.getArgs do
    if let some n := optional? m then
      unless modifierKinds.contains n.getKind do
        report ctx n s!"the modifier `{n.getKind}` is not admitted — an attribute, `unsafe`, `partial` or `nonrec` changes what the declaration means or what is checked; only a doc comment, `private`, `protected`, `public` and `noncomputable` are"

/-- One top-level command: its kind, and the shape `in` and `open` must keep. -/
def command (ctx : Parser.InputContext) (stx : Syntax) : M Unit := do
  let k := stx.getKind
  unless commandKinds.contains k do
    report ctx stx s!"the command `{k}` is not admitted — a notation, macro, syntax, attribute or option command changes what the text means to Lean but not to the runtime reader; a contract and its Theorems module use only {", ".intercalate (commandKinds.map fun k => s!"`{k.getString!}`")}"
    return
  if k == ``Parser.Command.declaration then
    declaration ctx stx
  else if k == ``Parser.Command.section then
    if written stx[0][3] then
      report ctx stx[0] "a `meta` section makes every declaration in it `meta`, which is not admitted on a declaration either — only `@[expose]`, `public` and `noncomputable` may open a section"
  else if k == ``Parser.Command.namespace then
    if (← get).namespaces > 0 then
      report ctx stx "a second `namespace` — a contract or its Theorems module opens one namespace, so every name it declares is read in that one scope"
    else
      let line := (ctx.fileMap.toPosition (stx.getPos?.getD 0)).line
      modify fun s => { s with opened := some (stx[1].getId, line) }
    modify fun s => { s with namespaces := s.namespaces + 1 }
    if stx[1].getId.getNumParts != 1 then
      report ctx stx[1] s!"`namespace {stx[1].getId}` opens a nested namespace — a contract or its Theorems module opens one single-component namespace, so every name it declares is read in that one scope"
  else if k == ``Parser.Command.open then
    if stx[1].isOfKind ``Parser.Command.openSimple then
      for i in openedOutside stx[1] do
        report ctx i s!"`open {i.getId}` makes that namespace's members readable bare — only {", ".intercalate (openableNamespaces.map fun n => s!"`{n}`")} may be opened"
    else
      report ctx stx[1] "only a plain `open N` is admitted — `renaming`, `hiding`, `only`, `scoped` and `export` forms change what a name means"
  else if k == ``Parser.Command.in then
    let lhs := stx[0]
    let rhs := stx[2]
    if lhs.isOfKind ``Parser.Command.open && lhs[1].isOfKind ``Parser.Command.openSimple then
      for i in openedOutside lhs[1] do
        report ctx i s!"`open {i.getId}` makes that namespace's members readable bare — only {", ".intercalate (openableNamespaces.map fun n => s!"`{n}`")} may be opened"
    else
      report ctx lhs s!"`{lhs.getKind}` before `in` is not admitted — only `open N in` may wrap a declaration; an option or any other command there changes what is checked or what a name means"
    if rhs.isOfKind ``Parser.Command.declaration then declaration ctx rhs
    else report ctx rhs "`… in` wraps one declaration"

/-- The header each role allows. -/
def header (ctx : Parser.InputContext) (role : Role) (stx : Syntax) : M Unit := do
  let isModule := written stx[0]
  let isPrelude := written stx[1]
  let imports := written stx[2]
  if isPrelude then report ctx stx "`prelude` drops `Init` — a contract and its proofs are read over core Lean"
  match role with
  | .block =>
    if isModule || imports then
      report ctx stx "a SKILL.md Lean block has no header — it is read standalone over core Lean, and its module header is generated"
  | .shared =>
    if !isModule then report ctx stx "a canonical shared module opens with `module`"
    if imports then report ctx stx "a canonical shared module imports nothing — every block carries it verbatim over core Lean"
  | .theorems =>
    if !isModule then report ctx stx "a Theorems module opens with `module`"
  for i in stx[2].getArgs do
    if i.isOfKind ``Parser.Module.import then
      if written i[1] then
        report ctx i s!"`meta import {i[4].getId}` imports for compile-time code — a Theorems module imports its contract and the shared sections plainly (`public import`)"
      if written i[3] then
        report ctx i s!"`import all {i[4].getId}` reaches the module's private declarations — a Theorems module imports its contract and the shared sections plainly (`public import`)"

/-- Parse `text` against `env`'s parser tables, command by command, and report what is not
    admitted. Nothing is elaborated. Where `ns` names the namespace the file's target declares its
    names in, the one namespace the file opens must be that one: the shadowing rule reads a
    target's declarations as written bare in its own namespace. -/
def auditText (env : Environment) (role : Role) (path text : String) (ns : Option Name := none) :
    IO (Array Problem) := do
  let t ← IO.ofExcept (tables env)
  let ctx := Parser.mkInputContext text path
  let (hdr, state, messages) ← Parser.parseHeader ctx
  let mut st := state
  let mut log := messages
  let mut out : State := {}
  out := ((header ctx role hdr.raw).run out).2
  repeat
    let before := st.pos
    let (stx, st', log') := Parser.parseCommand ctx { env, options := {} } st log
    st := st'; log := log'
    if stx.isOfKind ``Parser.Command.eoi then break
    out := ((do
      command ctx stx
      if commandKinds.contains stx.getKind then walk ctx t stx).run out).2
    if st.pos ≤ before then
      -- Text the parser cannot move past is text this audit has not read.
      let line := (ctx.fileMap.toPosition st.pos).line
      out := { out with problems := out.problems.push { line, message := "Lean's parser made no progress here — the rest of the text is not read as written" } }
      break
  if out.namespaces == 0 then
    out := { out with problems := out.problems.push { line := 1, message := "the file opens no `namespace` — a contract or its Theorems module declares its names in one single-component namespace" } }
  if let (some want, some (got, line)) := (ns, out.opened) then
    if got != want then
      out := { out with problems := out.problems.push { line, message := s!"`namespace {got}` is not `{want}`, the namespace this file's target declares its names in — a contract and its Theorems module declare their names in the contract's own namespace" } }
  for m in log.toList do
    if m.severity == .error then
      let p : Problem := { line := m.pos.line, message := s!"Lean's parser rejects the text here: {← m.data.toString}" }
      out := { out with problems := out.problems.push p }
  if st.recovering && !log.hasErrors then
    let line := max 1 (ctx.fileMap.toPosition st.pos).line
    out := { out with problems := out.problems.push { line, message := "Lean's parser ended in recovery here — the text does not parse as written" } }
  return out.problems.qsort (fun a b => a.line < b.line)

/-- The modules `text`'s header imports, as Lean's parser reads them: every `import` the header
    holds, whatever line it shares and however its name is quoted. -/
def importedModules (path text : String) : IO (Array String) := do
  let (hdr, _, _) ← Parser.parseHeader (Parser.mkInputContext text path)
  return hdr.raw[2].getArgs.filterMap fun i =>
    if i.isOfKind ``Parser.Module.import then some i[4].getId.toString else none

/-- Audit the file at `path` in `role`, against the namespace `ns` names where one is given. -/
def auditFile (env : Environment) (role : Role) (path : String) (ns : Option Name := none) :
    IO FileReport := do
  let text ← IO.FS.readFile path
  return { path, problems := ← auditText env role path text ns, imports := ← importedModules path text }

/-- Core Lean's environment: the parser tables both readers share. It sets up what importing
    `Init` with its extensions needs — the toolchain's library on the search path (kept after the
    caller's own entries) and initializer execution — so a caller, a dependent package's
    executable included, calls it directly, as often as it needs: the toolchain's library joins
    the search path once. -/
unsafe def initEnv : IO Environment := do
  let sysroot ← findSysroot
  let path ← searchPathRef.get
  unless path.contains (sysroot / "lib" / "lean") do
    initSearchPath sysroot path
  enableInitializersExecution
  importModules #[{ module := `Init }] {} (loadExts := true)

end Audit.Syntax

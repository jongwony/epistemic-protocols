import Lean

/-! Kernel replay of built modules, as the toolchain's `leanchecker` replays them, in one process.

`leanchecker <modules…>` replays each module in a task of its own, and each task imports that
module's imports again. Here every target's declarations — read from the most private part of its
`.olean`, as `leanchecker` reads them — go to Lean's kernel together, on top of one environment
built from the imports no target provides (core Lean, in practice), imported once. A target's
declarations are therefore checked against the other targets' declarations as the kernel rebuilt
them, never as their `.olean` files state them. -/

open Lean

namespace Audit.Replay

/-- One target's module data: its imports and its own declarations. -/
structure Target where
  module : Name
  imports : Array Import
  constants : Array (Name × ConstantInfo)

/-- Read `module`'s `.olean` parts, as `leanchecker` does, keeping the last ("most private") part,
    which carries every declaration the module adds. -/
unsafe def readTarget (module : Name) : IO Target := do
  let mFile ← findOLean module
  unless ← mFile.pathExists do
    throw <| IO.userError s!"object file '{mFile}' of module {module} does not exist"
  let mut fnames := #[mFile]
  let sFile := OLeanLevel.server.adjustFileName mFile
  if ← sFile.pathExists then
    fnames := fnames.push sFile
    let pFile := OLeanLevel.private.adjustFileName mFile
    if ← pFile.pathExists then fnames := fnames.push pFile
  let parts ← readModuleDataParts fnames
  let some (first, _) := parts[0]? | throw <| IO.userError s!"failed to read module data of {module}"
  let some (last, _) := parts.back? | throw <| IO.userError s!"failed to read module data of {module}"
  return { module, imports := first.imports, constants := last.constNames.zip last.constants }

/-- The verdict: the targets replayed, or the first declaration the kernel rejected, with the
    target that owns it and the kernel's message. -/
structure Verdict where
  replayed : Array Name := #[]
  rejected : Option Name := none
  declaration : Option Name := none
  message : Option String := none
  /-- The rejection is two targets declaring one name differently, not the kernel's. -/
  duplicate : Bool := false
  deriving ToJson

/-- The declaration a replay failure names (`while replaying declaration 'X'`). -/
def failedDeclaration (msg : String) : Option Name :=
  match msg.splitOn "while replaying declaration '" with
  | _ :: rest :: _ => (rest.splitOn "'").head?.map String.toName
  | _ => none

/-- Two copies of one name state the same declaration: the same universe parameters, type and
    value, so one replay vouches for both. -/
def sameDeclaration (a b : ConstantInfo) : Bool :=
  a.levelParams == b.levelParams && a.type == b.type && a.value? == b.value?

/-- Replay every target's declarations in one kernel pass over the imports no target provides.
    Targets that never import one another can each carry a declaration under one name (an
    equation lemma a proof realized in each); the kernel takes one declaration per name, so a
    later copy is replayed only by the first's replay, and a copy that states another declaration
    fails the verdict rather than going unchecked. -/
unsafe def replayAll (modules : Array Name) : IO Verdict := do
  let targets ← modules.mapM readTarget
  let own : NameSet := modules.foldl (·.insert ·) {}
  let mut imports : Array Import := #[]
  let mut seen : NameSet := {}
  for t in targets do
    for i in t.imports do
      unless own.contains i.module || seen.contains i.module do
        seen := seen.insert i.module
        imports := imports.push i
  let mut newConstants : Std.HashMap Name ConstantInfo := {}
  let mut owner : Std.HashMap Name Name := {}
  for t in targets do
    for (n, ci) in t.constants do
      match newConstants[n]? with
      | some first =>
        unless sameDeclaration first ci do
          return { rejected := t.module, declaration := n, duplicate := true,
                   message := s!"`{n}` is declared differently in {owner[n]?.getD .anonymous} and {t.module} — the kernel replays one declaration per name, so it cannot vouch for both" }
      | none =>
        newConstants := newConstants.insert n ci
        owner := owner.insert n t.module
  let (_, s) ← importModulesCore imports |>.run
  let env ← finalizeImport s imports {} 0 false false (isModule := true)
  -- The imported regions stay mapped until the process exits: freeing them while the
  -- environment is still referenced crashes the compiled driver.
  try
    discard <| env.toKernelEnv.replay newConstants
    return { replayed := modules }
  catch e =>
    let msg := toString e
    let decl := failedDeclaration msg
    return { rejected := decl.bind (owner[·]?), declaration := decl, message := msg }

end Audit.Replay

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

/-- Read `module`'s `.olean` parts, keeping the last ("most private") part, which carries every
    declaration the module adds. Every target is a module-system module, whose public and server
    parts state a theorem without its proof, so all three parts are required: replaying a module
    without its private part would vouch for proofs the kernel never saw. -/
unsafe def readTarget (module : Name) : IO Target := do
  let mFile ← findOLean module
  let sFile := OLeanLevel.server.adjustFileName mFile
  let pFile := OLeanLevel.private.adjustFileName mFile
  let fnames := #[mFile, sFile, pFile]
  for f in fnames do
    unless ← f.pathExists do
      throw <| IO.userError s!"object file '{f}' of module {module} does not exist — the replay needs the module's public, server and private parts"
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

/-- Two copies of one name state the same declaration — the same kind, and every field of it
    equal, a theorem's proof and an opaque's value included — so one replay vouches for both. A
    kind whose fields this cannot compare (an inductive type, a quotient) is never taken as the
    same, and its duplicate fails the verdict. -/
def sameDeclaration : ConstantInfo → ConstantInfo → Bool
  | .axiomInfo a,  .axiomInfo b  => a == b
  | .defnInfo a,   .defnInfo b   => a == b
  | .thmInfo a,    .thmInfo b    => a == b
  | .opaqueInfo a, .opaqueInfo b => a == b
  | .ctorInfo a,   .ctorInfo b   => a == b
  | .recInfo a,    .recInfo b    => a == b
  | _, _ => false

/-- A direct import no target provides that reaches a target through its own imports, with that
    target. Importing it would bring the target's declarations in beside the target's own replay,
    so the selection has to include it. The walk reads the package's own modules and stops at the
    toolchain's, which import no target. -/
unsafe def importBringingTarget (own : NameSet) (imports : Array Import) : IO (Option (Name × Name)) := do
  let sysroot := (← findSysroot).toString
  for i in imports do
    let mut stack := #[i.module]
    let mut visited : NameSet := {}
    while !stack.isEmpty do
      let m := stack.back!
      stack := stack.pop
      if visited.contains m then continue
      visited := visited.insert m
      let file ← findOLean m
      if file.toString.startsWith sysroot then continue
      let (data, _) ← readModuleData file
      for j in data.imports do
        if own.contains j.module then return some (i.module, j.module)
        stack := stack.push j.module
  return none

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
  if let some (i, t) ← importBringingTarget own imports then
    return { rejected := some t,
             message := s!"`{i}` is not a replay target, yet it imports the target `{t}` — the selection must include `{i}` as well, or the kernel would meet `{t}`'s declarations twice" }
  let safe : NameSet := targets.foldl (init := {}) fun acc t =>
    t.constants.foldl (init := acc) fun acc (n, ci) =>
      if ci.isUnsafe || ci.isPartial then acc else acc.insert n
  let compiledFromSafe : Name → Bool
    | .str base "_unsafe_rec" => safe.contains base
    | _ => false
  let mut newConstants : Std.HashMap Name ConstantInfo := {}
  let mut owner : Std.HashMap Name Name := {}
  for t in targets do
    for (n, ci) in t.constants do
      -- The kernel's replay passes over unsafe and partial declarations without checking them,
      -- so a target carrying one is not vouched for — except the code generator's
      -- `d._unsafe_rec`, which implements a safe `d` the kernel does check.
      if (ci.isUnsafe || ci.isPartial) && !compiledFromSafe n then
        return { rejected := t.module, declaration := n,
                 message := s!"`{n}` in {t.module} is {if ci.isUnsafe then "unsafe" else "partial"} — Lean's kernel replay skips such a declaration unchecked, so it cannot vouch for the module" }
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

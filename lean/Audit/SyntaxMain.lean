import Audit.Syntax

/-! The syntax audit driver (`lake exe syntax-audit <role>[:<namespace>]=<path> …`): parses each
    named file against core Lean's parser tables, elaborating nothing, and prints one
    `SYNTAX {json}` line with a report per file. A role is `block` (a SKILL.md Lean block as
    extracted), `shared` (a canonical shared module) or `theorems` (a Theorems module); a namespace
    after the role is the one the file must open. The exit code is 1 when any report carries a
    problem, and 2 when an argument cannot be read. -/

open Lean Audit.Syntax

unsafe def main (args : List String) : IO UInt32 := do
  let env ← initEnv
  let mut reports : Array FileReport := #[]
  for arg in args do
    match arg.splitOn "=" with
    | spec :: rest@(_ :: _) =>
      let path := "=".intercalate rest
      let (roleName, ns) := match spec.splitOn ":" with
        | [r, n] => (r, some n.toName)
        | _ => (spec, none)
      let some role := Role.ofString? roleName
        | IO.eprintln s!"syntax-audit: unknown role `{roleName}` in `{arg}` — one of block, shared, theorems"; return 2
      if ns == some .anonymous || (spec.splitOn ":").length > 2 then
        IO.eprintln s!"syntax-audit: `{spec}` is not `<role>` or `<role>:<namespace>`"; return 2
      reports := reports.push (← auditFile env role path ns)
    | _ =>
      IO.eprintln s!"syntax-audit: `{arg}` is not `<role>[:<namespace>]=<path>`"; return 2
  IO.println s!"SYNTAX {(toJson reports).compress}"
  return if reports.any (fun r => !r.problems.isEmpty) then 1 else 0

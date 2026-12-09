import Audit.Mutants

/-! `lake exe mutation-sites <block.lean>`: prints one `SITES {json}` line listing the mutation sites
    of one Lean Definition block, read with core Lean's parser tables and not elaborated. Exit 1 when
    the block does not parse. -/

open Lean Audit.Mutants

unsafe def main (args : List String) : IO UInt32 := do
  let [path] := args
    | IO.eprintln "usage: mutation-sites <block.lean>"; return 2
  initSearchPath (← findSysroot)
  enableInitializersExecution
  let env ← importModules #[{ module := `Init }] {} (loadExts := true)
  match ← blockSites env path with
  | .ok sites =>
    IO.println s!"SITES {(toJson sites).compress}"
    return 0
  | .error e =>
    IO.eprintln s!"{path} does not parse: {e}"
    return 1

import Audit.Replay

/-! The kernel replay driver (`lake exe kernel-replay <module> …`): replays every named module's
    declarations through Lean's kernel in one pass, as `leanchecker` replays them, and prints one
    `REPLAY {json}` line. The exit code is 1 when the kernel rejects a declaration, and 2 when no
    module is named. -/

open Lean Audit.Replay

unsafe def main (args : List String) : IO UInt32 := do
  if args.isEmpty then
    IO.eprintln "kernel-replay: name the modules to replay"
    return 2
  initSearchPath (← findSysroot)
  let verdict ← replayAll (args.toArray.map String.toName)
  IO.println s!"REPLAY {(toJson verdict).compress}"
  if let some msg := verdict.message then IO.eprintln msg
  return if verdict.rejected.isSome || verdict.message.isSome then 1 else 0

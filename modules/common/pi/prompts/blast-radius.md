---
description: Find what a change could break beyond the diff and prove safety by running real code
argument-hint: "[target]"
---

Analyze the blast radius of: ${@:-the current working-copy diff}.

Listing callers is not the job; grep finds direct callers in seconds. Find the breakage grep misses, identify the one or two facts the change's safety actually depends on, and prove them by executing real code rather than handing back a plausible writeup.

1. Read the change (the diff, changed/deleted symbols, and implicit behavior shifts).
2. Identify the core safety invariant (for example, "this call only drops expired cache entries and never mutates live sessions").
3. Look past symbol search: inspect pinned library source, execution timing (microtasks, teardown, concurrency), wire/JSON/DB schema consumers, feature flags, and downstream hops.
4. Prove the safety invariant by running a minimal reproduction or execution check against the real code path (not mocks), and paste what happened. If a claim cannot be executed, mark it unproven explicitly.
5. Report concisely:
   - **What changed** (including non-obvious behavior)
   - **Core safety fact & proof** (executed evidence or `unproven`)
   - **Confirmed risks** (`file:line`, likelihood, impact, and how to reproduce)
   - **Checked & cleared** (what you verified is safe and why)

# Related Work & Intellectual Lineage

Waymark synthesizes five classic ideas from AI, design rationale, distributed systems, and formal methods, adapted for modern MCP agents:

1. **ATMS (Assumption-Based Truth Maintenance Systems, de Kleer 1986) & Dependency-Directed Backtracking / SAT Nogoods (Stallman & Sussman 1977)**
   - Basis for **Assumptions**, **Nogood Cascades**, **What-If Falsify**, and **`learnedConstraint`**.
   - Instead of treating search branches as independent, each option explicitly declares the assumptions (`assumptionIds`) it rests on. Falsifying one assumption automatically invalidates every dependent branch across the whole tree — and recording a dead end prevents the agent from thrashing back into it.

2. **IBIS (Issue-Based Information Systems, Kunz & Rittel 1970) / QOC (Questions, Options, Criteria)**
   - Basis for the **Decision (`D#`) → Option (`O#`) → Rationale / Observation** tree: classic *design-rationale* mapping that keeps rejected (`pruned`) and `deferred` alternatives visible with their reasons, rather than only showing the final answer.

3. **Blackboard Architectures & Mixed-Initiative Planning (Classic AI) + Tree-of-Thoughts (Yao et al. 2023)**
   - Normally an LLM's backtracking happens invisibly inside hidden reasoning tokens or messy linear chat history. Waymark turns the search tree into a shared **blackboard** where human and agent collaborate asynchronously (*mixed-initiative* steering via **Pin**, **Veto**, **Direct**, and **Inject**).

4. **Event Sourcing + Optimistic Concurrency Control (`expectedRev`)**
   - Every transition is an append-only event — giving deterministic **Time-Travel Replay** and client-side **What-If** simulation — while `expectedRev` acts as a compare-and-swap fence so a fast agent cannot silently race past a human's click.

5. **Verified State-Machine Kernels (Dafny / Quint)**
   - Separating *untrusted LLM prose* from a formally verified structural kernel ([`core/src/landscape.ts`](./core/src/landscape.ts), [`specs/landscape.qnt`](./specs/landscape.qnt)) so invariants like "the agent can never override a human Pin or Veto, or silently erase a dead end" hold by construction, not just by prompt politeness.

In short: **ATMS + IBIS + Mixed-Initiative Tree-of-Thoughts**, backed by **event sourcing and a formally verified authority kernel**.

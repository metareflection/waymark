// Multi-actor Quint protocol specification for Waymark Explicit Decision Landscapes.
//
// Imports the LemmaScript-emitted contracts from `./landscape.contracts` and uses
// the nondeterministic `*_valid` guard oracles so `lemmascript-quint mutate` challenges
// every single sub-conjunct of every guard against the system Safety invariants.
module landscape_protocol {
  import landscape_contracts.* from "./landscape.contracts"

  const MAX_ASSUMPTIONS: int
  const MAX_OPTIONS: int
  const MAX_DECISIONS: int
  const MAX_STEERS: int

  type LastEvent =
    | EvInit
    | EvAddAssumption({ role: ActorRole, expectedRev: int })
    | EvSetAssumption({ role: ActorRole, expectedRev: int, assumptionId: int, status: AssumptionStatus })
    | EvAddOption({ role: ActorRole, expectedRev: int, decisionId: int, assumptionIds: List[int] })
    | EvChooseOption({ role: ActorRole, expectedRev: int, optionId: int })
    | EvOpenSubDecision({ role: ActorRole, expectedRev: int })
    | EvBacktrack({ role: ActorRole, expectedRev: int, targetDepth: int, disposition: BacktrackDisposition, hasReason: bool })
    | EvReopenOption({ role: ActorRole, expectedRev: int, optionId: int, hasNewEvidence: bool })
    | EvConclude({ role: ActorRole, expectedRev: int })
    | EvSetPin({ role: ActorRole, expectedRev: int, optionId: int, pinned: bool })
    | EvSetVeto({ role: ActorRole, expectedRev: int, optionId: int, vetoed: bool })
    | EvAddSteer({ role: ActorRole, expectedRev: int, kind: SteerKind, targetId: int })
    | EvResolveSteer({ role: ActorRole, expectedRev: int, steerId: int })

  var state: Landscape
  var lastEvent: LastEvent
  var lastApplied: bool
  var roleBoundaryIntact: bool
  var pinRespectIntact: bool
  var staleFenceIntact: bool
  var antiThrashingIntact: bool

  pure def applyBacktrackOptionsSpec(
    options: List[OptionRecord],
    poppedRootId: int,
    poppedIds: List[int],
    disposition: BacktrackDisposition,
    hasReason: bool
  ): List[OptionRecord] =
    options.foldl([], (_acc, h) => _acc.append(
      if (h.id == poppedRootId) (
        if (disposition == "pruned")
          { ...h, status: "pruned", pruneCount: h.pruneCount + 1, hasPruneReason: hasReason }
        else if (h.status == "invalidated") h
        else { ...h, status: "deferred" }
      ) else if (containsId(poppedIds, h.id)) (
        if (h.status == "invalidated") h
        else { ...h, status: "deferred" }
      ) else h
    ))

  pure def listTake(xs: List[int], n: int): List[int] =
    if (n <= 0) [] else range(0, n).foldl([], (acc, i) => acc.append(xs[i]))

  pure def listDrop(xs: List[int], n: int): List[int] =
    if (n >= xs.length()) [] else range(n, xs.length()).foldl([], (acc, i) => acc.append(xs[i]))

  action init = all {
    state' = {
      decisions: [{ id: 0, parentOptionId: Absent, createdSeq: 0 }],
      options: [],
      assumptions: [],
      steers: [],
      activePath: [],
      cursor: At_decision({ decisionId: 0 }),
      nextSeq: 1,
      rev: 0,
      concludedOptionId: Absent,
    },
    lastEvent' = EvInit,
    lastApplied' = false,
    roleBoundaryIntact' = true,
    pinRespectIntact' = true,
    staleFenceIntact' = true,
    antiThrashingIntact' = true,
  }

  // Candidate expected revisions: current rev or stale (rev - 1) to exercise concurrency fencing
  def revCandidates: Set[int] =
    if (state.rev > 0) Set(state.rev, state.rev - 1) else Set(0)

  action addAssumptionAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet ok = canAddAssumption_valid(state, role, expectedRev).oneOf()
    all {
      state.assumptions.length() < MAX_ASSUMPTIONS,
      if (ok) all {
        state' = {
          ...state,
          assumptions: state.assumptions.append({ id: state.assumptions.length(), status: "tentative" }),
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role != "viewer"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvAddAssumption({ role: role, expectedRev: expectedRev }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action setAssumptionStatusAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet aId = 0.to(state.assumptions.length() - 1).oneOf()
    nondet st = Set("tentative", "confirmed", "falsified").oneOf()
    nondet ok = canSetAssumptionStatus_valid(state, role, expectedRev, aId).oneOf()
    val nextAssumptions = updateAssumptionAt(state.assumptions, aId, st)
    val nextOptions = if (st == "falsified") invalidateOptionsByAssumption(state.options, aId) else state.options
    val nextConcluded =
      if (OptId_is_present(state.concludedOptionId) and activePathHealthy(nextOptions, nextAssumptions, state.activePath))
        state.concludedOptionId
      else Absent
    all {
      state.assumptions.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          assumptions: nextAssumptions,
          options: nextOptions,
          concludedOptionId: nextConcluded,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role != "viewer"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvSetAssumption({ role: role, expectedRev: expectedRev, assumptionId: aId, status: st }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action addOptionAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet dId = 0.to(state.decisions.length() - 1).oneOf()
    nondet depChoice = Set(-1).union(0.to(state.assumptions.length() - 1)).oneOf()
    val deps = if (depChoice < 0) [] else [depChoice]
    nondet ok = canAddOption_valid(state, role, expectedRev, dId, deps).oneOf()
    val author = if (role == "human") "human" else "agent"
    val initStatus = if (assumptionsIntact(state.assumptions, deps)) "open" else "invalidated"
    val newOpt: OptionRecord = {
      id: state.options.length(),
      decisionId: dId,
      createdSeq: state.nextSeq,
      status: initStatus,
      assumptionIds: deps,
      pinned: false,
      vetoed: false,
      pruneCount: 0,
      hasPruneReason: false,
      injectedBy: author,
    }
    all {
      state.options.length() < MAX_OPTIONS,
      if (ok) all {
        state' = {
          ...state,
          options: state.options.append(newOpt),
          nextSeq: state.nextSeq + 1,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role != "viewer"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvAddOption({ role: role, expectedRev: expectedRev, decisionId: dId, assumptionIds: deps }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action chooseOptionAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet oId = 0.to(state.options.length() - 1).oneOf()
    nondet ok = canChooseOption_valid(state, role, expectedRev, oId).oneOf()
    val preOpt = state.options[oId]
    all {
      state.options.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          options: setOptionStatusAt(state.options, oId, "chosen"),
          activePath: state.activePath.append(oId),
          cursor: At_option({ optionId: oId }),
          concludedOptionId: Absent,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role == "agent") and not(preOpt.vetoed),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
        antiThrashingIntact' = antiThrashingIntact
          and (preOpt.status == "open" or preOpt.status == "deferred")
          and optionIntact(state.assumptions, preOpt)
          and activePathHealthy(state.options, state.assumptions, state.activePath),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
        antiThrashingIntact' = antiThrashingIntact,
      },
      lastEvent' = EvChooseOption({ role: role, expectedRev: expectedRev, optionId: oId }),
      pinRespectIntact' = pinRespectIntact,
    }
  }

  action openSubDecisionAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet ok = canOpenSubDecision_valid(state, role, expectedRev).oneOf()
    val newId = state.decisions.length()
    val safeTip = if (state.activePath.length() > 0) state.activePath[state.activePath.length() - 1] else 0
    val newDec: DecisionRecord = {
      id: newId,
      parentOptionId: Present({ id: safeTip }),
      createdSeq: state.nextSeq,
    }
    all {
      state.options.length() > 0,
      state.decisions.length() < MAX_DECISIONS,
      if (ok) all {
        state' = {
          ...state,
          decisions: state.decisions.append(newDec),
          cursor: At_decision({ decisionId: newId }),
          nextSeq: state.nextSeq + 1,
          concludedOptionId: Absent,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role == "agent") and activePathHealthy(state.options, state.assumptions, state.activePath),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvOpenSubDecision({ role: role, expectedRev: expectedRev }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action backtrackAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet targetDepth = 0.to(state.activePath.length() - 1).oneOf()
    nondet disposition = Set("pruned", "deferred").oneOf()
    nondet hasReason = Set(true, false).oneOf()
    nondet ok = canBacktrack_valid(state, role, expectedRev, targetDepth, disposition, hasReason).oneOf()
    val poppedRootId = state.activePath[targetDepth]
    val poppedIds = listDrop(state.activePath, targetDepth)
    val nextActivePath = listTake(state.activePath, targetDepth)
    val targetDecisionId = state.options[poppedRootId].decisionId
    val nextOptions = applyBacktrackOptionsSpec(state.options, poppedRootId, poppedIds, disposition, hasReason)
    all {
      state.activePath.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          options: nextOptions,
          activePath: nextActivePath,
          cursor: At_decision({ decisionId: targetDecisionId }),
          concludedOptionId: Absent,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role != "viewer"),
        pinRespectIntact' = pinRespectIntact and noPinnedFrom(state.options, state.activePath, targetDepth),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        pinRespectIntact' = pinRespectIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvBacktrack({
        role: role,
        expectedRev: expectedRev,
        targetDepth: targetDepth,
        disposition: disposition,
        hasReason: hasReason,
      }),
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action reopenOptionAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet oId = 0.to(state.options.length() - 1).oneOf()
    nondet hasNewEvidence = Set(true, false).oneOf()
    nondet ok = canReopenOption_valid(state, role, expectedRev, oId, hasNewEvidence).oneOf()
    val preOpt = state.options[oId]
    all {
      state.options.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          options: setOptionStatusAt(state.options, oId, "open"),
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role != "viewer") and not(preOpt.vetoed),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
        antiThrashingIntact' = antiThrashingIntact
          and hasNewEvidence
          and (preOpt.status == "pruned" or (preOpt.status == "invalidated" and not(containsId(state.activePath, oId))))
          and optionIntact(state.assumptions, preOpt),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
        antiThrashingIntact' = antiThrashingIntact,
      },
      lastEvent' = EvReopenOption({ role: role, expectedRev: expectedRev, optionId: oId, hasNewEvidence: hasNewEvidence }),
      pinRespectIntact' = pinRespectIntact,
    }
  }

  action concludeAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet ok = canConclude_valid(state, role, expectedRev).oneOf()
    val tip = if (state.activePath.length() > 0) state.activePath[state.activePath.length() - 1] else 0
    all {
      state.options.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          concludedOptionId: Present({ id: tip }),
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role == "agent"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvConclude({ role: role, expectedRev: expectedRev }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action setPinAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet oId = 0.to(state.options.length() - 1).oneOf()
    nondet pinned = Set(true, false).oneOf()
    nondet ok = canSetPin_valid(state, role, expectedRev, oId).oneOf()
    all {
      state.options.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          options: setOptionPinnedAt(state.options, oId, pinned),
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role == "human"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvSetPin({ role: role, expectedRev: expectedRev, optionId: oId, pinned: pinned }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action setVetoAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet oId = 0.to(state.options.length() - 1).oneOf()
    nondet vetoed = Set(true, false).oneOf()
    nondet ok = canSetVeto_valid(state, role, expectedRev, oId).oneOf()
    val nextOptions = setOptionVetoedAt(state.options, oId, vetoed)
    val nextConcluded =
      if (OptId_is_present(state.concludedOptionId) and activePathHealthy(nextOptions, state.assumptions, state.activePath))
        state.concludedOptionId
      else Absent
    all {
      state.options.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          options: nextOptions,
          concludedOptionId: nextConcluded,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role == "human"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvSetVeto({ role: role, expectedRev: expectedRev, optionId: oId, vetoed: vetoed }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action addSteerAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet kind = Set("direct", "force_backtrack", "note").oneOf()
    val maxTarget = if (kind == "direct") state.options.length() - 1 else state.decisions.length() - 1
    nondet targetId = 0.to(maxTarget).oneOf()
    nondet ok = canAddSteer_valid(state, role, expectedRev, kind, targetId).oneOf()
    val newSteer: SteerRecord = {
      id: state.steers.length(),
      kind: kind,
      targetId: targetId,
      status: "open",
    }
    val nextConcluded = if (kind == "note") state.concludedOptionId else Absent
    all {
      state.steers.length() < MAX_STEERS,
      maxTarget >= 0,
      if (ok) all {
        state' = {
          ...state,
          steers: state.steers.append(newSteer),
          concludedOptionId: nextConcluded,
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role == "human"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvAddSteer({ role: role, expectedRev: expectedRev, kind: kind, targetId: targetId }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action resolveSteerAction = {
    nondet role = Set("agent", "human", "viewer").oneOf()
    nondet expectedRev = revCandidates.oneOf()
    nondet sId = 0.to(state.steers.length() - 1).oneOf()
    nondet ok = canResolveSteer_valid(state, role, expectedRev, sId).oneOf()
    all {
      state.steers.length() > 0,
      if (ok) all {
        state' = {
          ...state,
          steers: resolveSteerAt(state.steers, sId),
          rev: state.rev + 1,
        },
        lastApplied' = true,
        roleBoundaryIntact' = roleBoundaryIntact and (role != "viewer"),
        staleFenceIntact' = staleFenceIntact and (expectedRev == state.rev),
      } else all {
        state' = state,
        lastApplied' = false,
        roleBoundaryIntact' = roleBoundaryIntact,
        staleFenceIntact' = staleFenceIntact,
      },
      lastEvent' = EvResolveSteer({ role: role, expectedRev: expectedRev, steerId: sId }),
      pinRespectIntact' = pinRespectIntact,
      antiThrashingIntact' = antiThrashingIntact,
    }
  }

  action step = any {
    addAssumptionAction,
    setAssumptionStatusAction,
    addOptionAction,
    chooseOptionAction,
    openSubDecisionAction,
    backtrackAction,
    reopenOptionAction,
    concludeAction,
    setPinAction,
    setVetoAction,
    addSteerAction,
    resolveSteerAction,
  }

  // System Safety Invariant
  val Safety =
    wellFormed(state)
    and roleBoundaryIntact
    and pinRespectIntact
    and staleFenceIntact
    and antiThrashingIntact
    and (countOpenFrontier(state.options) <= state.options.length())
    and (countOpenBlockingSteers(state.steers) == 0 implies not(hasOpenBlockingSteer(state.steers)))
}

module landscape_sim {
  import landscape_protocol(
    MAX_ASSUMPTIONS = 2,
    MAX_OPTIONS = 4,
    MAX_DECISIONS = 3,
    MAX_STEERS = 2
  ).*
}

// -*- mode: Bluespec; -*-
// RAW-COVERAGE: qnt-owner RAW-STAT-BLOCK-MULTIATTACK-001
// UNIT-PROFILE-COVERAGE: qnt-owner stat-block.multiattack
// KERNEL-COVERAGE: qnt-owner BATTLE.SPELL.SLOW_MULTIATTACK_ATTACK_CAP BATTLE.STAT_BLOCK.MULTIATTACK

module statBlockMultiattack {
  type StatBlockProcedureRef = int

  type StatBlockDispatchSubject =
    | StatBlockDispatchProcedure({ procedureRef: StatBlockProcedureRef })
    // Includes spending movement to right yourself under Prone.
    | StatBlockMovementSubject
    | StatBlockDropProneSubject
    | StatBlockEndTurnSubject
    | StatBlockBonusActionSubject
    | StatBlockOrdinaryActionSubject

  // One entry per dispatch occurrence. A single-ref occurrence names a fixed
  // attack; a longer one lists the attacks the creature may choose between for
  // that occurrence ("using X or Y in any combination"). An occurrence shares no
  // procedure with a later one, or the later one offers all of its procedures
  // ("It can replace one attack with a Tail attack"). A dispatch consumes the
  // first that offers its procedure, so wider choices stay open the longest.
  // `alternativeOccurrences` is what the creature can make instead ("or it makes
  // two Hurl Flame attacks"), often nothing. The first attack picks between them.
  type StatBlockMultiattackProfile = {
    dispatchOccurrences: List[List[StatBlockProcedureRef]],
    alternativeOccurrences: List[List[StatBlockProcedureRef]],
  }

  type StatBlockMultiattackDispatchAllowance =
    | AllListedDispatches
    | OneListedDispatch

  type StatBlockMultiattackState =
    | StatBlockMultiattackReadyToAct
    | StatBlockMultiattackActionSpent
    | StatBlockMultiattackTurnEnded
    | StatBlockMultiattackDispatching({
        pendingOccurrences: List[List[StatBlockProcedureRef]],
        alternativeOccurrences: List[List[StatBlockProcedureRef]],
        allowance: StatBlockMultiattackDispatchAllowance,
      })

  pure def initialStatBlockMultiattackState: StatBlockMultiattackState =
    StatBlockMultiattackReadyToAct

  pure def legalStatBlockProcedureRefs(procedureRefs: List[StatBlockProcedureRef]): bool =
    procedureRefs.foldl(true, (legal, procedureRef) => legal and procedureRef >= 0)

  pure def statBlockProcedureRefsContain(
    procedureRefs: List[StatBlockProcedureRef],
    procedureRef: StatBlockProcedureRef
  ): bool =
    procedureRefs.foldl(false, (found, candidate) => found or candidate == procedureRef)

  pure def strictlyIncreasingStatBlockProcedureRefs(
    procedureRefs: List[StatBlockProcedureRef]
  ): bool =
    procedureRefs.foldl(
      { increasing: true, started: false, previous: 0 },
      (acc, procedureRef) => {
        increasing: acc.increasing and (not(acc.started) or acc.previous < procedureRef),
        started: true,
        previous: procedureRef,
      }
    ).increasing

  pure def legalStatBlockMultiattackOccurrence(occurrence: List[StatBlockProcedureRef]): bool = all {
    occurrence.length() >= 1,
    legalStatBlockProcedureRefs(occurrence),
    strictlyIncreasingStatBlockProcedureRefs(occurrence),
  }

  pure def statBlockMultiattackOccurrencesDisjoint(
    left: List[StatBlockProcedureRef],
    right: List[StatBlockProcedureRef]
  ): bool =
    left.foldl(true, (disjoint, procedureRef) =>
      disjoint and not(statBlockProcedureRefsContain(right, procedureRef))
    )

  pure def legalStatBlockMultiattackOccurrences(
    occurrences: List[List[StatBlockProcedureRef]]
  ): bool = all {
    occurrences.foldl(true, (legal, occurrence) =>
      legal and legalStatBlockMultiattackOccurrence(occurrence)
    ),
    occurrences.foldl({ legal: true, earlier: List() }, (acc, later) => {
      legal: acc.legal and acc.earlier.foldl(true, (comparable, occurrence) =>
        comparable and (
          statBlockMultiattackOccurrencesDisjoint(occurrence, later) or
          occurrence.foldl(true, (offered, ref) => offered and statBlockProcedureRefsContain(later, ref))
        )
      ),
      earlier: acc.earlier.append(later),
    }).legal,
  }

  pure def legalStatBlockMultiattackOptions(
    occurrences: List[List[StatBlockProcedureRef]],
    alternative: List[List[StatBlockProcedureRef]]
  ): bool = all {
    legalStatBlockMultiattackOccurrences(occurrences.concat(alternative)),
    statBlockMultiattackOccurrencesDisjoint(
      flattenStatBlockMultiattackOccurrences(occurrences),
      flattenStatBlockMultiattackOccurrences(alternative)
    ),
  }

  pure def legalStatBlockMultiattackProfile(profile: StatBlockMultiattackProfile): bool = all {
    profile.dispatchOccurrences.length() >= 1,
    legalStatBlockMultiattackOptions(profile.dispatchOccurrences, profile.alternativeOccurrences),
  }

  // One fixed occurrence per procedure ref.
  pure def fixedStatBlockMultiattackOccurrences(
    procedureRefs: List[StatBlockProcedureRef]
  ): List[List[StatBlockProcedureRef]] =
    procedureRefs.foldl(List(), (occurrences, procedureRef) =>
      occurrences.append(List(procedureRef))
    )

  pure def flattenStatBlockMultiattackOccurrences(
    occurrences: List[List[StatBlockProcedureRef]]
  ): List[StatBlockProcedureRef] =
    occurrences.foldl(List(), (flattened, occurrence) => flattened.concat(occurrence))

  pure def legalStatBlockMultiattackState(state: StatBlockMultiattackState): bool =
    match state {
      | StatBlockMultiattackDispatching(active) => all {
          active.pendingOccurrences.length() > 0,
          legalStatBlockMultiattackOptions(
            active.pendingOccurrences,
            active.alternativeOccurrences
          ),
        }
      | _ => true
    }

  pure def statBlockMultiattackContinuationOpen(state: StatBlockMultiattackState): bool =
    match state {
      | StatBlockMultiattackDispatching(_) => true
      | _ => false
    }

  pure def statBlockMultiattackPendingOccurrences(
    state: StatBlockMultiattackState
  ): List[List[StatBlockProcedureRef]] =
    match state {
      | StatBlockMultiattackDispatching(active) =>
          active.pendingOccurrences.concat(active.alternativeOccurrences)
      | _ => List()
    }

  pure def statBlockMultiattackPendingProcedureRefs(
    state: StatBlockMultiattackState
  ): List[StatBlockProcedureRef] =
    flattenStatBlockMultiattackOccurrences(statBlockMultiattackPendingOccurrences(state))

  pure def statBlockMultiattackDispatchResourceCount(state: StatBlockMultiattackState): int =
    match state {
      | StatBlockMultiattackDispatching(active) =>
          if (active.allowance == OneListedDispatch) 1
          else statBlockMultiattackPendingOccurrences(state).length()
      | _ => 0
    }

  pure def statBlockMultiattackOccurrencesContain(
    occurrences: List[List[StatBlockProcedureRef]],
    procedureRef: StatBlockProcedureRef
  ): bool =
    occurrences.foldl(false, (found, occurrence) =>
      found or statBlockProcedureRefsContain(occurrence, procedureRef)
    )

  // Removes the first, and so the narrowest, occurrence that offers the procedure.
  pure def removeFirstStatBlockMultiattackOccurrence(
    occurrences: List[List[StatBlockProcedureRef]],
    procedureRef: StatBlockProcedureRef
  ): List[List[StatBlockProcedureRef]] =
    occurrences.foldl(
      { removed: false, remaining: List() },
      (acc, candidate) =>
        if (not(acc.removed) and statBlockProcedureRefsContain(candidate, procedureRef)) {
          removed: true,
          remaining: acc.remaining,
        } else {
          removed: acc.removed,
          remaining: acc.remaining.append(candidate),
        }
    ).remaining

  pure def multiattackDispatchSubjectPermitted(
    state: StatBlockMultiattackState,
    subject: StatBlockDispatchSubject
  ): bool =
    if (not(statBlockMultiattackContinuationOpen(state))) true
    else match subject {
      | StatBlockMovementSubject => true
      | StatBlockDropProneSubject => true
      | StatBlockEndTurnSubject => true
      | StatBlockDispatchProcedure(v) =>
        statBlockProcedureRefsContain(
          statBlockMultiattackPendingProcedureRefs(state),
          v.procedureRef
        )
      | _ => false
    }

  pure def activateStatBlockMultiattack(
    state: StatBlockMultiattackState,
    profile: StatBlockMultiattackProfile,
    allowance: StatBlockMultiattackDispatchAllowance,
  ): StatBlockMultiattackState =
    match state {
      | StatBlockMultiattackReadyToAct =>
          if (not(legalStatBlockMultiattackProfile(profile))) state
          else StatBlockMultiattackDispatching({
            pendingOccurrences: profile.dispatchOccurrences,
            alternativeOccurrences: profile.alternativeOccurrences,
            allowance: allowance,
          })
      | _ => state
    }

  pure def resolveStatBlockMultiattackDispatch(
    state: StatBlockMultiattackState,
    procedureRef: StatBlockProcedureRef
  ): StatBlockMultiattackState = match state {
    | StatBlockMultiattackDispatching(active) => {
        // The option this attack belongs to; the other one is given up.
        val chosen =
          if (statBlockMultiattackOccurrencesContain(active.pendingOccurrences, procedureRef))
            active.pendingOccurrences
          else active.alternativeOccurrences
        val remaining = removeFirstStatBlockMultiattackOccurrence(chosen, procedureRef)
        if (not(statBlockMultiattackOccurrencesContain(chosen, procedureRef))) state
        else if (active.allowance == OneListedDispatch or remaining.length() == 0)
          StatBlockMultiattackActionSpent
        else StatBlockMultiattackDispatching({
          pendingOccurrences: remaining,
          alternativeOccurrences: List(),
          allowance: active.allowance,
        })
      }
    | _ => state
  }

  pure def endStatBlockMultiattackTurn(
    state: StatBlockMultiattackState
  ): StatBlockMultiattackState =
    StatBlockMultiattackTurnEnded
}

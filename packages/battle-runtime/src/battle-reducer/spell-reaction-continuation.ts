import type { BattleSubject } from "../battle-subjects.ts";
import type {
  ActionSpellBattleResolutionInput,
  BattleFill,
  BattleInterruptedProcedure,
  BattleSpatialMeleeSpellAttackProxyCommitCheckpoint,
  BattleSiphoningSpellCastCommitCheckpoint,
  BonusActionSpellBattleResolutionInput,
} from "../battle-state-execution.ts";
import { optionalProperty } from "../optional-property.ts";

type SpellReactionContinuation = {
  readonly subject: BattleSubject;
  readonly fills: readonly BattleFill[];
};

type SpellReplayContinuationInput =
  | ActionSpellBattleResolutionInput
  | (BonusActionSpellBattleResolutionInput & {
      readonly glyphStoredSpellReleaseReplay?: never;
    })
  | {
      readonly subject: BattleSubject;
      readonly fills: readonly BattleFill[];
      readonly reactionContinuation?: SpellReactionContinuation;
      readonly glyphStoredSpellReleaseReplay?: never;
      readonly spatialMeleeSpellAttackProxyCommitCheckpoint?: BattleSpatialMeleeSpellAttackProxyCommitCheckpoint;
      readonly siphoningSpellCastCommitCheckpoint?: BattleSiphoningSpellCastCommitCheckpoint;
    };

/**
 * The subject a Reaction window this spell opens resumes. A cast run by an
 * enclosing command (a released Readied spell, a familiar's touch delivery)
 * resumes that command, so the command completes its own work once the
 * window closes.
 */
export function spellResumeSubject(input: {
  readonly subject: BattleSubject;
  readonly reactionContinuation?: SpellReactionContinuation;
}): BattleSubject {
  return input.reactionContinuation?.subject ?? input.subject;
}

export function spellReplayContinuation(
  input: SpellReplayContinuationInput,
): Extract<BattleInterruptedProcedure, { readonly kind: "replay" }> {
  if (input.glyphStoredSpellReleaseReplay !== undefined) {
    const { fills, ...witness } = input.glyphStoredSpellReleaseReplay.witness;
    return {
      kind: "replay",
      subject: input.subject,
      fills,
      glyphStoredSpellReleaseReplay: {
        profile: input.glyphStoredSpellReleaseReplay.profile,
        witness,
      },
    };
  }
  return {
    kind: "replay",
    ...(input.reactionContinuation ?? {
      subject: input.subject,
      fills: input.fills,
    }),
    ...optionalProperty(
      "spatialMeleeSpellAttackProxyCommitCheckpoint",
      input.spatialMeleeSpellAttackProxyCommitCheckpoint,
    ),
    ...optionalProperty(
      "siphoningSpellCastCommitCheckpoint",
      input.siphoningSpellCastCommitCheckpoint,
    ),
  };
}

import type { ReadonlyNonEmptyArray } from "@dnd/shared/types";
import type {
  BattleAttackDamageDispositionHole,
  BattleCreatureState,
  BattleFill,
  BattleHoleId,
  BattleOrdinaryHole,
  BattleState,
} from "../battle-state-execution.ts";
import type { CombatantId } from "../identity.ts";
import {
  damageDispositionFillsValidation,
  zeroHitPointReplacementDispositionHole,
} from "./attack-damage-apply.ts";
import {
  concentrationSavingThrowHole,
  damageLifecycleConcentrationSavingThrowFillCheck,
  damageLifecycleConcentrationSavingThrowHoles,
  fillsMatchingHoleIds,
  resolveSaveGatedConditionDamageRepeatSave,
  type BattleHitPointDamageApplication,
} from "./damage-apply.ts";
import { fillsBelongToDeclaredHoles } from "./fill-hole-protocol.ts";
import type { SaveGatedConditionDamageOccurrenceKey } from "./staged-condition-repeat-save.ts";

/** One damage roll's damage to one creature. The fills can hold other answers too. */
type DamageLifecycleInput = {
  readonly state: BattleState;
  readonly fills: readonly BattleFill[];
  readonly target: BattleCreatureState;
  /** The damage after what the target resists. */
  readonly damageAmount: number;
  /** What the target regains instead of taking. */
  readonly absorbedDamage: number;
  readonly repeatSaveOccurrenceKey: SaveGatedConditionDamageOccurrenceKey;
  /** The creature that deals the damage, if any does. */
  readonly damageSourceId?: CombatantId;
};

type DamageApplicationAnswers = Pick<
  BattleHitPointDamageApplication,
  | "concentrationSavingThrow"
  | "damageDisposition"
  | "linkedDefenseResistanceDamageShareConcentrationSavingThrows"
  | "saveGatedConditionDamageRepeatSave"
>;

/** Damage that isn't dealt yet: something is still to be answered, or was answered wrongly. */
export type PendingDamage =
  | {
      readonly tag: "needsHoles";
      readonly holes: ReadonlyNonEmptyArray<BattleOrdinaryHole>;
    }
  | { readonly tag: "invalid"; readonly message: string };

/** What taking the damage asks: repeated saves, Concentration, and dropping to 0 Hit Points. */
export function damageLifecycleAnswers(input: DamageLifecycleInput):
  | {
      readonly tag: "ok";
      readonly answers: DamageApplicationAnswers;
      readonly holeIds: readonly BattleHoleId[];
    }
  | PendingDamage {
  const { state, fills, target, damageAmount } = input;
  const repeatSave = resolveSaveGatedConditionDamageRepeatSave({
    state,
    target,
    damageAmount,
    fills: fillsOfKind(fills, "savingThrowOutcome"),
    damageOccurrenceKey: input.repeatSaveOccurrenceKey,
  });
  if (repeatSave.tag === "invalid") return repeatSave;
  if (repeatSave.tag === "needsHoles")
    return { tag: "needsHoles", holes: repeatSave.missingHoles };
  const concentrationFills = fillsMatchingHoleIds(
    fillsOfKind(fills, "concentrationSavingThrow"),
    damageLifecycleConcentrationSavingThrowHoles({
      state,
      target,
      damageAmount,
    }),
  );
  const concentration = damageLifecycleConcentrationSavingThrowFillCheck({
    state,
    target,
    damageAmount,
    fills: concentrationFills,
  });
  if (concentration.tag !== "ok") return concentration;
  const disposition = damageDispositionAnswer(input);
  if (disposition.tag !== "ok") return disposition;
  const targetConcentrationHole = concentrationSavingThrowHole(
    state,
    target,
    damageAmount,
  );
  return {
    tag: "ok",
    answers: {
      concentrationSavingThrow: concentrationFills.find(
        (fill) => fill.holeId === targetConcentrationHole?.holeId,
      ),
      linkedDefenseResistanceDamageShareConcentrationSavingThrows:
        concentrationFills,
      damageDisposition: disposition.fill?.value,
      saveGatedConditionDamageRepeatSave: repeatSave.context,
    },
    holeIds: [
      ...repeatSave.holes,
      ...concentration.holes,
      ...disposition.holes,
    ].map((hole) => hole.holeId),
  };
}

/** Whether the damage that would drop the target to 0 Hit Points does. */
function damageDispositionAnswer(input: DamageLifecycleInput):
  | {
      readonly tag: "ok";
      readonly holes: readonly BattleAttackDamageDispositionHole[];
      readonly fill:
        | Extract<BattleFill, { readonly kind: "attackDamageDisposition" }>
        | undefined;
    }
  | PendingDamage {
  const hole = zeroHitPointReplacementDispositionHole(input);
  const holes = hole === null ? [] : [hole];
  const dispositionFills = fillsMatchingHoleIds(
    fillsOfKind(input.fills, "attackDamageDisposition"),
    holes,
  );
  const issue = damageDispositionFillsValidation({
    holes,
    fills: dispositionFills,
  });
  if (issue !== null) return { tag: "invalid", message: issue };
  const [fill] = dispositionFills;
  return hole !== null && fill === undefined
    ? { tag: "needsHoles", holes: [hole] }
    : { tag: "ok", holes, fill };
}

export function fillsOfKind<Kind extends BattleFill["kind"]>(
  fills: readonly BattleFill[],
  kind: Kind,
): readonly Extract<BattleFill, { readonly kind: Kind }>[] {
  return fills.filter(
    (fill): fill is Extract<BattleFill, { readonly kind: Kind }> =>
      fill.kind === kind,
  );
}

/** Whether each fill answers a different one of the expected holes. */
export function fillsAnswerDistinctHoles(
  fills: readonly BattleFill[],
  expected: readonly BattleHoleId[],
): boolean {
  const answered = new Set(fills.map((fill) => fill.holeId));
  return (
    answered.size === fills.length &&
    fillsBelongToDeclaredHoles(fills, expected)
  );
}

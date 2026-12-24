import type { ReadonlyNonEmptyArray } from "@dnd/shared/types";
import { isReadonlyArrayNonEmpty } from "effect/Array";

import type {
  BattleAttackDamageDispositionHole,
  BattleConcentrationSavingThrowHole,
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

export type DamageConcentrationAnswers = Pick<
  DamageApplicationAnswers,
  | "concentrationSavingThrow"
  | "linkedDefenseResistanceDamageShareConcentrationSavingThrows"
>;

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
  const concentration = damageLifecycleConcentrationAnswers(input);
  if (concentration.tag === "duplicateFill")
    return {
      tag: "invalid",
      message: "Each Concentration saving throw must be answered once.",
    };
  if (concentration.tag === "needsHoles")
    return { tag: "needsHoles", holes: concentration.holes };
  const disposition = damageDispositionAnswer(input);
  if (disposition.tag !== "ok") return disposition;
  return {
    tag: "ok",
    answers: {
      ...concentration.answers,
      damageDisposition: disposition.fill?.value,
      saveGatedConditionDamageRepeatSave: repeatSave.context,
    },
    holeIds: [
      ...concentration.holeIds,
      ...[...repeatSave.holes, ...disposition.holes].map((hole) => hole.holeId),
    ],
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

/**
 * The Concentration saves that one damage asks for: its target's, and those of
 * everyone who takes the same damage. A procedure that can deal damage more
 * than once tells its holes apart with `holeOf`.
 */
export function damageLifecycleConcentrationAnswers(input: {
  readonly state: BattleState;
  readonly target: BattleCreatureState;
  readonly damageAmount: number;
  readonly fills: readonly BattleFill[];
  readonly holeOf?: (
    hole: BattleConcentrationSavingThrowHole,
  ) => BattleConcentrationSavingThrowHole;
}):
  | {
      readonly tag: "ok";
      readonly answers: DamageConcentrationAnswers;
      readonly holeIds: readonly BattleHoleId[];
    }
  | {
      readonly tag: "needsHoles";
      readonly holes: ReadonlyNonEmptyArray<BattleConcentrationSavingThrowHole>;
      readonly holeIds: readonly BattleHoleId[];
    }
  | { readonly tag: "duplicateFill" } {
  const { target, holeOf = (hole) => hole } = input;
  const fills = fillsOfKind(input.fills, "concentrationSavingThrow");
  const asked = damageLifecycleConcentrationSavingThrowHoles(input).map(
    (lifecycleHole) => {
      const hole = holeOf(lifecycleHole);
      return {
        lifecycleHole,
        hole,
        answers: fills.filter(({ holeId }) => holeId === hole.holeId),
      };
    },
  );
  if (asked.some(({ answers }) => answers.length > 1))
    return { tag: "duplicateFill" };
  const holeIds = asked.map(({ hole }) => hole.holeId);
  const missing = asked.flatMap(({ hole, answers }) =>
    answers.length === 0 ? [hole] : [],
  );
  if (isReadonlyArrayNonEmpty(missing))
    return { tag: "needsHoles", holes: missing, holeIds };
  // The damage looks its answers up by the holes of the lifecycle itself.
  const answered = asked.flatMap(({ lifecycleHole, answers }) =>
    answers.map((fill) => ({
      combatantId: lifecycleHole.combatantId,
      fill: { ...fill, holeId: lifecycleHole.holeId },
    })),
  );
  return {
    tag: "ok",
    answers: {
      concentrationSavingThrow: answered.find(
        ({ combatantId }) => combatantId === target.combatantId,
      )?.fill,
      linkedDefenseResistanceDamageShareConcentrationSavingThrows: answered.map(
        ({ fill }) => fill,
      ),
    },
    holeIds,
  };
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

// A monster's breath: the act the battle offers, the area the table rules, the
// saves it reports, and the one damage roll.
import {
  battleResolutionHolesForTest,
  damageRollFillWithGroups,
  goblinId,
  requireResolved,
  requireHole,
  resolveBattleSubject,
} from "./battle-runtime.test-support.ts";
import {
  discoverBattleActCandidates,
  type BattleFill,
  type BattleHole,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";

export type SavingThrowOutcomeHole = Extract<
  BattleHole,
  { readonly kind: "savingThrowOutcome" }
>;
export type SavingThrowOutcomeFill = Extract<
  BattleFill,
  { readonly kind: "savingThrowOutcome" }
>;

/** The saving-throw damage actions the creature is offered now. */
export const breathActs = (
  state: BattleState,
  monsterId: CombatantId = goblinId,
) =>
  discoverBattleActCandidates(state).filter(
    ({ subject }) =>
      subject.tag === "action" &&
      subject.action === "statBlockAreaSaveDamage" &&
      subject.actorId === monsterId,
  );

/** The creature's one breath, with the question it opens. */
export function breathOf(
  state: BattleState,
  monsterId: CombatantId = goblinId,
): {
  readonly subject: BattleSubject;
  readonly saveHole: SavingThrowOutcomeHole;
} {
  const [act, ...others] = breathActs(state, monsterId);
  const [saveHole] = act?.initialHoles ?? [];
  if (
    act === undefined ||
    others.length > 0 ||
    saveHole?.kind !== "savingThrowOutcome"
  ) {
    throw new Error("Expected one breath and its saving throws.");
  }
  return { subject: act.subject, saveHole };
}

/** The creatures in the area, each with whether its save succeeded. */
export const breathSaves = (
  hole: SavingThrowOutcomeHole,
  saves: readonly (readonly [CombatantId, boolean])[],
  area: {
    readonly originAnchorId?: CombatantId;
    readonly affectedTargetIds?: readonly CombatantId[];
  } = {},
): SavingThrowOutcomeFill => ({
  kind: "savingThrowOutcome",
  holeId: hole.holeId,
  value: {
    area: {
      originAnchorId: goblinId,
      affectedTargetIds: saves.map(([targetId]) => targetId),
      ...area,
    },
    outcomes: saves.map(([targetId, succeeded]) => ({
      targetId,
      succeeded,
      withoutRoll: true,
    })),
  },
});

/** The breath up to its damage roll, and what the battle asks or did then. */
export function breathed(
  state: BattleState,
  saves: readonly (readonly [CombatantId, boolean])[],
  dice: readonly number[],
  monsterId: CombatantId = goblinId,
) {
  const { subject, saveHole } = breathOf(state, monsterId);
  const saveFill = breathSaves(saveHole, saves, { originAnchorId: monsterId });
  const damageHole = requireHole(
    resolveBattleSubject({ state, subject, fills: [saveFill] }),
    "rolledDice",
  );
  const fills = [saveFill, damageRollFillWithGroups(damageHole, [dice])];
  return {
    subject,
    fills,
    damageHole,
    result: resolveBattleSubject({ state, subject, fills }),
  };
}

/** The battle once the breath asked nothing more. */
export const afterBreath = (
  ...input: Parameters<typeof breathed>
): BattleState => requireResolved(breathed(...input).result).state;

/** What the breath asks after its damage roll. */
export const askedAfterDamage = (...input: Parameters<typeof breathed>) => {
  const { result } = breathed(...input);
  if (result.tag !== "needsHoles") {
    throw new Error(`Expected questions, got ${result.tag}.`);
  }
  return battleResolutionHolesForTest(result);
};

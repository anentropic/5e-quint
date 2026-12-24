// KERNEL-COVERAGE: parity-witness BATTLE.ITEM.OWNED_CONSUMABLE_EFFECTS
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test magic-item.owned-consumable-effects
// RAW: .references/srd-5.2.1/magic-items.md, "Potion of Gaseous Form" ("When you
// drink this potion, you gain the effect of the Gaseous Form spell for 1 hour
// (no Concentration required) or until you end the effect as a Bonus Action").
import { canSpendAction } from "@dnd/shared-algebras/action-economy-algebra";
import { ELAPSED_TIME_TICKS_PER_HOUR } from "@dnd/shared-algebras/elapsed-time-algebra";
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import { battleRuntimeSessionWithState } from "../battle-runtime-context.ts";
import {
  requireResolved,
  spellRecord,
  wizardSpellcasting,
} from "../battle-runtime.test-support.ts";
import type { BattleState } from "../battle-state-execution.ts";
import type { BattleSubject } from "../battle-subjects.ts";
import {
  GASEOUS_FORM_EFFECTS,
  moonbeamOn,
  withMistCloudForm,
} from "../gaseous-form.test-support.ts";
import type { CombatantId } from "../identity.ts";
import {
  discoverBattleActCandidates,
  endTurn,
  resolveBattleSubject,
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
} from "../index.ts";
import { moonbeamUnitId } from "../unit-profile-admission-catalog.test-support.ts";
import {
  requireCombatant,
  requireResultHole,
} from "../unit-profile-admission-creature-fixture.test-support.ts";
import { applyBattleHitPointDamage } from "./damage-apply.ts";
import {
  potionBattle,
  resolved,
  use,
  type Method,
  type PotionBattle,
} from "./held-potion.test-support.ts";
import {
  effectiveMovementSpeed,
  representedMovementSpeedKinds,
} from "./movement-speed-facts.ts";
import { revertShapeShiftedCombatantToTrueForm } from "./shape-shifting.ts";
import { tickBattleStateDurationEffects } from "./turn-boundary-lifecycle.ts";

const POTION = "magic_item_potion_of_gaseous_form";

const endWithBonusAction = (actorId: CombatantId) =>
  ({
    tag: "runtimeCommand",
    actorId,
    command: "endMistCloudFormWithBonusAction",
  }) as const satisfies BattleSubject;
const endWithMagicAction = (actorId: CombatantId) =>
  ({
    tag: "action",
    actorId,
    action: "endMistCloudForm",
  }) as const satisfies BattleSubject;

const act = (state: BattleState, subject: BattleSubject) =>
  resolveBattleSubject({ state, subject, fills: [] });

const nextTurn = (state: BattleState, actorId: CombatantId): BattleState =>
  requireResolved(endTurn({ state, actorId })).state;

const effectKinds = (state: BattleState, id: CombatantId) =>
  requireCombatant(state, id).activeEffects.map(({ kind }) => kind);

const speeds = (state: BattleState, id: CombatantId) => {
  const creature = requireCombatant(state, id);
  return representedMovementSpeedKinds(state, creature).map((kind) => [
    kind,
    Number(effectiveMovementSpeed(state, creature, kind)),
  ]);
};

const fallsPending = ({ interruptStack }: BattleState) =>
  interruptStack.flatMap((frame) =>
    frame.kind === "grantedFlightEndFallCleanup" ? [frame.targetId] : [],
  );

/** The ways the creature whose turn it is can end a misty form. */
const waysToEndForm = (state: BattleState) =>
  discoverBattleActCandidates(state).flatMap(({ subject }) =>
    (subject.tag === "action" && subject.action === "endMistCloudForm") ||
    (subject.tag === "runtimeCommand" &&
      subject.command === "endMistCloudFormWithBonusAction")
      ? [subject]
      : [],
  );

/** The battle once the holder has used the potion, still on its turn. */
const used = (battle: PotionBattle, method: Method = "drink") =>
  resolved(use(battle, method));

/** The holder's next turn, in the form the potion gave it. */
function mistyHolderTurn(battle = potionBattle(POTION)): BattleState {
  const { actorId, recipientId } = battle;
  return nextTurn(nextTurn(used(battle), actorId), recipientId);
}

describe("a Potion of Gaseous Form", () => {
  test.each(["drink", "administer"] as const)(
    "turns the creature that swallows it to mist without Concentration (%s)",
    (method) => {
      const battle = potionBattle(POTION);
      const { actorId, recipientId } = battle;
      const [misty, other] =
        method === "drink" ? [actorId, recipientId] : [recipientId, actorId];
      const state = used(battle, method);
      expect(effectKinds(state, misty)).toEqual(GASEOUS_FORM_EFFECTS);
      expect(
        requireCombatant(state, misty).activeEffects.flatMap((effect) =>
          effect.kind === "damageResistance"
            ? [effect.damageType]
            : effect.kind === "conditionImmunity"
              ? [effect.condition]
              : effect.kind === "savingThrowRollMode"
                ? [effect.ability]
                : [],
        ),
      ).toEqual([
        "bludgeoning",
        "piercing",
        "slashing",
        "prone",
        "str",
        "dex",
        "con",
      ]);
      expect(speeds(state, misty)).toEqual([["fly", 10]]);
      expect(effectKinds(state, other)).toEqual([]);
      for (const id of [misty, other])
        expect(requireCombatant(state, id).concentration).toBeNull();
    },
  );

  test("lasts an hour, and asks for a fall as it wears off", () => {
    const battle = potionBattle(POTION);
    const { actorId } = battle;
    let ticked = tickBattleStateDurationEffects(used(battle));
    for (let tick = 2; tick < ELAPSED_TIME_TICKS_PER_HOUR; tick += 1)
      ticked = tickBattleStateDurationEffects(ticked.value);
    expect(effectKinds(ticked.value, actorId)).toEqual(GASEOUS_FORM_EFFECTS);
    expect(ticked.flySpeedGrantEndFallCleanupFrames).toEqual([]);
    ticked = tickBattleStateDurationEffects(ticked.value);
    expect(effectKinds(ticked.value, actorId)).toEqual([]);
    expect(
      ticked.flySpeedGrantEndFallCleanupFrames.map(({ targetId }) => targetId),
    ).toEqual([actorId]);
  });

  test("survives saving and restoring the battle", () => {
    const battle = potionBattle(POTION);
    const session = battleRuntimeSessionWithState(battle.session, used(battle));
    const restored = Result.getOrThrow(
      restoreBattleRuntimeContinuation(
        Result.getOrThrow(retainBattleRuntimeContinuation(session, null)),
      ),
    );
    const effects = ({ state }: typeof session) =>
      requireCombatant(state, battle.actorId).activeEffects;
    expect(effects(restored.session)).toEqual(effects(session));
  });

  test("ends when its creature drops to 0 Hit Points", () => {
    const battle = potionBattle(POTION, { currentHp: 5 });
    const state = used(battle);
    const down = applyBattleHitPointDamage({
      state,
      target: requireCombatant(state, battle.actorId),
      damageAmount: 5,
      damageTypes: ["fire"],
      deathFailuresAtZeroHp: 1,
      saveGatedConditionDamageRepeatSave: { kind: "noRepeatSave" },
    });
    expect(effectKinds(down, battle.actorId)).toEqual([]);
    expect(fallsPending(down)).toEqual([battle.actorId]);
  });

  test("ends when an effect returns its creature to its true form", () => {
    const battle = potionBattle(POTION);
    const reverted = revertShapeShiftedCombatantToTrueForm({
      state: used(battle),
      combatantId: battle.actorId,
    });
    if (reverted.tag !== "reverted") throw new Error("Expected a reversion.");
    expect(effectKinds(reverted.state, battle.actorId)).toEqual([]);
    expect(fallsPending(reverted.state)).toEqual([battle.actorId]);
  });
});

describe("ending what the potion gave", () => {
  test("takes the creature's Bonus Action, and not a Magic action", () => {
    const battle = potionBattle(POTION);
    const { actorId } = battle;
    const state = mistyHolderTurn(battle);
    const subject = endWithBonusAction(actorId);
    expect(waysToEndForm(state)).toEqual([subject]);
    expect(act(state, endWithMagicAction(actorId)).tag).toBe("invalid");

    const ended = requireResolved(act(state, subject)).state;
    expect(effectKinds(ended, actorId)).toEqual([]);
    expect(speeds(ended, actorId)).toEqual([["walk", 30]]);
    expect(fallsPending(ended)).toEqual([actorId]);
    expect(ended.currentTurnResources.currentHasBonusAction).toBe(false);
    expect(canSpendAction(ended.currentTurnResources, "magic")).toBe(true);
  });

  test("waits for the next turn after the Bonus Action that drank it", () => {
    const battle = potionBattle(POTION);
    const state = used(battle);
    expect(waysToEndForm(state)).toEqual([]);
    expect(act(state, endWithBonusAction(battle.actorId)).tag).toBe("invalid");
  });

  test("is up to the creature that the potion was administered to", () => {
    const battle = potionBattle(POTION);
    const { actorId, recipientId } = battle;
    const state = nextTurn(used(battle, "administer"), actorId);
    const subject = endWithBonusAction(recipientId);
    expect(waysToEndForm(state)).toEqual([subject]);
    expect(
      effectKinds(requireResolved(act(state, subject)).state, recipientId),
    ).toEqual([]);
  });

  test("needs a form from a potion, and no answers", () => {
    const { state: before, actorId } = potionBattle(POTION);
    const cast = withMistCloudForm(before, actorId);
    expect(waysToEndForm(cast)).toEqual([endWithMagicAction(actorId)]);
    const subject = endWithBonusAction(actorId);
    for (const state of [before, cast])
      expect(act(state, subject)).toMatchObject({
        tag: "invalid",
        reason: "staleSubject",
        message: "Ending the misty form is no longer available.",
      });
    const battle = potionBattle(POTION);
    const { fills } = use(battle, "drink");
    expect(
      resolveBattleSubject({ state: mistyHolderTurn(battle), subject, fills }),
    ).toMatchObject({ tag: "invalid", reason: "invalidFill" });
  });

  test("leaves a casting's form, which its own Magic action ends", () => {
    const battle = potionBattle(POTION);
    const { actorId } = battle;
    const both = withMistCloudForm(mistyHolderTurn(battle), actorId);
    expect(waysToEndForm(both)).toEqual([
      endWithMagicAction(actorId),
      endWithBonusAction(actorId),
    ]);
    const castLeft = requireResolved(
      act(both, endWithBonusAction(actorId)),
    ).state;
    expect(effectKinds(castLeft, actorId)).toEqual([
      "mistCloudForm",
      "specialSpeedGrant",
    ]);
    expect(fallsPending(castLeft)).toEqual([]);
    const potionLeft = requireResolved(
      act(both, endWithMagicAction(actorId)),
    ).state;
    expect(effectKinds(potionLeft, actorId)).toEqual(GASEOUS_FORM_EFFECTS);
    expect(waysToEndForm(potionLeft)).toEqual([endWithBonusAction(actorId)]);
  });
});

describe("a creature that can't shape-shift", () => {
  /** The holder's turn, in a Moonbeam that the other creature cast on it. */
  function moonlitHolder(potion: string): PotionBattle {
    const battle = potionBattle(
      potion,
      {},
      {
        spellcasting: wizardSpellcasting({
          preparedSpells: [spellRecord(moonbeamUnitId)],
          spellSlots: [{ spellLevel: 2, count: 1 }],
        }),
      },
    );
    const { session, state, actorId, recipientId } = battle;
    const casterTurn = battleRuntimeSessionWithState(
      session,
      nextTurn(state, actorId),
    );
    return {
      ...battle,
      state: nextTurn(
        moonbeamOn(casterTurn, recipientId, actorId),
        recipientId,
      ),
    };
  }

  test("isn't offered the potion, and can give it to another", () => {
    const battle = moonlitHolder(POTION);
    const { state, subject, recipientId } = battle;
    const hole = requireResultHole(act(state, subject), "consumableRecipient");
    expect(hole.choices).toEqual([recipientId]);
    expect(use(battle, "drink").result).toMatchObject({
      tag: "invalid",
      reason: "invalidFill",
    });
    expect(effectKinds(used(battle, "administer"), recipientId)).toContain(
      "mistCloudForm",
    );
  });

  test("can drink a potion that changes no shape", () => {
    const battle = moonlitHolder("magic_item_potion_of_flying");
    expect(effectKinds(used(battle), battle.actorId)).toContain(
      "specialSpeedGrant",
    );
  });
});

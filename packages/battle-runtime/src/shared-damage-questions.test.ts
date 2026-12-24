// Damage that several creatures take at once asks each of them the questions
// its own damage would: whoever warded the target (Warding Bond) and the
// creature a Cloaker or an Animated Rug holds.
// RAW: .references/srd-5.2.1/spells.md, "Warding Bond": "each time it takes
// damage, you take the same amount of damage"; rules-glossary.md,
// "Concentration", "Damage"; character-origins.md, "Relentless Endurance".
import { Hp } from "@dnd/shared/types";
import { describe, expect, test } from "vitest";

import {
  battleId,
  battleProcedureExecutionRefForTest,
  characterSeed,
  damageRollFillWithGroups,
  endTurn,
  fighterId,
  goblinId,
  requireResolved,
  resolveBattleSubject,
  startBattleSessionRight,
  unitFeatureDecisionFill,
  wizardSpellcasting,
} from "./battle-runtime.test-support.ts";
import {
  combatantId,
  type BattleFill,
  type BattleHole,
  type BattleRuntimeSession,
  type BattleState,
  type CombatantId,
} from "./index.ts";
import {
  DAMAGE_SOURCES,
  played,
  rays,
  relentlessEndurance,
  wardedByOrcWith,
  withState,
  type Disposition,
} from "./damage-sources.test-support.ts";
import {
  battleAfterAttack,
  monster,
  rolledAttack,
} from "./stat-block-attack-rider.test-support.ts";
import {
  eldritchBlastUnitId,
  moonbeamUnitId,
  spellCasterId,
} from "./unit-profile-admission-catalog.test-support.ts";
import {
  requireCombatant,
  requireHole,
  requireResultHole,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import {
  moonbeamAreaFill,
  moonbeamEndTurnSaveAct,
  spellAct,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";

const savesAsked = (asked: readonly BattleHole[], creatureId: CombatantId) =>
  asked.filter(
    (hole) =>
      hole.kind === "concentrationSavingThrow" &&
      hole.combatantId === creatureId,
  );

const hpOf = (state: BattleState, creatureId: CombatantId) =>
  Number(requireCombatant(state, creatureId).hp);

describe("battle runtime: damage shared through Warding Bond", () => {
  test.each(Object.entries(DAMAGE_SOURCES))(
    "%s asks whoever shares it for a Concentration save",
    (_name, damage) => {
      const dealt = damage(wardedByOrcWith(100));
      const kept = played(dealt, { concentration: true });
      const lost = played(dealt, { concentration: false });

      expect(savesAsked(kept.asked, spellCasterId).length).toBeGreaterThan(0);
      expect(hpOf(kept.after, spellCasterId)).toBeLessThan(100);
      expect(
        requireCombatant(kept.after, spellCasterId).concentration,
      ).not.toBeNull();
      expect(requireCombatant(lost.after, spellCasterId).concentration).toBe(
        null,
      );
    },
  );
  test("each ray asks for its own save", () => {
    const { asked } = played(
      rays({ spellId: eldritchBlastUnitId }, [10], wardedByOrcWith(100)),
      {
        concentration: true,
      },
    );
    const saves = savesAsked(asked, spellCasterId);

    expect(saves).toHaveLength(2);
    expect(new Set(saves.map(({ holeId }) => holeId)).size).toBe(2);
  });
  test.each(Object.entries(DAMAGE_SOURCES))(
    "%s offers whoever shares it Relentless Endurance",
    (_name, damage) => {
      const dealt = damage(wardedByOrcWith(2));
      const choices: Disposition[] = [];
      const stood = played(dealt, {
        concentration: true,
        disposition: ({ targetId, choices: offered }) => {
          expect(targetId).toBe(spellCasterId);
          const [replacement] = offered.filter(
            ({ kind }) => kind === "zeroHitPointReplacement",
          );
          if (replacement === undefined)
            throw new Error("Expected the choice.");
          choices.push(replacement);
          return replacement;
        },
      });
      const fell = played(dealt, { concentration: true });

      expect(choices).toHaveLength(1);
      expect(hpOf(fell.after, spellCasterId)).toBe(0);
      expect(hpOf(stood.after, spellCasterId)).toBeLessThanOrEqual(1);
    },
  );
});

const druidId = combatantId("druid");

/** A monster on an Orc, beside a caster whose turn it is. */
const monsterOnOrc = (input: {
  readonly slug: "cloaker" | "animated_rug_of_smothering";
  readonly hold: (state: BattleState) => BattleState;
  readonly orcsHp: number;
  readonly orcsTurn?: (state: BattleState) => readonly BattleFill[];
}): BattleRuntimeSession => {
  const session = startBattleSessionRight({
    battleId: battleId("shared-damage-held-creature"),
    combatants: [
      monster(input.slug, goblinId, 20),
      characterSeed({
        initiative: 10,
        currentHp: 100,
        maxHp: 100,
        ...relentlessEndurance,
      }),
      characterSeed({
        combatantId: druidId,
        displayName: "Druid",
        initiative: 5,
        currentHp: 100,
        maxHp: 100,
        attack: null,
        classLevel: 5,
        spellcasting: wizardSpellcasting({
          cantrips: [spellRecord(eldritchBlastUnitId)],
          preparedSpells: [spellRecord(moonbeamUnitId)],
          spellSlots: [{ spellLevel: 2, count: 1 }],
        }),
      }),
    ],
  });
  const held = input.hold(session.state);
  const orcsTurn = requireResolved(
    endTurn({
      state: held,
      actorId: goblinId,
      fills: input.orcsTurn?.(held) ?? [],
    }),
  ).state;
  const { state } = requireResolved(
    endTurn({ state: orcsTurn, actorId: fighterId }),
  );
  const orc = requireCombatant(state, fighterId);
  if (orc.positiveHpUnconscious !== null) throw new Error("Expected it awake.");
  return withState(session, {
    ...state,
    combatants: new Map(state.combatants).set(fighterId, {
      ...orc,
      hp: Hp(input.orcsHp),
      concentration: {
        sourceProcedureRef: battleProcedureExecutionRefForTest("orcs-spell"),
        effectKind: "spellEffect",
      },
    }),
  });
};

describe("battle runtime: damage to a monster that holds a creature", () => {
  test("Moonbeam on a Cloaker asks its target for a Concentration save", () => {
    const session = monsterOnOrc({
      slug: "cloaker",
      hold: (state) => battleAfterAttack({ state, attackName: "Attach" }),
      orcsHp: 100,
    });
    const cast = spellAct({ session, spellId: moonbeamUnitId, slotLevel: 2 });
    const lit = requireResolved(
      resolveBattleSubject({
        state: session.state,
        subject: cast.subject,
        fills: [
          moonbeamAreaFill(requireHole(cast.initialHoles, "spellAreaChoice")),
        ],
      }),
    ).state;
    const cloakersTurn = withState(
      session,
      requireResolved(endTurn({ state: lit, actorId: druidId })).state,
    );
    const { asked, after } = played(
      {
        state: cloakersTurn.state,
        subject: moonbeamEndTurnSaveAct(cloakersTurn, goblinId).subject,
        damagedId: goblinId,
        dice: [10, 10],
      },
      { concentration: false },
    );

    expect(savesAsked(asked, fighterId)).toMatchObject([
      { damageAmount: 10, dc: 10 },
    ]);
    expect(hpOf(cloakersTurn.state, goblinId) - hpOf(after, goblinId)).toBe(10);
    expect(requireCombatant(after, fighterId).concentration).toBeNull();
  });
  test("Eldritch Blast on a rug asks the creature it smothers for one per beam", () => {
    const session = monsterOnOrc({
      slug: "animated_rug_of_smothering",
      hold: (state) => {
        const { subject, fills, result } = rolledAttack({
          state,
          attackName: "Smother",
          notation: "static",
        });
        return requireResolved(
          resolveBattleSubject({
            state,
            subject,
            fills: [
              ...fills,
              unitFeatureDecisionFill(
                requireResultHole(result, "unitFeatureDecision"),
                "use",
              ),
            ],
          }),
        ).state;
      },
      orcsHp: 100,
      orcsTurn: (state) => [
        damageRollFillWithGroups(
          requireResultHole(
            endTurn({ state, actorId: goblinId }),
            "rolledDice",
          ),
          [[1, 1]],
        ),
      ],
    });
    const { asked, after } = played(
      {
        state: session.state,
        subject: spellAct({ session, spellId: eldritchBlastUnitId }).subject,
        damagedId: goblinId,
        dice: [10],
      },
      { concentration: false },
    );

    expect(savesAsked(asked, fighterId)).toMatchObject([{ damageAmount: 5 }]);
    expect(hpOf(session.state, fighterId) - hpOf(after, fighterId)).toBe(10);
    expect(requireCombatant(after, fighterId).concentration).toBeNull();
  });
});

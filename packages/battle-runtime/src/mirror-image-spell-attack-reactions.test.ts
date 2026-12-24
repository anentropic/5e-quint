// Mirror Image's duplicates are rolled at a spell attack's hit, before the
// Reactions to that hit. A Reaction can turn the hit into a miss, or lower the
// roll of a hit that stands: the attack goes on either way, and the duplicates
// aren't rolled again.
import { Schema } from "effect";
import { describe, expect, test } from "vitest";
import { movementFeet } from "@dnd/shared/types";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import {
  settleBattleRuntimeTransaction,
  type BattleRuntimeTransactionOperation,
  type BattleRuntimeTransactionResult,
} from "./battle-runtime-transaction.ts";
import {
  attackRollFill,
  battleProcedureExecutionRefForSpellHoleForTest,
  battleFrontierInterruptDecisionForState,
  cuttingWordsAttackOnlyUnit,
  cuttingWordsResource,
  damageRollFillWithGroups,
  endTurn,
  interruptDecisionFill,
  reactionModifierChoice,
  requireCharacterSpellProcedureRefForTest,
  requireResolved,
  resolveBattleSubject,
  resolveReadySpellForTest,
  rolledDiceGroup,
  wizardSpellcasting,
} from "./battle-runtime.test-support.ts";
import {
  BattleHoleSchema,
  cantripSpellInvocationRef,
  combatantId,
  type BattleFill,
  type BattleHole,
  type BattleInterruptDecision,
  type BattleRuntimeSession,
  type BattleState,
  type CombatantId,
} from "./index.ts";
import {
  fireBoltUnitId,
  mirrorImageUnitId,
  rayOfFrostUnitId,
  scorchingRayUnitId,
  spellCasterId as defenderId,
  spellTargetId as attackerId,
} from "./unit-profile-admission-catalog.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  damageTypeChoiceFill,
  savingThrowOutcomeFill,
  spellAct,
  spellTargetFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";

const SPELL_ATTACKS = [
  { spellId: fireBoltUnitId, attacks: 1 },
  { spellId: scorchingRayUnitId, attacks: 3 },
  { spellId: "ice_knife", attacks: 1 },
  { spellId: "chromatic_orb", attacks: 1 },
] as const;
type SpellAttack = (typeof SPELL_ATTACKS)[number];

/** Hits the defender's Armor Class of 12, but not once Shield raises it. */
const HIT = { total: 14, naturalD20: 10 } as const;
const MISS = { total: 2, naturalD20: 1 } as const;
const DUPLICATES_MISSED = [[1, 1, 2]] as const;
const DUPLICATE_HIT = [[6, 6, 6]] as const;

const cuttingWords = cuttingWordsAttackOnlyUnit();

/** A bystander who can hold a Readied Ray of Frost for a failed save. */
const watcherId = combatantId("mirror-image-spell-attack-watcher");

/** The attacker's turn, with the defender's three duplicates up. */
function battleWithDuplicates({ hasCuttingWords = true } = {}) {
  const session = spellBattle({
    extraTargetIds: [watcherId],
    extraTargetSpellcasting: wizardSpellcasting({
      cantrips: [spellRecord(rayOfFrostUnitId)],
      preparedSpells: [],
    }),
    preparedSpells: [spellRecord(mirrorImageUnitId), spellRecord("shield")],
    spellSlots: [
      { spellLevel: 1, count: 1 },
      { spellLevel: 2, count: 1 },
    ],
    casterClassLevels: [{ className: "bard", level: 3 }],
    ...(hasCuttingWords
      ? {
          casterUnitRefs: [
            {
              unit: cuttingWords,
              supportProfiles: ["reactionRollOrDamageReduction"],
            },
          ],
          casterResources: [cuttingWordsResource({ unit: cuttingWords })],
        }
      : {}),
    targetSpellcasting: wizardSpellcasting({
      cantrips: [spellRecord(fireBoltUnitId)],
      preparedSpells: [
        spellRecord(scorchingRayUnitId),
        spellRecord("ice_knife"),
        spellRecord("chromatic_orb"),
      ],
      spellSlots: [
        { spellLevel: 1, count: 1 },
        { spellLevel: 2, count: 1 },
      ],
    }),
  });
  const cast = requireResolved(
    resolveBattleSubject({
      state: session.state,
      subject: spellAct({ session, spellId: mirrorImageUnitId, slotLevel: 2 })
        .subject,
      fills: [],
    }),
  );
  const turn = requireResolved(
    endTurn({ state: cast.state, actorId: defenderId }),
  );
  return battleRuntimeSessionForTest({ ...session, state: turn.state });
}

/** The attacker's next turn, with the watcher's spell held for a failed save. */
function withWatcherReady(session: BattleRuntimeSession): BattleRuntimeSession {
  const pass = (state: BattleState, actorId: CombatantId) =>
    requireResolved(endTurn({ state, actorId })).state;
  const readied = requireResolved(
    resolveReadySpellForTest({
      state: pass(session.state, attackerId),
      actorId: watcherId,
      procedureRef: requireCharacterSpellProcedureRefForTest(
        session,
        watcherId,
        cantripSpellInvocationRef(rayOfFrostUnitId, "spellAttackDamage"),
      ),
      trigger: "saveFailed",
    }),
  );
  return battleRuntimeSessionForTest({
    ...session,
    state: pass(pass(readied.state, watcherId), defenderId),
  });
}

/** The spell cast at the defender, answered one question at a time. */
function castAtDefender(spell: SpellAttack, session = battleWithDuplicates()) {
  return castAt(defenderId, spell, session);
}

function castAt(
  targetId: CombatantId,
  { spellId, attacks }: SpellAttack,
  session: BattleRuntimeSession,
) {
  const { subject } = spellAct({ session, spellId });
  let latest: BattleRuntimeTransactionResult | null = null;
  const settle = (operation: BattleRuntimeTransactionOperation) => {
    latest = settleBattleRuntimeTransaction({
      session: latest?.resolution.session ?? session,
      transaction: latest?.tag === "needsHoles" ? latest.transaction : null,
      operation,
    });
    return latest;
  };
  const answer = (...fills: readonly BattleFill[]) =>
    settle({ kind: "ordinarySubject", subject, fills });
  let asked = answer();
  if (spellId === "chromatic_orb") {
    asked = answer(
      damageTypeChoiceFill(requireAsked(asked, "damageTypeChoice"), "fire"),
    );
  }
  for (let index = 0; index < attacks; index++) {
    asked = answer(
      spellTargetFill(
        requireAsked(asked, "targetChoice"),
        spellId,
        attackerId,
        targetId,
      ),
    );
  }
  return {
    answer,
    decide: (decision: BattleInterruptDecision) => {
      if (latest === null) throw new Error("Expected a Reaction window.");
      return settle({
        kind: "interruptDecision",
        fill: interruptDecisionFill(
          requireAsked(latest, "interruptDecision"),
          decision,
        ),
      });
    },
    attackRoll: requireAsked(asked, "attackRoll"),
  };
}

type Cast = ReturnType<typeof castAtDefender>;

function askedHoles(
  result: BattleRuntimeTransactionResult,
): readonly BattleHole[] {
  if (result.tag !== "needsHoles") {
    throw new Error(
      `Expected a question, got ${result.tag}${result.tag === "invalid" ? `: ${result.resolution.message}` : ""}.`,
    );
  }
  const { frontier } = result.resolution.envelope;
  return frontier.kind === "interruptDecision"
    ? [frontier.decisionHole]
    : frontier.holes;
}

function requireAsked<Kind extends BattleHole["kind"]>(
  result: BattleRuntimeTransactionResult,
  kind: Kind,
): Extract<BattleHole, { readonly kind: Kind }> {
  const holes = askedHoles(result);
  const hole = holes.find(
    (candidate): candidate is Extract<BattleHole, { readonly kind: Kind }> =>
      candidate.kind === kind,
  );
  if (hole === undefined) {
    throw new Error(
      `Expected ${kind}, got ${holes.map((candidate) => candidate.kind).join()}.`,
    );
  }
  return hole;
}

/** The roll for the duplicates that an attack's hit asks for. */
function duplicateRoll(
  cast: Cast,
  attackRoll = cast.attackRoll,
  rolled: Parameters<typeof attackRollFill>[1] = HIT,
) {
  const hole = requireAsked(
    cast.answer(attackRollFill(attackRoll, rolled)),
    "rolledDice",
  );
  expect(hole).toMatchObject({
    duplicateHitInterceptionRoll: {
      targetId: defenderId,
      remainingDuplicates: 3,
    },
  });
  return hole;
}

/** The attack hits, no duplicate takes it, and the Reactions to it open. */
function hitPastDuplicates(cast: Cast): BattleState {
  return cast.answer(
    damageRollFillWithGroups(duplicateRoll(cast), DUPLICATES_MISSED),
  ).resolution.session.state;
}

function decline(responderId: CombatantId): BattleInterruptDecision {
  return { kind: "decline", responderId };
}

function castShield(state: BattleState): BattleInterruptDecision {
  const choice = battleFrontierInterruptDecisionForState(state)?.choices.find(
    (candidate) =>
      candidate.kind === "nestedProcedure" &&
      candidate.subject.command === "castTriggeredReactionSpell",
  );
  if (
    choice?.kind !== "nestedProcedure" ||
    choice.subject.command !== "castTriggeredReactionSpell"
  ) {
    throw new Error("Expected the defender's Shield.");
  }
  return {
    kind: "resolve",
    responderId: defenderId,
    choice: {
      kind: "castTriggeredReactionSpell",
      procedureRef: choice.subject.procedureRef,
      fills: [],
    },
  };
}

function lowerAttackRoll(
  state: BattleState,
  reduction: number,
): BattleInterruptDecision {
  const decision = battleFrontierInterruptDecisionForState(state);
  const choice = reactionModifierChoice(
    decision?.choices ?? [],
    cuttingWords.id,
    "attackRollReduction",
  );
  return {
    kind: "resolve",
    responderId: defenderId,
    choice: {
      kind: "reactionRollOrDamageReduction",
      procedureRef: choice.modifier.procedureRef,
      modifierKind: "attackRollReduction",
      fills: choice.initialHoles.map((hole) => ({
        kind: "rolledDice",
        holeId: hole.holeId,
        value: [rolledDiceGroup([reduction])],
      })),
    },
  };
}

function defender(state: BattleState) {
  const creature = state.combatants.get(defenderId);
  if (creature === undefined) throw new Error("Expected the defender.");
  return {
    hp: Number(creature.hp),
    duplicates: creature.activeEffects.flatMap((effect) =>
      effect.kind === "duplicateHitInterception"
        ? [effect.remainingDuplicates]
        : [],
    ),
  };
}

const UNHURT = defender(battleWithDuplicates().state);

/** What comes after the first attack misses. */
function expectAttackMissed(
  { spellId }: SpellAttack,
  cast: Cast,
  after: BattleRuntimeTransactionResult,
) {
  expect(defender(after.resolution.session.state)).toEqual(UNHURT);
  switch (spellId) {
    case "fire_bolt":
    case "chromatic_orb":
      expect(after.tag).toBe("settled");
      break;
    case "scorching_ray":
      expect(requireAsked(after, "attackRoll").holeId).not.toBe(
        cast.attackRoll.holeId,
      );
      break;
    case "ice_knife":
      requireAsked(after, "savingThrowOutcome");
      break;
  }
}

describe.each(SPELL_ATTACKS)("$spellId against Mirror Image", (spell) => {
  test("Shield can turn the hit into a miss after the duplicates' roll", () => {
    const cast = castAtDefender(spell);
    expectAttackMissed(
      spell,
      cast,
      cast.decide(castShield(hitPastDuplicates(cast))),
    );
  });

  test("Cutting Words can turn the hit into a miss after the duplicates' roll", () => {
    const cast = castAtDefender(spell);
    expectAttackMissed(
      spell,
      cast,
      cast.decide(lowerAttackRoll(hitPastDuplicates(cast), 6)),
    );
  });

  test.each([
    ["declined Reactions", () => decline(defenderId)],
    ["a lowered roll that still hits", (state) => lowerAttackRoll(state, 1)],
  ] satisfies readonly (readonly [
    string,
    (state: BattleState) => BattleInterruptDecision,
  ])[])("the hit goes on to its damage after %s", (_name, decision) => {
    const cast = castAtDefender(spell);
    const damage = requireAsked(
      cast.decide(decision(hitPastDuplicates(cast))),
      "rolledDice",
    );

    expect(damage).not.toHaveProperty("duplicateHitInterceptionRoll");
  });

  test("a miss takes no roll for the duplicates", () => {
    const duplicates = duplicateRoll(castAtDefender(spell));
    const cast = castAtDefender(spell);

    expect(
      cast.answer(
        attackRollFill(cast.attackRoll, MISS),
        damageRollFillWithGroups(duplicates, DUPLICATES_MISSED),
      ),
    ).toMatchObject({
      tag: "invalid",
      resolution: { message: expect.stringMatching(/only valid after a/) },
    });
  });
});

test("a ray after the one that Shield stopped rolls for the duplicates", () => {
  const cast = castAtDefender(SPELL_ATTACKS[1]);
  const second = requireAsked(
    cast.decide(castShield(hitPastDuplicates(cast))),
    "attackRoll",
  );
  const hit = cast.answer(
    attackRollFill(second, { total: 25, naturalD20: 19 }),
  );

  expect(requireAsked(hit, "rolledDice")).toMatchObject({
    duplicateHitInterceptionRoll: { remainingDuplicates: 3 },
  });
});

describe("Ice Knife's burst against Mirror Image", () => {
  const ICE_KNIFE = SPELL_ATTACKS[2];

  /** Fails the burst's save and passes on the Reaction to it. */
  function failBurstSave(cast: Cast, asked: BattleRuntimeTransactionResult) {
    cast.answer(
      savingThrowOutcomeFill(requireAsked(asked, "savingThrowOutcome"), [
        { targetId: defenderId, succeeded: false },
      ]),
    );
    return cast.decide(decline(watcherId));
  }

  test.each([
    ["Shield", castShield],
    ["Cutting Words", (state) => lowerAttackRoll(state, 6)],
  ] satisfies readonly (readonly [
    string,
    (state: BattleState) => BattleInterruptDecision,
  ])[])(
    "a Reaction to the save leaves the attack that %s stopped a miss",
    (_name, stop) => {
      const cast = castAtDefender(
        ICE_KNIFE,
        withWatcherReady(battleWithDuplicates()),
      );
      const missed = cast.decide(stop(hitPastDuplicates(cast)));

      expect(
        requireAsked(failBurstSave(cast, missed), "rolledDice"),
      ).not.toHaveProperty("duplicateHitInterceptionRoll");
    },
  );

  test("a Reaction to the save leaves the duplicate that the attack hit destroyed once", () => {
    const cast = castAtDefender(
      ICE_KNIFE,
      withWatcherReady(battleWithDuplicates()),
    );
    const hitDuplicate = cast.answer(
      damageRollFillWithGroups(duplicateRoll(cast), DUPLICATE_HIT),
    );
    const burstDamage = requireAsked(
      failBurstSave(cast, hitDuplicate),
      "rolledDice",
    );
    const after = cast.answer(damageRollFillWithGroups(burstDamage, [[1, 1]]));

    expect(after.tag).toBe("settled");
    expect(defender(after.resolution.session.state)).toEqual({
      hp: UNHURT.hp - 2,
      duplicates: [2],
    });
  });
});

describe("Chromatic Orb's chain against Mirror Image", () => {
  const CHROMATIC_ORB = SPELL_ATTACKS[3];
  const DUPLICATE_HIT = [[1, 3, 2]] as const;
  /** Two d8s match, so the orb leaps. */
  const LEAPING_DAMAGE = [[4, 4, 1]] as const;

  /** The attack hits a duplicate, and the orb asks whether it leaps. */
  function leapRoll(
    cast: Cast,
    attackRoll?: Parameters<typeof attackRollFill>[1],
  ) {
    return requireAsked(
      cast.answer(
        damageRollFillWithGroups(
          duplicateRoll(cast, cast.attackRoll, attackRoll),
          DUPLICATE_HIT,
        ),
      ),
      "rolledDice",
    );
  }

  test("a duplicate that takes the hit is destroyed, and the orb leaps on from its caster", () => {
    const cast = castAtDefender(
      CHROMATIC_ORB,
      battleWithDuplicates({ hasCuttingWords: false }),
    );
    const roll = leapRoll(cast);
    expect(roll).toMatchObject({ critical: false, decidesOnlyLeap: true });
    expect(
      Schema.encodeUnknownSync(BattleHoleSchema, {
        onExcessProperty: "error",
      })(roll),
    ).toEqual(roll);

    const leap = requireAsked(
      cast.answer(damageRollFillWithGroups(roll, LEAPING_DAMAGE)),
      "targetChoice",
    );
    expect(leap).toMatchObject({
      choices: [attackerId, watcherId],
      spellLeapTargetSpatialFactRequest: { previousTargetId: defenderId },
    });

    const damage = requireAsked(
      cast.answer(
        attackRollFill(
          leapTo(cast, leap, { from: defenderId, to: watcherId }),
          HIT,
        ),
      ),
      "rolledDice",
    );
    expect(damage).not.toHaveProperty("decidesOnlyLeap");
    const after = cast.answer(damageRollFillWithGroups(damage, LEAPING_DAMAGE));
    const { state } = after.resolution.session;

    expect(after.tag).toBe("settled");
    expect(defender(state)).toEqual({ ...UNHURT, duplicates: [2] });
    // 12 Hit Points, less the leap's 4 + 4 + 1.
    expect(Number(state.combatants.get(watcherId)?.hp)).toBe(3);
  });

  test("the orb ends at a duplicate when no two d8s match", () => {
    const cast = castAtDefender(CHROMATIC_ORB);
    const after = cast.answer(
      damageRollFillWithGroups(leapRoll(cast), [[1, 2, 3]]),
    );

    expect(after.tag).toBe("settled");
    expect(defender(after.resolution.session.state)).toEqual({
      ...UNHURT,
      duplicates: [2],
    });
  });

  test("a natural 20 on a duplicate doubles the d8s that can match", () => {
    const cast = castAtDefender(CHROMATIC_ORB);
    const roll = leapRoll(cast, { total: 24, naturalD20: 20 });
    expect(roll).toMatchObject({ critical: true });

    requireAsked(
      cast.answer(damageRollFillWithGroups(roll, [[1, 2, 3, 4, 5, 5]])),
      "targetChoice",
    );
  });

  /** The leap from one creature to the next, up to its attack roll. */
  function leapTo(
    cast: Cast,
    leap: Extract<BattleHole, { readonly kind: "targetChoice" }>,
    { from, to }: { readonly from: CombatantId; readonly to: CombatantId },
  ) {
    const target = spellTargetFill(leap, "chromatic_orb", attackerId, to);
    return requireAsked(
      cast.answer({
        ...target,
        spatialFacts: [
          ...(target.spatialFacts ?? []),
          {
            kind: "spellLeapTargetWithinRange",
            previousTargetId: from,
            targetId: to,
            sourceProcedureRef:
              battleProcedureExecutionRefForSpellHoleForTest(leap),
            rangeFeet: movementFeet(30),
          },
        ],
      }),
      "attackRoll",
    );
  }

  /** The leap from the watcher to the defender, up to its attack roll. */
  function leapToDefender(cast: Cast, asked: BattleRuntimeTransactionResult) {
    return leapTo(cast, requireAsked(asked, "targetChoice"), {
      from: watcherId,
      to: defenderId,
    });
  }

  /** A leap onto the defender after the Reaction to the hit on the watcher. */
  function leapAfterReaction() {
    const cast = castAt(watcherId, CHROMATIC_ORB, battleWithDuplicates());
    cast.answer(attackRollFill(cast.attackRoll, HIT));
    const damage = requireAsked(cast.decide(decline(defenderId)), "rolledDice");
    return {
      cast,
      attackRoll: leapToDefender(
        cast,
        cast.answer(damageRollFillWithGroups(damage, LEAPING_DAMAGE)),
      ),
    };
  }

  test("a leap's miss takes no roll for the duplicates after a Reaction to the first hit", () => {
    const hit = leapAfterReaction();
    const duplicates = duplicateRoll(hit.cast, hit.attackRoll);
    const { cast, attackRoll } = leapAfterReaction();

    expect(
      cast.answer(
        attackRollFill(attackRoll, MISS),
        damageRollFillWithGroups(duplicates, DUPLICATES_MISSED),
      ),
    ).toMatchObject({
      tag: "invalid",
      resolution: {
        message:
          "Duplicate-interception roll is only valid after a chained spell attack hits.",
      },
    });
  });

  /** The last leap onto the defender, up to the roll for the duplicates. */
  function lastLeapToDefender() {
    const cast = castAt(
      watcherId,
      CHROMATIC_ORB,
      battleWithDuplicates({ hasCuttingWords: false }),
    );
    const damage = requireAsked(
      cast.answer(attackRollFill(cast.attackRoll, HIT)),
      "rolledDice",
    );
    const attackRoll = leapToDefender(
      cast,
      cast.answer(damageRollFillWithGroups(damage, LEAPING_DAMAGE)),
    );
    return { cast, duplicates: duplicateRoll(cast, attackRoll) };
  }

  test("the last leap onto a creature with duplicates rolls for them, but not for damage", () => {
    const { cast, duplicates } = lastLeapToDefender();
    const after = cast.answer(
      damageRollFillWithGroups(duplicates, DUPLICATE_HIT),
    );
    const { state } = after.resolution.session;

    expect(after.tag).toBe("settled");
    expect(defender(state)).toEqual({ ...UNHURT, duplicates: [2] });
    // 12 Hit Points, less the first hit's 4 + 4 + 1.
    expect(Number(state.combatants.get(watcherId)?.hp)).toBe(3);
  });

  test("a duplicate that takes the last hit refuses a damage roll", () => {
    const missed = lastLeapToDefender();
    missed.cast.answer(
      damageRollFillWithGroups(missed.duplicates, DUPLICATES_MISSED),
    );
    const damage = requireAsked(
      missed.cast.decide(decline(defenderId)),
      "rolledDice",
    );
    const { cast, duplicates } = lastLeapToDefender();

    expect(
      cast.answer(
        damageRollFillWithGroups(duplicates, DUPLICATE_HIT),
        damageRollFillWithGroups(damage, LEAPING_DAMAGE),
      ),
    ).toMatchObject({
      tag: "invalid",
      resolution: {
        message:
          "Chained spell damage is not valid when a duplicate takes the hit of the last attack.",
      },
    });
  });

  test("the roll for a leap past a duplicate needs the spell's own dice", () => {
    const cast = castAtDefender(CHROMATIC_ORB);

    expect(
      cast.answer(damageRollFillWithGroups(leapRoll(cast), [[4, 4]])).tag,
    ).toBe("invalid");
  });

  test("the orb can't leap past a duplicate when no two d8s match", () => {
    const matched = castAtDefender(CHROMATIC_ORB);
    const leap = requireAsked(
      matched.answer(
        damageRollFillWithGroups(leapRoll(matched), LEAPING_DAMAGE),
      ),
      "targetChoice",
    );
    const cast = castAtDefender(CHROMATIC_ORB);

    expect(
      cast.answer(
        damageRollFillWithGroups(leapRoll(cast), [[1, 2, 3]]),
        spellTargetFill(leap, "chromatic_orb", attackerId, watcherId),
      ),
    ).toMatchObject({
      tag: "invalid",
      resolution: {
        message:
          "chosen-damage bouncing attack chain can continue only after duplicate d8 damage faces and remaining leap budget.",
      },
    });
  });
});

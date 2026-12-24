// KERNEL-COVERAGE: parity-witness BATTLE.STAT_BLOCK.WEAPON_CORROSION
// RAW: .references/srd-5.2.1/monsters-A-Z.md, "Black Pudding", Corrosive Form: "A
// creature that hits the pudding with a melee attack roll takes 4 (1d8) Acid
// damage. Nonmagical ammunition is destroyed immediately after hitting the
// pudding and dealing any damage. Any nonmagical weapon takes a cumulative -1
// penalty to attack rolls immediately after dealing damage to the pudding and
// coming into contact with it. The weapon is destroyed if the penalty reaches
// -5." The Gray Ooze's is the same without the Acid damage. ASSUMPTIONS.md A180
// says how it is read.
import {
  statBlockId,
  unitId as parseSharedUnitId,
} from "@dnd/shared/game-facts";
import { movementFeet, PositiveInteger } from "@dnd/shared/types";
import { assertStatBlockForTest } from "@dnd/surface/surface/stat-block-catalog.test-support";
import { describe, expect, test } from "vitest";
import {
  attackActionOptionsForActor,
  offHandAttackActionOptionsForActor,
} from "./battle-reducer/attack-damage-apply.ts";
import { isCharacterBattleCreatureState } from "./battle-reducer/creature-state-queries.ts";
import {
  battleObjectIsDestroyed,
  battleObjectIsOnGround,
} from "./battle-reducer/object-custody-queries.ts";
import { stateWithOwnedWeaponChange } from "./battle-reducer/owned-weapon-custody.ts";
import {
  characterWithWeaponAttackPenalty,
  weaponAttackPenalty,
} from "./battle-reducer/weapon-attack-penalty.ts";
import { wildShapeEquipmentObjectRefs } from "./battle-reducer/wild-shape-equipment.ts";
import { battleAmmunitionStock } from "./battle-ammunition.ts";
import { battleRuntimeSessionForTest } from "./battle-runtime-session.test-support.ts";
import {
  attackDamageDispositionFill,
  attackRollFill,
  attackTargetFill,
  battleId,
  battleObjectId,
  characterAttackSubjectForTest,
  characterSeed,
  cuttingWordsDamageOnlyUnit,
  cuttingWordsResource,
  damageRollFill,
  endTurn,
  fighterAttackSubject,
  fighterId,
  goblinAttackSubject,
  greataxeWeaponMasterySelections,
  masteryCleaveUnitRefs,
  testGreataxeAttack,
  targetFill,
  attackTargetSpatialFact,
  attackExecutionSelectionForSubjectForTest,
  triggeredUseDecisionFill,
  goblinId,
  battleTablePositionId,
  interruptDecisionFill,
  requireResolved,
  rolledDiceGroup,
  startBattleSessionRight,
  statBlockCatalog,
  statBlockCreatureInit,
  testCharacterWeaponAttackForUnit,
  testDaggerAttack,
  testSlingAttack,
  unitFeatureDecisionFill,
  wizardId,
} from "./battle-runtime.test-support.ts";
import {
  battleResolutionHolesForTest,
  resolveBattleSubject,
} from "./battle-runtime.test-support.ts";
import type {
  CharacterWeaponMagic,
  WeaponBonusTemplateMagic,
} from "./character-weapon-execution-schema.ts";
import {
  combatantId,
  discoverBattleActCandidates,
  type BattleFill,
  type BattleHole,
  type BattleObjectId,
  type BattleRuntimeSession,
  type BattleState,
  type BattleSubject,
  type CombatantId,
} from "./index.ts";
import { pickUpLoadoutWeapon } from "./loadout-weapon-pickup.test-support.ts";
import { battleStateWithStatBlockMechanicsForTest } from "./magic-resistance.test-support.ts";
import { beginReaction } from "./reaction-attack.test-support.ts";
import { playedAttack } from "./saved-battle-attack.test-support.ts";
import {
  requireCombatant,
  zeroAbilityWeaponAttack,
} from "./unit-profile-admission-creature-fixture.test-support.ts";
import {
  magicWeaponUnitId,
  spellCasterId,
  trueStrikeUnitId,
} from "./unit-profile-admission-catalog.test-support.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import {
  bonusSpellAct,
  spellAct,
  weaponAttackDamageEnhancementTargetItemFill,
} from "./unit-profile-admission-spell-fill.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import {
  decodeUnitRecordSync,
  trueStrikeInput,
} from "./unit-profile-admission.test-support.ts";

type Seed = Parameters<typeof characterSeed>[0];

const oozeId = combatantId("combatant:ooze");
const weapon = (name: string) =>
  testCharacterWeaponAttackForUnit(parseSharedUnitId(`weapon_${name}`));
const mainWeapon = (name: string) => battleObjectId(`main:weapon_${name}`);
const maceId = mainWeapon("mace");
const daggerId = mainWeapon("dagger");
const greataxeId = mainWeapon("greataxe");

type Ooze = "black_pudding" | "gray_ooze";
const oozeStatBlock = (name: Ooze) =>
  assertStatBlockForTest(statBlockCatalog, statBlockId(`stat_block_${name}`));
const ooze = (name: Ooze, currentHp = name === "gray_ooze" ? 22 : 68) =>
  statBlockCreatureInit({
    combatantId: oozeId,
    statBlock: oozeStatBlock(name),
    initiative: 10,
    currentHp,
  });

/** The Fighter's turn first, with a Mace unless told otherwise, then the ooze's. */
const fight = (
  seed: Partial<Seed> = {},
  name: Ooze = "black_pudding",
  currentHp?: number,
) =>
  startBattleSessionRight({
    battleId: battleId("battle:corrosive-form"),
    combatants: [
      characterSeed({
        initiative: 20,
        attack: weapon("mace"),
        currentHp: 40,
        maxHp: 40,
        ...seed,
      }),
      ooze(name, currentHp),
    ],
  });

const penaltyOf = (
  state: BattleState,
  objectId: BattleObjectId = maceId,
  ownerId: CombatantId = fighterId,
) => weaponAttackPenalty(state.combatants.get(ownerId), objectId);
const isDestroyed = (
  state: BattleState,
  objectId: BattleObjectId = maceId,
  ownerId: CombatantId = fighterId,
) => battleObjectIsDestroyed(state, ownerId, objectId);

const plusOne: WeaponBonusTemplateMagic = {
  kind: "bonusTemplate",
  templateUnitId: parseSharedUnitId("magic_item_weapon_1_2_or_3"),
  variantId: "magic_item_weapon_plus_1",
  bonus: 1,
};

/** A Fighter with a Sling, which fires Ammunition. */
const slingFight = () =>
  fight({
    attack: testSlingAttack(),
    ammunitionStocks: [battleAmmunitionStock("sling_bullet", 20)],
  });

/** The Fighter's attack that throws the weapon. */
const throwOf = (
  state: BattleState,
  objectId: BattleObjectId,
): BattleSubject => {
  const attack = attackActionOptionsForActor(state, fighterId).find(
    (option) =>
      option.kind === "weapon" &&
      option.weaponObjectId === objectId &&
      option.weaponDelivery?.kind === "thrown",
  );
  if (attack?.kind !== "weapon") throw new Error("Expected a throw.");
  return {
    tag: "action",
    actorId: fighterId,
    action: "attack",
    procedureRef: attack.procedureRef,
    attackAbility: attack.ability,
    attackDamageType: attack.weapon.damage.damageType,
    weaponDelivery: "thrown",
  };
};

const requireCharacter = (state: BattleState, id: CombatantId) => {
  const character = requireCombatant(state, id);
  if (!isCharacterBattleCreatureState(character))
    throw new Error("Expected a character.");
  return character;
};
const requireFighter = (state: BattleState) =>
  requireCharacter(state, fighterId);

/** The battle with Corrosive Form given to another monster. */
const corrosive = (state: BattleState, targetId: CombatantId): BattleState =>
  battleStateWithStatBlockMechanicsForTest(state, targetId, {
    weaponCorrosion: { weaponDestroyedAtPenalty: PositiveInteger(5) },
  });

/** The battle with the weapon already corroded. */
const corroded = (
  session: BattleRuntimeSession,
  penalty: number,
  objectId: BattleObjectId = maceId,
  ownerId: CombatantId = fighterId,
): BattleRuntimeSession => {
  const { state } = session;
  const owner = characterWithWeaponAttackPenalty(
    requireCharacter(state, ownerId),
    objectId,
    penalty,
  );
  return battleRuntimeSessionForTest({
    ...session,
    state: {
      ...state,
      combatants: new Map(state.combatants).set(ownerId, owner),
    },
  });
};

type Strike = {
  readonly subject?: BattleSubject;
  readonly targetId?: CombatantId;
  readonly hits?: boolean;
  /** Answers a question otherwise than a hit for a roll of 1 does. */
  readonly answer?: (hole: BattleHole) => BattleFill | undefined;
};

const strikeAnswer =
  ({ targetId = oozeId, hits = true, answer }: Strike) =>
  (hole: BattleHole): BattleFill => {
    const given = answer?.(hole);
    if (given !== undefined) return given;
    if (hole.kind === "targetChoice")
      return attackTargetFill(hole, fighterId, targetId);
    if (hole.kind === "attackRoll")
      return attackRollFill(hole, {
        total: hits ? 25 : 2,
        naturalD20: hits ? 15 : 2,
        ...(hole.rollMode === undefined ? {} : { rollMode: hole.rollMode }),
      });
    if (hole.kind === "rolledDice") return damageRollFill(hole, 1);
    if (hole.kind === "attackDamageDisposition")
      return attackDamageDispositionFill(hole, { kind: "ordinaryDamage" });
    throw new Error(`Unexpected question: ${hole.kind}.`);
  };

/** The Fighter's attack with the weapon in its main hand. */
const mainAttack = (state: BattleState) => {
  const attack = requireFighter(state).origin.attack;
  if (attack === null) throw new Error("Expected a weapon.");
  return fighterAttackSubject(state, String(attack.weapon.weaponUnitId));
};

/** An attack by the Fighter, up to the Acid damage it may be dealt back. */
const struck = (session: BattleRuntimeSession, strike: Strike = {}) =>
  playedAttack(
    session,
    strike.subject ?? mainAttack(session.state),
    strikeAnswer(strike),
  );

const acidSubject = (state: BattleState) =>
  discoverBattleActCandidates(state).find(
    ({ subject }) =>
      subject.tag === "runtimeCommand" &&
      subject.command === "resolveMeleeHitRetaliatoryDamage",
  )?.subject;

/** The Acid damage dealt back for a hit, the d8 showing `roll`. */
const burned = (session: BattleRuntimeSession, roll = 1) => {
  const subject = acidSubject(session.state);
  if (subject === undefined) throw new Error("Expected the Acid damage.");
  return struck(session, {
    subject,
    answer: (hole) =>
      hole.kind === "rolledDice" ? damageRollFill(hole, roll) : undefined,
  });
};

/** The Fighter's next turn, the Acid damage of its last hit dealt. */
const nextTurn = (session: BattleRuntimeSession): BattleRuntimeSession => {
  const { state } =
    acidSubject(session.state) === undefined
      ? session
      : burned(session).session;
  const oozeTurn = requireResolved(endTurn({ state, actorId: fighterId }));
  return battleRuntimeSessionForTest({
    ...session,
    state: requireResolved(endTurn({ state: oozeTurn.state, actorId: oozeId }))
      .state,
  });
};

const attackBonusAsked = (asked: readonly BattleHole[]) =>
  asked.flatMap((hole) =>
    hole.kind === "attackRoll" ? [Number(hole.attackBonus)] : [],
  );

const offeredAttacks = (state: BattleState) =>
  attackActionOptionsForActor(state, fighterId).flatMap((attack) =>
    attack.kind === "weapon"
      ? [
          {
            objectId: attack.weaponObjectId,
            attackBonus: Number(attack.attackBonus ?? attack.abilityModifier),
            attackPenalty: attack.attackPenalty,
          },
        ]
      : [],
  );

describe("the Acid damage of Corrosive Form", () => {
  test("a creature that hits the Black Pudding takes 1d8", () => {
    const { session, after } = struck(fight());
    expect(requireCombatant(after, fighterId).hp).toBe(40);
    const acid = burned(session, 7);
    expect(acid.asked).toEqual([
      expect.objectContaining({
        kind: "rolledDice",
        meleeHitRetaliatoryDamage: {
          targetId: fighterId,
          sourceCombatantId: oozeId,
          damage: { expr: { dice: 1, dieSize: 8 }, damageType: "acid" },
        },
      }),
    ]);
    expect(requireCombatant(acid.after, fighterId).hp).toBe(40 - 7);
    expect(acidSubject(acid.after)).toBeUndefined();
  });

  test("the Gray Ooze deals none, and corrodes the weapon", () => {
    const { after } = struck(fight({}, "gray_ooze"));
    expect(acidSubject(after)).toBeUndefined();
    expect(penaltyOf(after)).toBe(1);
  });

  test("a hit the pudding is Immune to gets it back, and leaves the weapon whole", () => {
    const { after } = struck(fight({ attack: weapon("longsword") }));
    expect(requireCombatant(after, oozeId).hp).toBe(68);
    expect(acidSubject(after)).toBeDefined();
    expect(penaltyOf(after, mainWeapon("longsword"))).toBe(0);
  });

  test("a hit that kills the pudding gets it back, and corrodes the weapon", () => {
    const { after, session } = struck(fight({}, "black_pudding", 1));
    expect(requireCombatant(after, oozeId).hp).toBe(0);
    expect(penaltyOf(after)).toBe(1);
    expect(requireCombatant(burned(session, 7).after, fighterId).hp).toBe(33);
  });

  test("an Unarmed Strike's hit gets it back", () => {
    const session = fight();
    const { after } = struck(session, {
      subject: fighterAttackSubject(session.state, "Unarmed Strike"),
    });
    expect(acidSubject(after)).toBeDefined();
    expect(requireFighter(after).origin.weaponAttackPenalties).toBeUndefined();
  });

  test("a monster's melee hit gets it back", () => {
    const session = startBattleSessionRight({
      battleId: battleId("battle:goblin-and-pudding"),
      combatants: [
        statBlockCreatureInit({ initiative: 20 }),
        ooze("black_pudding"),
      ],
    });
    for (const [name, dealt] of [
      ["Scimitar", true],
      ["Shortbow", false],
    ] as const) {
      const { after } = playedAttack(
        session,
        goblinAttackSubject(session.state, name),
        (hole) =>
          hole.kind === "targetChoice"
            ? attackTargetFill(hole, goblinId, oozeId)
            : strikeAnswer({})(hole),
      );
      expect(acidSubject(after) !== undefined, name).toBe(dealt);
    }
  });

  test("a miss, a throw and a shot get none", () => {
    expect(acidSubject(struck(fight(), { hits: false }).after)).toBeUndefined();
    const dagger = fight({ attack: testDaggerAttack() });
    expect(
      acidSubject(
        struck(dagger, { subject: throwOf(dagger.state, daggerId) }).after,
      ),
    ).toBeUndefined();
    expect(acidSubject(struck(slingFight()).after)).toBeUndefined();
  });
});

describe("the attack penalty of Corrosive Form", () => {
  test("grows with each hit that deals damage, and destroys the weapon at -5", () => {
    let session = fight();
    const bonuses: number[] = [];
    for (const penalty of [1, 2, 3, 4]) {
      const hit = struck(session);
      bonuses.push(...attackBonusAsked(hit.asked));
      expect(penaltyOf(hit.after)).toBe(penalty);
      expect(isDestroyed(hit.after)).toBe(false);
      session = nextTurn(hit.session);
      expect(offeredAttacks(session.state)).toEqual([
        { objectId: maceId, attackBonus: 3 - penalty, attackPenalty: penalty },
      ]);
    }
    const last = struck(session);
    expect([...bonuses, ...attackBonusAsked(last.asked)]).toEqual([
      3, 2, 1, 0, -1,
    ]);
    // The damage isn't lowered: 1 on the die plus 3 each time.
    expect(requireCombatant(last.after, oozeId).hp).toBe(68 - 5 * 4);
    expect(isDestroyed(last.after)).toBe(true);
    expect(requireFighter(last.after).origin).not.toHaveProperty(
      "weaponAttackPenalties",
    );
    expect(offeredAttacks(nextTurn(last.session).state)).toEqual([]);
  });

  test("a miss leaves the weapon as it was", () => {
    expect(penaltyOf(struck(fight(), { hits: false }).after)).toBe(0);
  });

  test("another monster leaves the weapon as it was", () => {
    const { after } = struck(
      startBattleSessionRight({
        battleId: battleId("battle:goblin"),
        combatants: [
          characterSeed({ initiative: 20, attack: weapon("mace") }),
          statBlockCreatureInit({ combatantId: goblinId, initiative: 10 }),
        ],
      }),
      { targetId: goblinId },
    );
    expect(acidSubject(after)).toBeUndefined();
    expect(penaltyOf(after)).toBe(0);
  });

  test.each<readonly [string, CharacterWeaponMagic]>([
    ["a +1 weapon", plusOne],
    [
      "a magic weapon its wielder isn't attuned to",
      {
        kind: "unattunedTemplate",
        templateUnitId: parseSharedUnitId("magic_item_defender"),
        variantId: "magic_item_defender",
      },
    ],
  ])("%s takes none", (_, magic) => {
    const mace = weapon("mace");
    const { after } = struck(
      fight({ attack: { ...mace, weapon: { ...mace.weapon, magic } } }),
    );
    expect(requireCombatant(after, oozeId).hp).toBeLessThan(68);
    expect(acidSubject(after)).toBeDefined();
    expect(penaltyOf(after)).toBe(0);
  });

  test("a weapon that shoots doesn't touch the pudding", () => {
    const { after } = struck(slingFight());
    expect(requireCombatant(after, oozeId).hp).toBeLessThan(68);
    expect(penaltyOf(after, mainWeapon("sling"))).toBe(0);
  });

  test("each weapon has its own", () => {
    const offHandId = battleObjectId("off:weapon_dagger");
    const session = fight({
      attack: testDaggerAttack(),
      offHandAttack: { ...testDaggerAttack(), weaponObjectId: offHandId },
      selectedLoadout: {
        weapon: {
          itemId: daggerId,
          unitId: parseSharedUnitId("weapon_dagger"),
          grip: "one_handed",
        },
        offHandWeapon: {
          itemId: offHandId,
          unitId: parseSharedUnitId("weapon_dagger"),
        },
      },
    });
    const first = burned(struck(corroded(session, 3, offHandId)).session);
    expect(penaltyOf(first.after, daggerId)).toBe(1);
    const [offHand] = offHandAttackActionOptionsForActor(
      first.after,
      fighterId,
    );
    if (offHand === undefined) throw new Error("Expected the other Dagger.");
    expect(offHand).toMatchObject({ attackPenalty: 3 });
    const second = struck(first.session, {
      subject: {
        tag: "bonusAction",
        actorId: fighterId,
        action: "offHandAttack",
        procedureRef: offHand.procedureRef,
        attackAbility: offHand.ability,
        attackDamageType: offHand.weapon.damage.damageType,
      },
    });
    expect(penaltyOf(second.after, daggerId)).toBe(1);
    expect(penaltyOf(second.after, offHandId)).toBe(4);
  });
});

describe("a thrown weapon", () => {
  const thrown = (penalty: number) => {
    const session = corroded(
      fight({ attack: testDaggerAttack() }),
      penalty,
      daggerId,
    );
    return struck(session, { subject: throwOf(session.state, daggerId) });
  };

  test("lands with its penalty, and keeps it once picked up", () => {
    const { after } = thrown(2);
    expect(battleObjectIsOnGround(after, fighterId, daggerId)).toBe(true);
    const pickedUp = pickUpLoadoutWeapon(after, fighterId, daggerId);
    if (pickedUp.tag !== "applied") throw new Error(pickedUp.message);
    expect(penaltyOf(pickedUp.state, daggerId)).toBe(3);
  });

  test("that is destroyed lands nowhere", () => {
    const { after } = thrown(4);
    expect(isDestroyed(after, daggerId)).toBe(true);
    expect(battleObjectIsOnGround(after, fighterId, daggerId)).toBe(false);
    expect(pickUpLoadoutWeapon(after, fighterId, daggerId)).toMatchObject({
      tag: "invalid",
      reason: "weaponDestroyed",
    });
  });
});

describe("a destroyed weapon", () => {
  const clubId = mainWeapon("club");
  const armed = () =>
    corroded(
      fight({
        otherOwnedWeapons: [{ itemId: clubId, attack: weapon("club") }],
      }),
      4,
    );

  test("can't be equipped, and leaves its hand free for another weapon", () => {
    const { after } = struck(armed());
    for (const change of [
      { kind: "equip", objectId: maceId, slot: "mainWeapon" },
      { kind: "stow", objectId: maceId },
      {
        kind: "drop",
        objectId: maceId,
        positionId: battleTablePositionId("x"),
      },
    ] as const) {
      expect(
        stateWithOwnedWeaponChange(after, fighterId, change),
      ).toMatchObject({ tag: "invalid", reason: "weaponDestroyed" });
    }
    const drawn = stateWithOwnedWeaponChange(after, fighterId, {
      kind: "equip",
      objectId: clubId,
      slot: "mainWeapon",
    });
    if (drawn.tag !== "applied") throw new Error(drawn.message);
    expect(isDestroyed(drawn.state)).toBe(true);
    expect(offeredAttacks(drawn.state).map(({ objectId }) => objectId)).toEqual(
      [clubId],
    );
  });

  test("isn't part of the equipment of a Wild Shape", () => {
    const { after } = struck(armed());
    const named = (state: BattleState) =>
      JSON.stringify(
        wildShapeEquipmentObjectRefs(state, requireFighter(state)),
      );
    expect(named(armed().state)).toContain(maceId);
    expect(named(after)).not.toContain(maceId);
    expect(named(after)).toContain(clubId);
  });
});

test("copies of a weapon are offered apart once one is corroded", () => {
  const copies = [battleObjectId("dagger:1"), battleObjectId("dagger:2")];
  const [first, second] = copies;
  if (first === undefined || second === undefined) throw new Error("Two.");
  const session = fight({
    attack: null,
    otherOwnedWeapons: [
      { itemId: first, attack: testDaggerAttack() },
      { itemId: second, attack: testDaggerAttack() },
    ],
  });
  const offered = ({ state }: BattleRuntimeSession) => [
    ...new Set(offeredAttacks(state).map(({ objectId }) => objectId)),
  ];
  expect(offered(session)).toEqual([first]);
  expect(offered(corroded(session, 2, first))).toEqual([first, second]);
});

describe("a second attack in the same action", () => {
  const secondId = combatantId("combatant:second-target");
  /** A Greataxe's Cleave, or Horde Breaker, on two creatures with the trait. */
  const twoOozes = (penalty: number) => {
    const session = startBattleSessionRight({
      battleId: battleId("battle:two-oozes"),
      combatants: [
        characterSeed({
          initiative: 20,
          attack: testGreataxeAttack(),
          weaponMasteries: greataxeWeaponMasterySelections(),
          characterUnitRefs: masteryCleaveUnitRefs(),
        }),
        statBlockCreatureInit({ combatantId: goblinId, initiative: 10 }),
        statBlockCreatureInit({ combatantId: secondId, initiative: 9 }),
      ],
    });
    const state = [goblinId, secondId].reduce(corrosive, session.state);
    return corroded(
      battleRuntimeSessionForTest({ ...session, state }),
      penalty,
      greataxeId,
    );
  };
  const cleave = (session: BattleRuntimeSession) => {
    const subject = mainAttack(session.state);
    return struck(session, {
      subject,
      targetId: goblinId,
      answer: (hole) =>
        hole.kind === "unitFeatureDecision"
          ? unitFeatureDecisionFill(hole, "use")
          : hole.kind === "targetChoice" && hole.label.includes("Cleave")
            ? targetFill(hole, secondId, [
                attackTargetSpatialFact(
                  fighterId,
                  secondId,
                  attackExecutionSelectionForSubjectForTest(subject),
                ),
                {
                  kind: "cleaveSecondTargetWithin5FeetOfFirstTarget",
                  attackerId: fighterId,
                  firstTargetId: goblinId,
                  secondTargetId: secondId,
                },
              ])
            : undefined,
    });
  };

  test("has the penalty the first hit gave the weapon", () => {
    const { asked, after } = cleave(twoOozes(0));
    expect(attackBonusAsked(asked)).toEqual([3, 2]);
    expect(penaltyOf(after, greataxeId)).toBe(2);
  });

  test("can destroy the weapon", () => {
    const { asked, after } = cleave(twoOozes(3));
    expect(attackBonusAsked(asked)).toEqual([0, -1]);
    expect(isDestroyed(after, greataxeId)).toBe(true);
  });

  test("can't be made once the first hit destroyed the weapon", () => {
    const { asked, after } = cleave(twoOozes(4));
    expect(attackBonusAsked(asked)).toEqual([-1]);
    expect(asked.map(({ kind }) => kind)).not.toContain("unitFeatureDecision");
    expect(isDestroyed(after, greataxeId)).toBe(true);
    expect(requireCombatant(after, secondId).hp).toBe(
      requireCombatant(twoOozes(4).state, secondId).hp,
    );
  });
});

test.each([
  "opportunityAttack",
  "releaseReadiedAttack",
  "retaliationAttack",
] as const)("the weapon of a Reaction is corroded: %s", (kind) => {
  const { started, subject, facts } = beginReaction(kind, (state) =>
    corrosive(state, goblinId),
  );
  for (const [hits, penalty] of [
    [true, 1],
    [false, 1], // Graze deals damage on a miss.
  ] as const) {
    const fills: BattleFill[] = [facts];
    let result = resolveBattleSubject({ state: started.state, subject, fills });
    while (result.tag === "needsHoles") {
      const [hole] = battleResolutionHolesForTest(result);
      if (hole === undefined) throw new Error("Expected a question.");
      fills.push(
        hole.kind === "triggeredUseDecision"
          ? triggeredUseDecisionFill(hole, "use")
          : strikeAnswer({ targetId: goblinId, hits })(hole),
      );
      result = resolveBattleSubject({ state: started.state, subject, fills });
    }
    const { state } = requireResolved(result);
    expect(
      requireFighter(state).origin.weaponAttackPenalties?.map(
        (entry) => entry.penalty,
      ),
      hits ? "hit" : "miss",
    ).toEqual([penalty]);
  }
});

describe("a spellcaster", () => {
  /** A caster with a Mace on its turn, with a Black Pudding to fight. */
  const casterFight = (
    spells: Partial<Parameters<typeof spellBattle>[0]>,
  ): BattleRuntimeSession =>
    spellBattle({
      attack: zeroAbilityWeaponAttack("weapon_mace"),
      casterWeaponProficiencies: [
        { kind: "weapon_category", category: "simple" },
      ],
      statBlockTargets: [
        {
          combatantId: oozeId,
          statBlock: oozeStatBlock("black_pudding"),
          initiative: 5,
        },
      ],
      ...spells,
    });
  const casterPenalty = (state: BattleState) =>
    penaltyOf(state, maceId, spellCasterId);
  const corrodedMace = (session: BattleRuntimeSession, penalty: number) =>
    corroded(session, penalty, maceId, spellCasterId);

  test("attacks with True Strike with the penalty, and corrodes the weapon", () => {
    const trueStrike = decodeUnitRecordSync(trueStrikeInput);
    if (trueStrike.kind !== "spell") throw new Error("Expected True Strike.");
    const session = casterFight({ cantrips: [trueStrike] });
    const cast = (from: BattleRuntimeSession) =>
      playedAttack(
        from,
        spellAct({ session: from, spellId: trueStrikeUnitId }).subject,
        (hole) => {
          if (hole.kind === "targetChoice")
            return attackTargetFill(hole, spellCasterId, oozeId);
          return hole.kind === "damageTypeChoice"
            ? {
                kind: "damageTypeChoice",
                holeId: hole.holeId,
                value: "radiant",
              }
            : strikeAnswer({})(hole);
        },
      );
    const whole = cast(session);
    expect(casterPenalty(whole.after)).toBe(1);
    expect(acidSubject(whole.after)).toBeDefined();
    const worn = cast(corrodedMace(session, 4));
    expect(attackBonusAsked(worn.asked)).toEqual(
      attackBonusAsked(whole.asked).map((bonus) => bonus - 4),
    );
    expect(isDestroyed(worn.after, maceId, spellCasterId)).toBe(true);
  });

  test("keeps a weapon from corroding with Magic Weapon, which mends nothing", () => {
    const session = corrodedMace(
      casterFight({
        preparedSpells: [spellRecord(magicWeaponUnitId)],
        spellSlots: [{ spellLevel: 2, count: 1 }],
      }),
      2,
    );
    const enchanted = playedAttack(
      session,
      bonusSpellAct({ session, spellId: magicWeaponUnitId, slotLevel: 2 })
        .subject,
      (hole) => {
        if (hole.kind !== "weaponAttackDamageEnhancementTargetItem")
          throw new Error(`Unexpected question: ${hole.kind}.`);
        return weaponAttackDamageEnhancementTargetItemFill(hole, {
          holderCombatantId: spellCasterId,
          itemId: maceId,
        });
      },
    );
    const { asked, after } = playedAttack(
      enchanted.session,
      characterAttackSubjectForTest(enchanted.after, spellCasterId, "Mace"),
      (hole) =>
        hole.kind === "targetChoice"
          ? attackTargetFill(hole, spellCasterId, oozeId)
          : strikeAnswer({})(hole),
    );
    expect(attackBonusAsked(asked)).toEqual([0 - 2 + 1]);
    expect(requireCombatant(after, oozeId).hp).toBeLessThan(68);
    expect(casterPenalty(after)).toBe(2);
  });

  test.each([
    ["chill_touch", true],
    ["fire_bolt", false],
  ] as const)("gets Acid back for a melee spell attack: %s", (name, dealt) => {
    const session = casterFight({ cantrips: [spellRecord(name)] });
    const { after } = playedAttack(
      session,
      spellAct({ session, spellId: name }).subject,
      (hole) => {
        if (hole.kind !== "targetChoice") return strikeAnswer({})(hole);
        const fill = targetFill(hole, oozeId);
        return {
          ...fill,
          spatialFacts: (fill.spatialFacts ?? []).map((fact) =>
            fact.kind === "spellTarget"
              ? {
                  ...fact,
                  distanceFeet: movementFeet(10),
                  attackerCover: "none" as const,
                }
              : fact,
          ),
        };
      },
    );
    expect(acidSubject(after) !== undefined).toBe(dealt);
    expect(casterPenalty(after)).toBe(0);
  });
});

test("a Reaction to the damage leaves one hit's penalty and one roll of Acid", () => {
  const unit = cuttingWordsDamageOnlyUnit();
  const session = startBattleSessionRight({
    battleId: battleId("battle:pudding-and-bard"),
    combatants: [
      characterSeed({ initiative: 20, attack: weapon("mace") }),
      ooze("black_pudding"),
      characterSeed({
        combatantId: wizardId,
        initiative: 5,
        classLevels: [{ className: "bard", level: 3 }],
        attack: null,
        resources: [cuttingWordsResource({ unit })],
        characterUnitRefs: [
          { unit, supportProfiles: ["reactionRollOrDamageReduction"] },
        ],
      }),
    ],
  });
  // 1 on the die plus 3, less what the Bard rolls.
  for (const [reduction, penalty] of [
    [3, 1],
    [4, 0],
  ] as const) {
    const { session: hit, after } = playedAttack(
      session,
      mainAttack(session.state),
      strikeAnswer({}),
      (hole, choice) => {
        if (choice.kind !== "reactionModifier")
          throw new Error("Expected Cutting Words.");
        return interruptDecisionFill(hole, {
          kind: "resolve",
          responderId: wizardId,
          choice: {
            kind: "reactionRollOrDamageReduction",
            procedureRef: choice.modifier.procedureRef,
            modifierKind: "damageRollReduction",
            fills: [
              {
                kind: "rolledDice",
                holeId: choice.initialHoles[0]!.holeId,
                value: [rolledDiceGroup([reduction])],
              },
            ],
          },
        });
      },
    );
    expect(penaltyOf(after)).toBe(penalty);
    expect(acidSubject(burned(hit).after)).toBeUndefined();
  }
});

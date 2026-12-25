// Battles in which a creature attacks a door, and what the table knows of it.
import { combatantId } from "@dnd/battle-runtime";
import { setCharacterSheetEquipmentLoadout } from "@dnd/character-sheet-runtime";
import { statBlockId, unitId } from "@dnd/shared/game-facts";
import { PositiveInteger } from "@dnd/shared/types";
import { Result, Schema } from "effect";
import { barbarianLevelPathScenario } from "../../character-creation-runtime/src/barbarian-level-path-scenario.test-support.ts";
import { createClassLevelPathBuild } from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { equipmentItemIdForTest } from "../../character-creation-runtime/src/magic-item.test-support.ts";
import { monkLevelPathScenario } from "../../character-creation-runtime/src/monk-level-path-scenario.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { rogueLevelPathScenario } from "../../character-creation-runtime/src/rogue-level-path-scenario.test-support.ts";
import {
  characterSheet,
  levelFiveWizardBuild,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { failsSave } from "./damage-reaction-answers.test-support.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  type Battle,
  OGRE,
  type Table,
  objectDamagesOf,
} from "./damage-reaction-table.test-support.ts";
import { castsSpell, WIZARD } from "./impossible-spell-battle.test-support.ts";

const levelTen = {
  barbarian: () =>
    createClassLevelPathBuild(barbarianLevelPathScenario, unitLibrary, 10),
  monk: () => createClassLevelPathBuild(monkLevelPathScenario, unitLibrary, 10),
  /** With a Shortsword and a Dagger in hand, both Light. */
  rogue: () => {
    const build = createClassLevelPathBuild(
      rogueLevelPathScenario,
      unitLibrary,
      10,
    );
    const weapon = equipmentItemIdForTest("main", "weapon_shortsword");
    const offHandWeapon = equipmentItemIdForTest("off", "weapon_dagger");
    const equipment = {
      ...build.equipment,
      owned: [weapon, offHandWeapon].map((itemId) => ({
        kind: "catalogItem" as const,
        itemId,
        quantity: PositiveInteger(1),
      })),
    };
    const loadout = Result.getOrThrow(
      setCharacterSheetEquipmentLoadout({
        build: { ...build, equipment },
        patch: {
          weapon: { itemId: weapon, grip: "one_handed" },
          offHandWeapon: { itemId: offHandWeapon },
        },
        unitLibrary,
      }),
    );
    return { ...build, equipment: { ...equipment, loadout } };
  },
};
export type DoorBreaker = keyof typeof levelTen;

/**
 * The character's turn, with an Ogre in the battle or with nobody else; or the
 * turn of a Wizard that knows Ray of Enfeeblement, before the character's.
 */
export function doorBattle(
  breaker: DoorBreaker,
  others: "ogre" | "wizard" | "nobody" = "ogre",
): Battle {
  const character = characterSheet({
    characterIdText: `character:${breaker}`,
    combatantId: combatantId(breaker),
    build: levelTen[breaker](),
    initiative: 20,
    unitLibrary,
  });
  const wizard = characterSheet({
    characterIdText: `character:${WIZARD}`,
    combatantId: combatantId(WIZARD),
    build: levelFiveWizardBuild({
      preparedSpells: [unitId("ray_of_enfeeblement")],
    }),
    initiative: 25,
    unitLibrary,
  });
  const characters = others === "wizard" ? [wizard, character] : [character];
  return battleOf({
    // The Ogre's attack that walksAwayFrom names is of the battle of this id.
    battleIdText: "battle:retaliation",
    characters,
    monsters:
      others !== "ogre"
        ? []
        : [
            monsterBattleInput(
              combatantId(OGRE),
              10,
              srdStatBlock(statBlockId("stat_block_ogre")),
            ),
          ],
  });
}

const TargetListHoleSchema = Schema.Struct({
  spellTargetSpatialFactRequest: Schema.Struct({
    casterId: Schema.String,
    sourceProcedureRef: Schema.String,
  }),
});

const isAimedAt =
  (targetId: string): Answer =>
  (hole) => {
    if (hole.kind !== "spellTargetList") return undefined;
    const { casterId, sourceProcedureRef } =
      Schema.decodeUnknownSync(TargetListHoleSchema)(
        hole,
      ).spellTargetSpatialFactRequest;
    return {
      value: { targetIds: [targetId] },
      spatialFacts: [
        { kind: "spellTarget", casterId, targetId, sourceProcedureRef },
      ],
    };
  };

/** The Wizard's Ray of Enfeeblement takes the Barbarian, whose turn is next. */
export async function isEnfeebled(table: Table): Promise<void> {
  await table.act(castsSpell("Ray of Enfeeblement"), [
    isAimedAt("barbarian"),
    failsSave("barbarian"),
  ]);
  await table.endTurn();
}

/** Rolls what Ray of Enfeeblement takes off a damage roll. */
export const rollsPenalty =
  (result: number): Answer =>
  (hole) =>
    hole.sourceDamageRollPenalty === undefined
      ? undefined
      : { value: [{ results: [result] }] };

/** Saves against the ray at the end of the turn. */
export const recovers: Answer = (hole) =>
  hole.kind === "savingThrowOutcome"
    ? {
        value: {
          outcomes: [
            {
              targetId: "barbarian",
              succeeded: true,
              d20TestRoll: { tag: "single", naturalD20: 18 },
            },
          ],
        },
      }
    : undefined;

const ObjectAttackHoleSchema = Schema.Struct({
  attack: Schema.Struct({
    actorId: Schema.String,
    selection: JsonSchema,
    targetConstraint: Schema.Struct({ kind: Schema.String }),
    acceptsObjectTarget: Schema.Literal(true),
    requiresThrownWeaponLanding: Schema.optionalKey(Schema.Literal(true)),
  }),
});

/** A wooden door (SRD 5.2.1 "Breaking Objects"), whose Hit Points the table keeps. */
export class Door {
  hitPoints = 60;

  /** Attacks the door, if the attack's question says that it can. */
  readonly isAttacked: Answer = (hole) => {
    if (hole.kind !== "targetChoice") return undefined;
    const { attack } = Schema.decodeUnknownSync(ObjectAttackHoleSchema)(hole);
    return {
      kind: "objectTargetChoice",
      value: "door",
      spatialFacts: [
        {
          kind: "attackObjectTarget",
          actorId: attack.actorId,
          objectId: "door",
          range:
            attack.targetConstraint.kind === "rangedRange"
              ? {
                  kind: "rangedRange",
                  band: "normal",
                  enemyWithin5FeetCanSeeAttacker: false,
                }
              : { kind: "meleeReach" },
          attackerCanSeeObject: true,
          cover: "none",
          armorClass: 15,
          damageDisposition: { kind: "hitPoints", hitPoints: this.hitPoints },
        },
        ...(attack.requiresThrownWeaponLanding === true
          ? [
              {
                kind: "thrownWeaponLanding",
                attackerId: attack.actorId,
                procedureRef: attack.selection.procedureRef,
                positionId: "under-the-door",
              },
            ]
          : []),
      ],
    };
  };

  /** Keeps what the attack left, and says how much damage it did. */
  takes(played: Parameters<typeof objectDamagesOf>[0]): number {
    const [damage] = Schema.decodeUnknownSync(DoorDamageSchema)(
      objectDamagesOf(played),
    );
    this.hitPoints = damage.nextHitPoints;
    return damage.priorHitPoints - damage.nextHitPoints;
  }
}

const DoorDamageSchema = Schema.Tuple([
  Schema.Struct({
    objectId: Schema.Literal("door"),
    priorHitPoints: Schema.Number,
    nextHitPoints: Schema.Number,
  }),
]);

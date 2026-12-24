// Battles in which a creature attacks a door, and what the table knows of it.
import { combatantId } from "@dnd/battle-runtime";
import { setCharacterSheetEquipmentLoadout } from "@dnd/character-sheet-runtime";
import { statBlockId } from "@dnd/shared/game-facts";
import { PositiveInteger } from "@dnd/shared/types";
import { Result, Schema } from "effect";
import { barbarianLevelPathScenario } from "../../character-creation-runtime/src/barbarian-level-path-scenario.test-support.ts";
import { createClassLevelPathBuild } from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { equipmentItemIdForTest } from "../../character-creation-runtime/src/magic-item.test-support.ts";
import { monkLevelPathScenario } from "../../character-creation-runtime/src/monk-level-path-scenario.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { rogueLevelPathScenario } from "../../character-creation-runtime/src/rogue-level-path-scenario.test-support.ts";
import {
  battleSessionFromSheets,
  characterSheet,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  type Battle,
  OGRE,
  objectDamagesOf,
} from "./damage-reaction-table.test-support.ts";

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

/** The character's turn, with an Ogre in the battle or with nobody else. */
export function doorBattle(
  breaker: DoorBreaker,
  others: "ogre" | "nobody" = "ogre",
): Battle {
  const character = characterSheet({
    characterIdText: `character:${breaker}`,
    combatantId: combatantId(breaker),
    build: levelTen[breaker](),
    initiative: 20,
    unitLibrary,
  });
  return {
    session: battleSessionFromSheets({
      // The Ogre's attack that walksAwayFrom names is of the battle of this id.
      battleIdText: "battle:retaliation",
      characters: [character],
      monsters:
        others === "nobody"
          ? []
          : [
              monsterBattleInput(
                combatantId(OGRE),
                10,
                srdStatBlock(statBlockId("stat_block_ogre")),
              ),
            ],
    }),
    sheets: [character.sheet],
  };
}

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

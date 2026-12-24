// SRD 5.2.1 spells.md, "Find Steed": "You summon an otherworldly being that
// appears as a loyal steed in an unoccupied space of your choice within range.
// [...] If you already have a steed from this spell, the steed is replaced by
// the new one. [...] In combat, it shares your Initiative count [...]. The steed
// disappears if it drops to 0 Hit Points or if you die."
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { SHARED_HOST_TEST_TIMEOUT_MILLISECONDS } from "../../../scripts/shared-host-test-policy.mjs";
import { castsSpell } from "./impossible-spell-battle.test-support.ts";
import { tenFeet } from "./damage-reaction-battle.test-support.ts";
import { createCharacter } from "./created-character.test-support.ts";
import {
  attacksFrom,
  attackSelection,
  castsAt,
  failsSave,
  inTurn,
  misses,
  noting,
  rolls,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import {
  JsonSchema,
  type Played,
} from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  type Json,
  offeredCommands,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";

const PALADIN = "paladin";
const SORCERER = "sorcerer";
const MONSTER = "monster";
const STEED = "steed";
const SECOND_STEED = "second-steed";
const CAST_SHIELD = "castTriggeredReactionSpell";

/**
 * A Paladin 5 and a Sorcerer 5 who knows Shield, created with the tools, and a
 * monster. They act in this order.
 */
async function startBattle(table: Table, statBlockId: string): Promise<void> {
  const created = async (
    combatantId: string,
    className: string,
    initiative: number,
    abilityScores: Json,
  ) => ({
    kind: "characterSession",
    ammunitionStocks: [],
    characterId: await createCharacter(table, {
      draftId: `draft:${combatantId}`,
      classPath: Array<string>(5).fill(className),
      abilityScores,
      takes: ["shield", "ice_knife", "scorching_ray"],
    }),
    combatantId,
    initiative,
  });
  await table.played("start_battle", {
    battleId: "battle:steed",
    initiativeMode: "direct",
    companionAdmissions: [],
    initialCombatants: [
      await created(PALADIN, "class_paladin", 18, {
        str: 15,
        dex: 10,
        con: 13,
        int: 8,
        wis: 12,
        cha: 14,
      }),
      await created(SORCERER, "class_sorcerer", 12, {
        str: 8,
        dex: 14,
        con: 13,
        int: 12,
        wis: 10,
        cha: 15,
      }),
      {
        kind: "statBlock",
        ammunitionStocks: [],
        statBlockId,
        combatantId: MONSTER,
        initiative: 7,
        admissionSource: { kind: "encounterParticipant" },
      },
    ],
  });
}

const FormsSchema = Schema.Struct({
  forms: Schema.Array(
    Schema.Struct({
      formOrdinal: Schema.Number,
      creatureType: Schema.String,
    }),
  ),
});
const FEY = { creatureType: "fey" };
const FIEND = { creatureType: "fiend" };

/** The steed appears beside its caster, unless `value` says otherwise. */
const appears =
  ({ creatureType }: typeof FEY, value: Json = {}): Answer =>
  (hole) =>
    hole.kind === "summonedCreaturePlacement"
      ? {
          value: {
            combatantId: STEED,
            formOrdinal: Schema.decodeUnknownSync(FormsSchema)(hole).forms.find(
              (form) => form.creatureType === creatureType,
            )?.formOrdinal,
            positionId: "beside-the-paladin",
            distanceFeet: 5,
            occupancy: "unoccupied",
            ...value,
          },
        }
      : undefined;

type Act = Parameters<Parameters<Table["act"]>[0]>[0];
/** The casting with a Spell Slot is listed first, before Faithful Steed's. */
function findSteed(casting: "spellSlot" | "faithfulSteed") {
  let earlier = casting === "spellSlot" ? 0 : -1;
  return ({ label }: Act) => label === "Find Steed" && ++earlier === 1;
}

const slams = (table: Table, answers: readonly Answer[]) =>
  table.act(
    ({ summary }) => summary.includes("Slam"),
    [attacksFrom(SORCERER, 5), ...answers],
  );

const DiceSchema = Schema.Struct({
  damageDice: Schema.Struct({
    groups: Schema.Array(
      Schema.Struct({ dice: Schema.Number, dieSize: Schema.Number }),
    ),
  }),
});
const hitsCritically: Answer = ({ kind }) =>
  kind === "attackRoll"
    ? { value: { total: 30, d20TestRoll: { tag: "single", naturalD20: 20 } } }
    : undefined;
/** The monster's Critical Hit, with the highest roll on each of its dice. */
const hitsHardest: readonly Answer[] = [
  hitsCritically,
  (hole) =>
    hole.kind === "rolledDice"
      ? {
          value: Schema.decodeUnknownSync(DiceSchema)(
            hole,
          ).damageDice.groups.map(({ dice, dieSize }) => ({
            results: Array<number>(dice).fill(dieSize),
          })),
        }
      : undefined,
  ({ kind }) =>
    kind === "attackDamageDisposition"
      ? { value: { kind: "ordinaryDamage" } }
      : undefined,
];
const monsterAttacks = (
  table: Table,
  attack: string,
  targetId: string,
  answers: readonly Answer[],
) =>
  table.act(
    ({ summary }) => summary.includes(attack),
    [attacksFrom(targetId, 5), ...answers],
  );

/** From the Paladin's turn to the Sorcerer's, with a steed at 17 Hit Points. */
async function sorcerersTurnWithAWoundedSteed(table: Table): Promise<void> {
  await table.act(findSteed("spellSlot"), [appears(FEY)]);
  await table.endTurn();
  await table.endTurn();
  await table.endTurn();
  const wounded = await monsterAttacks(table, "Greatclub", STEED, [
    rolls(25),
    rollsTwos,
  ]);
  expect(creatureOf(wounded, STEED)?.hp).toBe(17);
  await table.endTurn();
  await table.endTurn();
  await table.endTurn();
}

const checkpointOf = (played: Played) =>
  played.operation.result.envelope.checkpoint;
const creatureOf = (played: Played, id: string) =>
  checkpointOf(played).combatants.find(({ combatantId }) => combatantId === id);

const CancellationSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: Schema.Struct({ arguments: JsonSchema }),
    }),
  }),
});

const CharactersSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({ characters: Schema.Array(JsonSchema) }),
  }),
});
async function paladinsSpellSlots(table: Table): Promise<unknown> {
  const { characters } = Schema.decodeUnknownSync(CharactersSchema)(
    await table.accepted("list_characters", {}),
  ).operation.result;
  return characters[0]?.spellSlots;
}

describe.each(SURFACES)("Find Steed played on the %s surface", (surface) => {
  it(
    "brings a steed that fights, is replaced, drops, and comes back",
    () =>
      Table.open(surface, async (table) => {
        await startBattle(table, "stat_block_ogre");
        const cast = await table.act(findSteed("spellSlot"), [appears(FEY)]);
        expect(creatureOf(cast, STEED)).toMatchObject({
          summonerId: PALADIN,
          hp: 25,
        });

        // Its first Slam hits, until the Sorcerer casts Shield.
        const steedsTurn = await table.endTurn();
        expect(checkpointOf(steedsTurn).currentActorId).toBe(STEED);
        const hit = await slams(table, [rolls(15), rollsTwos]);
        expect(offeredCommands(hit)).toContain(CAST_SHIELD);
        const shielded = await table.react(hit, CAST_SHIELD, [rollsTwos]);
        expect(creatureOf(shielded, SORCERER)?.hp).toBe(
          creatureOf(cast, SORCERER)?.hp,
        );
        await table.endTurn();
        await table.endTurn();
        // 2d8 (2 and 2) plus 4.
        const wounded = await monsterAttacks(table, "Greatclub", STEED, [
          rolls(25),
          rollsTwos,
        ]);
        expect(creatureOf(wounded, STEED)?.hp).toBe(17);
        await table.endTurn();

        const recast = await table.act(findSteed("faithfulSteed"), [
          appears(FIEND, { combatantId: SECOND_STEED }),
        ]);
        expect(creatureOf(recast, STEED)).toBeUndefined();
        expect(creatureOf(recast, SECOND_STEED)?.hp).toBe(25);
        await table.endTurn();
        const second = await slams(table, [rolls(25), rollsTwos]);
        const struck = await table.passes(second, [rollsTwos]);
        // 1d8 (2) plus the level of the spell.
        expect(creatureOf(struck, SORCERER)?.hp).toBe(
          (creatureOf(cast, SORCERER)?.hp ?? 0) - 4,
        );
        await table.endTurn();
        await table.endTurn();
        const dropped = await monsterAttacks(
          table,
          "Greatclub",
          SECOND_STEED,
          hitsHardest,
        );
        expect(creatureOf(dropped, SECOND_STEED)).toBeUndefined();
        const next = await table.endTurn();
        expect(checkpointOf(next).currentActorId).toBe(PALADIN);

        await table.act(findSteed("spellSlot"), [appears(FEY)]);
        await table.goesOn();
        // The free casting of Faithful Steed took no slot.
        expect(await paladinsSpellSlots(table)).toContainEqual({
          spellLevel: 2,
          count: 2,
          expended: 2,
        });
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );

  // ASSUMPTIONS.md A180: later rays aimed at a creature that has disappeared
  // are lost, and Ice Knife still explodes where it was.
  it(
    "is gone for the rest of the spell that drops it",
    () =>
      Table.open(surface, async (table) => {
        await startBattle(table, "stat_block_ogre");
        const ogresHp = 68;
        const atTheSteed = castsAt(STEED, undefined, { distanceFeet: 30 });
        const atTheOgre = castsAt(MONSTER, undefined, { distanceFeet: 30 });

        await sorcerersTurnWithAWoundedSteed(table);
        const rays = await table.act(castsSpell("Scorching Ray"), [
          inTurn(atTheSteed, atTheSteed, atTheOgre),
          hitsCritically,
          rollsSpellDamage(6, 6, 6, 6),
        ]);
        expect(creatureOf(rays, STEED)).toBeUndefined();
        expect(creatureOf(rays, MONSTER)?.hp).toBe(ogresHp - 24);
        await table.endTurn();
        await table.endTurn();

        await sorcerersTurnWithAWoundedSteed(table);
        const burst = await table.act(castsSpell("Ice Knife"), [
          atTheSteed,
          hitsCritically,
          inTurn(rollsSpellDamage(10, 10), rollsSpellDamage(3, 4)),
          failsSave(MONSTER, {
            originAnchorId: STEED,
            affectedTargetIds: [MONSTER],
          }),
        ]);
        expect(creatureOf(burst, STEED)).toBeUndefined();
        expect(creatureOf(burst, MONSTER)?.hp).toBe(ogresHp - 24 - 7);
        await table.goesOn();
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );

  it(
    "is gone, and its turn over, when an Opportunity Attack drops it",
    () =>
      Table.open(surface, async (table) => {
        await startBattle(table, "stat_block_ogre");
        await table.act(findSteed("spellSlot"), [appears(FEY)]);
        await table.endTurn();
        await table.endTurn();
        await table.endTurn();
        const questions: Json[] = [];
        await table.act(
          ({ summary }) => summary.includes("Greatclub"),
          [noting(questions), attacksFrom(SORCERER, 5), misses],
        );
        await table.endTurn();
        await table.endTurn();
        const provoked = await table.act(
          ({ label }) => label === "Move",
          [
            ({ kind }) =>
              kind === "movement"
                ? {
                    value: tenFeet("walk", [
                      {
                        reactorId: MONSTER,
                        distanceFeet: 5,
                        ...attackSelection(questions),
                      },
                    ]),
                  }
                : undefined,
          ],
        );
        const dropped = await table.react(provoked, "opportunityAttack", [
          attacksFrom(STEED, 5),
          ...hitsHardest,
        ]);
        expect(checkpointOf(dropped).currentActorId).toBe(SORCERER);
        expect(creatureOf(dropped, STEED)).toBeUndefined();
        await table.act(({ summary }) => summary === "Use Start Turn.", []);
        await table.goesOn();
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );

  it(
    "takes the steed away when its caster dies, and the battle ends",
    () =>
      Table.open(surface, async (table) => {
        await startBattle(table, "stat_block_fire_giant");
        await table.act(findSteed("spellSlot"), [appears(FEY)]);
        await table.endTurn();
        await table.endTurn();
        await table.endTurn();
        const killed = await monsterAttacks(
          table,
          "Flame Sword",
          PALADIN,
          hitsHardest,
        );
        expect(creatureOf(killed, PALADIN)?.hp).toBe(0);
        expect(creatureOf(killed, STEED)).toBeUndefined();
        await table.goesOn();
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );

  it(
    "refuses each wrong answer, and the battle goes on without the steed",
    () =>
      Table.open(surface, async (table) => {
        await startBattle(table, "stat_block_ogre");
        await expect(
          table.act(findSteed("spellSlot"), [appears(FEY, { formOrdinal: 4 })]),
        ).rejects.toThrow("must be one of the spell's forms");
        // The question stays open for another answer.
        const open = await table.played("read_battle_state", {});
        for (const [value, reason] of [
          [{ distanceFeet: 35 }, "must appear within 30 feet of the caster"],
          [{ combatantId: SORCERER }, "has the summoned creature's id"],
          [{ combatantId: PALADIN }, "has the summoned creature's id"],
          [{ distanceFeet: -5 }, "distanceFeet"],
          [{ occupancy: "occupied" }, "occupancy"],
        ] as const) {
          await expect(
            table.settle(open, [appears(FEY, value)]),
          ).rejects.toThrow(reason);
        }

        await table.accepted(
          "cancel_battle_action",
          Schema.decodeUnknownSync(CancellationSchema)(
            await table.accepted("read_battle_state", {}),
          ).operation.result.actionCancellation.arguments,
        );
        const next = await table.endTurn();
        expect(checkpointOf(next).currentActorId).toBe(SORCERER);
        expect(creatureOf(next, STEED)).toBeUndefined();
        await table.goesOn();
        expect(await paladinsSpellSlots(table)).toContainEqual({
          spellLevel: 2,
          count: 2,
          expended: 0,
        });
      }),
    SHARED_HOST_TEST_TIMEOUT_MILLISECONDS,
  );
});

// SRD 5.2.1 monsters-A-Z.md: the Fire Aura of the Azer Sentinel, Balor and
// Salamander, the Remorhaz's Heat Aura, the Barbed Devil's Barbed Hide, and the
// vampires' Running Water and Sunlight, as a table plays them.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  knocksNobodyOut,
  noting,
  reportsAsAsked,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { berserkerAnd } from "./damage-reaction-battle.test-support.ts";
import type { Played } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  BARBARIAN,
  hitPointsOf,
  type Json,
  offeredCommands,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";
import type { Monster } from "./stat-block-battle.test-support.ts";

const MONSTER = "monster";
const TARGET = "target";
/** A Hill Giant, which no damage here takes to 0 Hit Points. */
const GIANT: Monster = {
  combatantId: TARGET,
  statBlockId: "stat_block_hill_giant",
};

const FactsHoleSchema = Schema.Struct({
  traitTurnDamageRequest: Schema.Struct({ kind: Schema.String }),
});
const factsAsked = (hole: Json): Json | undefined =>
  Schema.is(FactsHoleSchema)(hole) ? hole.traitTurnDamageRequest : undefined;

const reactionFacts = (hole: Json): readonly Json[] =>
  hole.damageTakenReactionRequests === undefined ? [] : reportsAsAsked(hole);

/** Who the table finds in the aura. */
const reaches =
  (...targetIds: readonly string[]): Answer =>
  (hole) => {
    const asked = factsAsked(hole);
    return asked?.kind === "traitEmanationDamageTargets"
      ? { spatialFacts: [{ ...asked, targetIds }, ...reactionFacts(hole)] }
      : undefined;
  };

/** Which harmful places the table finds the creature in. */
const standsIn =
  (...places: readonly string[]): Answer =>
  (hole) => {
    const asked = factsAsked(hole);
    return asked?.kind === "creatureInHarmfulPlace"
      ? {
          spatialFacts: [
            { ...asked, inPlace: places.includes(String(asked.place)) },
          ],
        }
      : undefined;
  };

/** Barbed Hide asks only who can react to it. */
const pricksAsAsked: Answer = (hole) =>
  factsAsked(hole)?.kind === "grappleDamageTargets"
    ? { spatialFacts: reactionFacts(hole) }
    : undefined;

const grapplesFrom =
  (grapplerId: string, targetId: string): Answer =>
  (hole) =>
    hole.kind === "targetChoice"
      ? {
          value: targetId,
          spatialFacts: [
            { kind: "grappleTargetWithinReach", grapplerId, targetId },
          ],
        }
      : undefined;

/** The grapple's target forgoes the save. */
const isGrappled: Answer = (hole) =>
  hole.kind === "grappleOutcome"
    ? { value: { succeeded: false, withoutRoll: true } }
    : undefined;

const TraitDamageHoleSchema = Schema.Struct({
  traitTurnDamage: Schema.Struct({
    damage: Schema.Struct({
      expr: Schema.Struct({ dice: Schema.Number }),
    }),
  }),
});
/** Every die of a trait's damage shows 2. */
const rollsTraitDamage: Answer = (hole) =>
  Schema.is(TraitDamageHoleSchema)(hole)
    ? {
        value: [
          {
            results: Array<number>(hole.traitTurnDamage.damage.expr.dice).fill(
              2,
            ),
          },
        ],
      }
    : undefined;

const dealsDamage = (table: Table, ...answers: readonly Answer[]) =>
  table.act(({ label }) => label.includes("damage a trait deals"), answers);

const currentActor = (played: Played) =>
  played.operation.result.envelope.checkpoint.currentActorId;

/** Checks that a Berserker strikes back at the trait's creature. */
const retaliates = async (table: Table, offered: Played) => {
  expect(offeredCommands(offered)).toContain("retaliationAttack");
  const struck = await table.react(offered, "retaliationAttack", [
    attacksFrom(MONSTER, 5),
    hits,
    rollsTwos,
    declines,
  ]);
  expect(Number(hitPointsOf(struck, MONSTER))).toBeLessThan(
    Number(hitPointsOf(offered, MONSTER)),
  );
};

describe.each(SURFACES)("Trait damage on the %s surface", (surface) => {
  it.each([
    { monster: "azer_sentinel", damage: 2 },
    { monster: "balor", damage: 2 * 3 },
    { monster: "salamander", damage: 2 * 2 },
    { monster: "remorhaz", damage: 2 * 3 },
  ])(
    "$monster burns who the table finds near as its turn ends",
    async ({ monster, damage }) => {
      await Table.start(
        surface,
        [{ combatantId: MONSTER, statBlockId: `stat_block_${monster}` }, GIANT],
        async (table) => {
          const ending = await table.endTurn();
          expect(currentActor(ending)).toBe(MONSTER);

          const burned = await dealsDamage(
            table,
            reaches(TARGET),
            rollsTraitDamage,
          );

          expect(hitPointsOf(burned, TARGET)).toBe(
            Number(hitPointsOf(ending, TARGET)) - damage,
          );
          expect(currentActor(await table.endTurn())).toBe(TARGET);
          await table.goesOn();
        },
      );
    },
  );

  it("an aura that reaches nobody rolls no damage", async () => {
    await Table.start(
      surface,
      [{ combatantId: MONSTER, statBlockId: "stat_block_balor" }, GIANT],
      async (table) => {
        const ending = await table.endTurn();
        const burned = await dealsDamage(table, reaches());
        expect(hitPointsOf(burned, TARGET)).toBe(hitPointsOf(ending, TARGET));
        await table.goesOn();
      },
    );
  });

  it("a Berserker the Salamander burns is offered Retaliation", async () => {
    await Table.play(
      surface,
      berserkerAnd("salamander", MONSTER),
      async (table) => {
        await table.endTurn();
        await retaliates(
          table,
          await dealsDamage(table, reaches(BARBARIAN), rollsTraitDamage),
        );
        await table.goesOn();
      },
    );
  });

  it("a Berserker that grapples the Barbed Devil is pricked as its turn starts, and offered Retaliation", async () => {
    await Table.play(
      surface,
      berserkerAnd("barbed_devil", MONSTER),
      async (table) => {
        await table.endTurn();
        const held = await table.act(
          ({ label, summary }) => `${label} ${summary}`.includes("Grapple"),
          [grapplesFrom(BARBARIAN, MONSTER), isGrappled],
        );
        await table.endTurn();

        const pricked = await dealsDamage(
          table,
          pricksAsAsked,
          rollsTraitDamage,
        );

        expect(hitPointsOf(pricked, BARBARIAN)).toBe(
          Number(hitPointsOf(held, BARBARIAN)) - 2,
        );
        await retaliates(table, pricked);
        await table.goesOn();
      },
    );
  });

  const vampires = (monster: string): readonly Monster[] => [
    {
      combatantId: MONSTER,
      statBlockId: `stat_block_${monster}`,
      size: "medium",
      ...(monster === "vampire" ? { inLair: false } : {}),
    },
    GIANT,
  ];

  describe.each([
    { monster: "vampire", attack: "Grave Strike" },
    { monster: "vampire_spawn", attack: "Claw" },
  ])("$monster", ({ monster, attack }) => {
    it("takes 20 damage as its turn starts in sunlight, and attacks with Disadvantage there", async () => {
      await Table.start(surface, vampires(monster), async (table) => {
        const started = await table.played("discover_battle_acts", {});

        const burned = await dealsDamage(table, standsIn("sunlight"));

        expect(hitPointsOf(burned, MONSTER)).toBe(
          Number(hitPointsOf(started, MONSTER)) - 20,
        );

        const questions: Json[] = [];
        await table.act(
          ({ summary }) => summary.includes(attack),
          [
            noting(questions),
            attacksFrom(TARGET, 5),
            hits,
            rollsTwos,
            knocksNobodyOut,
          ],
        );
        expect(
          questions.find(({ kind }) => kind === "attackRoll"),
        ).toMatchObject({ rollMode: "disadvantage" });
        // The turn's end asks about running water.
        await table.endTurn();
        await dealsDamage(table, standsIn());
        await table.goesOn();
      });
    });

    it("takes 20 damage as its turn ends in running water", async () => {
      await Table.start(surface, vampires(monster), async (table) => {
        await dealsDamage(table, standsIn());
        const ending = await table.endTurn();
        expect(currentActor(ending)).toBe(MONSTER);

        const burned = await dealsDamage(table, standsIn("runningWater"));

        expect(hitPointsOf(burned, MONSTER)).toBe(
          Number(hitPointsOf(ending, MONSTER)) - 20,
        );
        await table.goesOn();
      });
    });
  });
});

// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-accompanied-teleportation
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  noting,
  reportsAsAsked,
  rollsSpellDamage,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { berserkerAndTeleporter } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  BARBARIAN,
  CASTER,
  type Json,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
  offeredCommands,
  reactionIsAvailable,
} from "./damage-reaction-table.test-support.ts";

const TeleportationHoleSchema = Schema.Struct({
  actorId: Schema.String,
  sourceProcedureRef: Schema.String,
  companion: Schema.Struct({ choices: Schema.Array(Schema.String) }),
});

/**
 * Teleports the caster 60 feet away, with the companion if there is one, or as
 * `changes` says instead.
 */
const teleportsAway =
  (
    companionId: string | null,
    arrival: "clear" | "blocked",
    reports: (hole: Json) => readonly Json[] = () => [],
    changes: { readonly caster?: Json; readonly companion?: Json } = {},
  ): Answer =>
  (hole) => {
    if (hole.kind !== "accompaniedTeleportation") return undefined;
    const { actorId, sourceProcedureRef, companion } = Schema.decodeUnknownSync(
      TeleportationHoleSchema,
    )(hole);
    if (companionId !== null && !companion.choices.includes(companionId))
      throw new Error(`${companionId} can't be brought along.`);
    return {
      value: {
        actorId,
        sourceProcedureRef,
        destinationId: "far-side",
        distanceFeet: 60,
        companion:
          companionId === null
            ? null
            : {
                combatantId: companionId,
                disposition: "willing",
                distanceFromCasterFeet: 5,
                destinationId: "beside-far-side",
                distanceFromDestinationFeet: 5,
                magicSuppressionTransit: [],
                ...changes.companion,
              },
        arrival,
        magicSuppressionTransit: [],
        ...changes.caster,
      },
      spatialFacts: reports(hole),
    };
  };

const castsDimensionDoor = casts("Dimension Door");

/** 4d6 that all come up 2. */
const rollsBlockedArrival = rollsSpellDamage(2, 2, 2, 2);
const BLOCKED_ARRIVAL_DAMAGE = 8;
/** One die of the Berserker's weapon that comes up 2, and Strength 18. */
const RETALIATION_DAMAGE = 6;

const wrongTeleport = (
  changes: NonNullable<Parameters<typeof teleportsAway>[3]>,
) => teleportsAway(BARBARIAN, "clear", () => [], changes);

/** What the table can get wrong about the teleport, and what it is told. */
const WRONG_TELEPORTS = [
  [
    wrongTeleport({ caster: { actorId: BARBARIAN } }),
    "The teleport must be the caster's own",
  ],
  [wrongTeleport({ caster: { distanceFeet: 505 } }), "within 500 feet"],
  [
    wrongTeleport({ companion: { combatantId: CASTER } }),
    "must be one of the hole's choices",
  ],
  [
    wrongTeleport({ companion: { distanceFromCasterFeet: 10 } }),
    "must be within 5 feet of the caster",
  ],
  [
    wrongTeleport({ companion: { distanceFromDestinationFeet: 10 } }),
    "must arrive within 5 feet of the caster's destination",
  ],
  [
    wrongTeleport({ companion: { destinationId: "far-side" } }),
    "Two travellers can't both arrive in one space",
  ],
  [
    wrongTeleport({
      caster: {
        magicSuppressionTransit: [
          {
            kind: "magicSuppressionTransit",
            areaId: "no-such-field",
            sourceCombatantId: BARBARIAN,
            originInsideAura: false,
            destinationInsideAura: false,
          },
        ],
      },
    }),
    "must reference one active aura",
  ],
] as const;

/** Too few dice, too many, and a die that has no such face. */
const WRONG_ROLLS = [
  [2, 2, 2],
  [2, 2, 2, 2, 2],
  [2, 2, 2, 7],
].map((results) => rollsSpellDamage(...results));

/** Cancels the first act that was chosen in the battle. */
const cancelsTheCast = (table: Table) =>
  table.call("cancel_battle_action", {
    expectedSelectionId: "battle-action-selection:1",
  });

// .references/srd-5.2.1/spells.md (Dimension Door): "You can also teleport one
// willing creature. ... If you, the other creature, or both would arrive in a
// space occupied by a creature or completely filled by one or more objects, you
// and any creature traveling with you each take 4d6 Force damage, and the
// teleportation fails."
describe.each(SURFACES)("Dimension Door on the %s surface", (surface) => {
  it.each([
    ["brings a willing creature", BARBARIAN],
    ["takes the caster alone", null],
  ])("%s to a clear space and hurts nobody", async (_name, companionId) => {
    await Table.play(surface, berserkerAndTeleporter(), async (table) => {
      const before = await table.played("read_battle_state", {});
      const questions: Json[] = [];
      const arrived = await table.act(castsDimensionDoor, [
        noting(questions),
        teleportsAway(companionId, "clear"),
      ]);
      expect(questions.map(({ kind }) => kind)).toEqual([
        "accompaniedTeleportation",
      ]);
      expect(arrived.operation.result.result?.tag).toBe("resolved");
      for (const id of [CASTER, BARBARIAN]) {
        expect(hitPointsOf(arrived, id)).toBe(hitPointsOf(before, id));
      }
      expect((await table.acts()).some(castsDimensionDoor)).toBe(false);
      await table.goesOn();
    });
  });

  it("damages both travellers with one roll when a space is blocked", async () => {
    await Table.play(surface, berserkerAndTeleporter(), async (table) => {
      const before = await table.played("read_battle_state", {});
      const questions: Json[] = [];
      const failed = await table.act(castsDimensionDoor, [
        noting(questions),
        teleportsAway(BARBARIAN, "blocked"),
        rollsBlockedArrival,
      ]);
      expect(questions.map(({ kind }) => kind)).toEqual([
        "accompaniedTeleportation",
        "rolledDice",
      ]);
      expect(failed.operation.result.result?.tag).toBe("resolved");
      for (const id of [CASTER, BARBARIAN]) {
        expect(hitPointsOf(failed, id)).toBe(
          (hitPointsOf(before, id) ?? 0) - BLOCKED_ARRIVAL_DAMAGE,
        );
      }
      await table.goesOn();
    });
  });

  it("asks what the companion needs to retaliate, which a blocked arrival lets it do", async () => {
    await Table.play(surface, berserkerAndTeleporter(), async (table) => {
      const offered = await table.act(castsDimensionDoor, [
        teleportsAway(BARBARIAN, "blocked", reportsAsAsked),
        rollsBlockedArrival,
      ]);
      expect(offeredCommands(offered)).toContain("retaliationAttack");
      const struck = await table.react(offered, "retaliationAttack", [
        attacksFrom(CASTER, 5),
        hits,
        rollsTwos,
        declines,
      ]);
      expect(reactionIsAvailable(struck, BARBARIAN)).toBe(false);
      expect(hitPointsOf(struck, CASTER)).toBe(
        (hitPointsOf(offered, CASTER) ?? 0) - RETALIATION_DAMAGE,
      );
      await table.goesOn();
    });
  });

  it("refuses each wrong teleport once, can be cancelled, and is still there to cast", async () => {
    await Table.play(surface, berserkerAndTeleporter(), async (table) => {
      const before = await table.played("read_battle_state", {});
      await expect(
        table.act(castsDimensionDoor, [
          wrongTeleport({ caster: { distanceFeet: 0 } }),
        ]),
      ).rejects.toThrow("within 500 feet");
      const asked = await table.played("read_battle_state", {});
      for (const [wrong, refusal] of WRONG_TELEPORTS) {
        await expect(table.settle(asked, [wrong])).rejects.toThrow(refusal);
      }
      const { refused, text } = await cancelsTheCast(table);
      expect(refused).toBe(false);
      expect(text).toContain("battleActionCancelled");

      const arrived = await table.act(castsDimensionDoor, [
        teleportsAway(BARBARIAN, "clear"),
      ]);
      for (const id of [CASTER, BARBARIAN]) {
        expect(hitPointsOf(arrived, id)).toBe(hitPointsOf(before, id));
      }
      await table.goesOn();
    });
  });

  it("refuses each wrong roll once, and a blocked arrival can't be cancelled", async () => {
    await Table.play(surface, berserkerAndTeleporter(), async (table) => {
      const before = await table.played("read_battle_state", {});
      await expect(
        table.act(castsDimensionDoor, [teleportsAway(BARBARIAN, "blocked")]),
      ).rejects.toThrow("Nobody answers");
      const asked = await table.played("read_battle_state", {});
      for (const wrong of WRONG_ROLLS) {
        await expect(table.settle(asked, [wrong])).rejects.toThrow(
          /filled (dice|die)/u,
        );
      }
      const { refused, text } = await cancelsTheCast(table);
      expect(refused).toBe(true);
      expect(text).toContain("acceptedOutcome");
      const failed = await table.settle(asked, [rollsBlockedArrival]);
      expect(hitPointsOf(failed, CASTER)).toBe(
        (hitPointsOf(before, CASTER) ?? 0) - BLOCKED_ARRIVAL_DAMAGE,
      );
      await table.goesOn();
    });
  });
});

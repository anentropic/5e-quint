import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  hits,
  misses,
  rolls,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  CASTER,
  casts,
  FIGHTER,
  hitPointsOf,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";
import {
  attacksFighter,
  attacksThroughShield,
  attacksWith,
  monsterAgainstFighter,
  monsterAgainstWizard,
  offered,
} from "./monster-attack-play.test-support.ts";

const ATTACKS = ["Claw", "Snake Hair", "Poison Ray"];

/** The attacks of the Multiattack that can still be made. */
const attacksLeft = async (table: Table) => {
  const acts = await offered(table);
  return ATTACKS.filter((name) => acts.has(name));
};

const CancellationSchema = Schema.Struct({
  kind: Schema.Literal("available"),
  arguments: JsonSchema,
});
/** Where each surface says how to cancel the act. */
const CancellableSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: Schema.optionalKey(CancellationSchema),
    }),
  }),
  chatGptBattleOperations: Schema.optionalKey(
    Schema.Struct({ cancellation: Schema.optionalKey(CancellationSchema) }),
  ),
});

/** Cancels the act whose question is open. */
async function cancels(table: Table) {
  const { json } = await table.call("read_battle_state", {});
  const { operation, chatGptBattleOperations } =
    Schema.decodeUnknownSync(CancellableSchema)(json);
  const cancellation =
    operation.result.actionCancellation ??
    chatGptBattleOperations?.cancellation;
  const { text } = await table.call("cancel_battle_action", {
    ...cancellation?.arguments,
  });
  expect(text).toContain("battleActionCancelled");
}

// monsters-A-Z.md, "Medusa," Multiattack: "The medusa makes two Claw attacks
// and one Snake Hair attack, or it makes three Poison Ray attacks."
describe.each(SURFACES)("a Medusa's battle on the %s surface", (surface) => {
  it("makes the attacks of one option, in any order", async () => {
    await Table.play(
      surface,
      monsterAgainstFighter("medusa"),
      async (table) => {
        await table.act(casts("Multiattack"), []);
        expect(await attacksLeft(table)).toEqual(ATTACKS);
        await attacksFighter(table, "Claw");
        expect(await attacksLeft(table)).toEqual(["Claw", "Snake Hair"]);
        await attacksFighter(table, "Snake Hair");
        expect(await attacksLeft(table)).toEqual(["Claw"]);
        const clawed = await attacksFighter(table, "Claw");
        // 2d6 + 3 twice, and 1d4 + 3 and 4d6, all twos.
        expect(hitPointsOf(clawed, FIGHTER)).toBe(44 - 7 - 13 - 7);
        expect(await attacksLeft(table)).toEqual([]);
        await table.goesOn();
      },
    );
  });

  it("gives up the first option with a Poison Ray that misses", async () => {
    await Table.play(
      surface,
      monsterAgainstFighter("medusa"),
      async (table) => {
        await table.act(casts("Multiattack"), []);
        await attacksFighter(table, "Poison Ray", misses);
        expect(await attacksLeft(table)).toEqual(["Poison Ray"]);
        await attacksFighter(table, "Poison Ray");
        expect(await attacksLeft(table)).toEqual(["Poison Ray"]);
        const poisoned = await attacksFighter(table, "Poison Ray");
        // 2d8 + 2 twice, all twos.
        expect(hitPointsOf(poisoned, FIGHTER)).toBe(44 - 6 - 6);
        expect(await attacksLeft(table)).toEqual([]);
        await table.goesOn();
      },
    );
  });

  // spells.md, "Shield": "you have a +5 bonus to AC, including against the
  // triggering attack". The Wizard's Armor Class is 11.
  it("keeps its option when Shield stops the first attack of it", async () => {
    await Table.play(surface, monsterAgainstWizard("medusa"), async (table) => {
      const started = await table.act(casts("Multiattack"), []);
      const unhurt = hitPointsOf(started, CASTER) ?? 0;
      const shielded = await attacksThroughShield(table, "Snake Hair", 14);
      expect(hitPointsOf(shielded, CASTER)).toBe(unhurt);
      expect(await attacksLeft(table)).toEqual(["Claw"]);
      await table.act(attacksWith("Claw"), [attacksFrom(CASTER, 5), rolls(14)]);
      const clawed = await table.act(attacksWith("Claw"), [
        attacksFrom(CASTER, 5),
        hits,
        rollsTwos,
      ]);
      expect(hitPointsOf(clawed, CASTER)).toBe(unhurt - 7);
      expect(await attacksLeft(table)).toEqual([]);
      await table.goesOn();
    });
  });

  it("offers both options again when the first attack is cancelled", async () => {
    await Table.play(
      surface,
      monsterAgainstFighter("medusa"),
      async (table) => {
        await table.act(casts("Multiattack"), []);
        await expect(
          table.act(attacksWith("Claw"), [attacksFrom(FIGHTER, 5)]),
        ).rejects.toThrow("Nobody answers");
        await cancels(table);
        expect(await attacksLeft(table)).toEqual(ATTACKS);
        await table.goesOn();
      },
    );
  });
});

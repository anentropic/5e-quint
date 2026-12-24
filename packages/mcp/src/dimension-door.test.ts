// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-accompanied-teleportation
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  noting,
  reportsAsAsked,
  rollsSpellDamage,
  rollsTwos,
  teleportsAway,
} from "./damage-reaction-answers.test-support.ts";
import { berserkerAndTeleporter } from "./damage-reaction-battle.test-support.ts";
import {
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

const castsDimensionDoor = casts("Dimension Door");

/** 4d6 that all come up 2. */
const rollsBlockedArrival = rollsSpellDamage(2, 2, 2, 2);
const BLOCKED_ARRIVAL_DAMAGE = 8;
/** One die of the Berserker's weapon that comes up 2, and Strength 18. */
const RETALIATION_DAMAGE = 6;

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
});

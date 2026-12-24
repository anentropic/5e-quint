import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  hits,
  misses,
} from "./damage-reaction-answers.test-support.ts";
import {
  CASTER,
  FIGHTER,
  hitPointsOf,
  offeredCommands,
  reactionIsAvailable,
  SURFACES,
  Table,
} from "./damage-reaction-table.test-support.ts";
import {
  attacksFighter,
  attacksThroughShield,
  attacksWith,
  fighterAttacks,
  monsterAgainstFighter,
  monsterAgainstWizard,
  offered,
} from "./monster-attack-play.test-support.ts";
import { goes, MONSTER } from "./nowhere-to-go-battle.test-support.ts";

type Played = Awaited<ReturnType<Table["act"]>>;

const speedOf = (played: Played, id = FIGHTER) =>
  played.operation.result.envelope.checkpoint.combatants.find(
    ({ combatantId }) => combatantId === id,
  )?.movement.speedFeet;

const moves = ({ label }: { readonly label: string }) => label === "Move";
const walks = (table: Table, distanceFeet: number) =>
  table.act(moves, [goes(distanceFeet)]);

// monsters-A-Z.md, "Ice Devil," Ice Spear: "Until the end of its next turn, the
// target can't take a Bonus Action or Reaction, its Speed decreases by 10 feet,
// and it can move or take one action on its turn, not both."
describe.each(SURFACES)("an Ice Devil's spear on the %s surface", (surface) => {
  it("leaves its target its move, made in parts, for one turn", async () => {
    await Table.play(
      surface,
      monsterAgainstFighter("ice_devil"),
      async (table) => {
        const hit = await attacksFighter(table, "Ice Spear");
        // 2d8 + 5 and 3d6, all twos.
        expect(hitPointsOf(hit, FIGHTER)).toBe(44 - 15);
        expect(speedOf(hit)).toBe(20);
        await table.endTurn();

        const limited = await offered(table);
        expect(limited).toContain("Move");
        expect(limited).toContain("Longsword");
        expect(limited).not.toContain("Second Wind");
        expect(limited).not.toContain("Adrenaline Rush: Dash");
        await walks(table, 10);
        const halfway = await offered(table);
        expect(halfway).toContain("Move");
        expect(halfway).not.toContain("Longsword");
        expect(halfway).not.toContain("Dodge");
        await walks(table, 10);
        expect(await offered(table)).not.toContain("Move");
        await table.endTurn();

        await table.endTurn();
        const free = await offered(table);
        expect(free).toContain("Second Wind");
        expect(speedOf(await walks(table, 20))).toBe(30);
        expect(await offered(table)).toContain("Longsword");
        await table.goesOn();
      },
    );
  });

  it("leaves its target its action, with every attack of it, or its move", async () => {
    await Table.play(
      surface,
      monsterAgainstFighter("ice_devil"),
      async (table) => {
        await attacksFighter(table, "Ice Spear");
        await table.endTurn();
        const strikes = () =>
          table.act(attacksWith("Longsword"), [
            attacksFrom(MONSTER, 5),
            misses,
          ]);
        await strikes();
        const between = await offered(table);
        expect(between).toContain("Longsword");
        expect(between).not.toContain("Move");
        await strikes();
        const spent = await offered(table);
        expect(spent).not.toContain("Longsword");
        expect(spent).not.toContain("Move");
        await table.goesOn();
      },
    );
  });

  it.each([
    ["takes its target's Opportunity Attack with a hit", hits, false],
    ["leaves its target's Opportunity Attack with a miss", misses, true],
  ] as const)("%s", async (_what, roll, reacts) => {
    await Table.play(
      surface,
      monsterAgainstFighter("ice_devil"),
      async (table) => {
        await attacksFighter(table, "Ice Spear", roll);
        const left = await table.act(moves, [
          goes(10, { provokedOpportunityAttacks: [fighterAttacks()] }),
        ]);
        expect(offeredCommands(left).includes("opportunityAttack")).toBe(
          reacts,
        );
        if (reacts) await table.react(left, "opportunityAttack", [misses]);
        // The limit ends with the target's turn, and then the battle can.
        await table.endTurn();
        await table.goesOn();
      },
    );
  });

  // spells.md, "Shield": "you have a +5 bonus to AC, including against the
  // triggering attack". The Wizard's Armor Class is 11.
  it.each([
    ["does nothing when Shield stops it", 14, false],
    ["limits a target whose Shield doesn't stop it", 25, true],
  ] as const)("%s", async (_what, total, limited) => {
    await Table.play(
      surface,
      monsterAgainstWizard("ice_devil"),
      async (table) => {
        const shielded = await attacksThroughShield(table, "Ice Spear", total);
        expect(reactionIsAvailable(shielded, CASTER)).toBe(false);
        expect(speedOf(shielded, CASTER)).toBe(limited ? 20 : 30);
        await table.endTurn();
        await walks(table, 10);
        expect((await offered(table)).has("Dodge")).toBe(!limited);
        await table.goesOn();
      },
    );
  });
});

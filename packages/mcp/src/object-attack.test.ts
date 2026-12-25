import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  misses,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { walksAwayFrom } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  OGRE,
  SURFACES,
  Table,
  casts,
  hitPointsOf,
  objectDamagesOf,
} from "./damage-reaction-table.test-support.ts";
import {
  Door,
  type DoorBreaker,
  doorBattle,
  isEnfeebled,
  recovers,
  rollsPenalty,
} from "./object-attack-battle.test-support.ts";

/** An act by its summary, and the damage it does to the door. */
type Strike = readonly [summary: string, damage: number];

// Each die shows a 2. A mastery, and Stunning Strike, need a creature.
const TURNS: readonly (readonly [DoorBreaker, readonly Strike[]])[] = [
  [
    "barbarian",
    [
      ["Attack action with Longsword", 6],
      ["Attack action with Unarmed Strike", 5],
    ],
  ],
  [
    "monk",
    [
      ["Attack action by throwing Dagger", 5],
      ["Attack action with Unarmed Strike (force)", 5],
      ["Martial Arts Bonus Unarmed Strike (bludgeoning)", 5],
    ],
  ],
  [
    "rogue",
    [
      ["Attack action with Shortsword", 6],
      ["extra attack with Dagger as part of the Attack action (Nick)", 2],
    ],
  ],
];

const strikes = (door: Door): readonly Answer[] => [
  door.isAttacked,
  hits,
  declines,
  rollsTwos,
];

/** Picking up a weapon takes no Utilize action. */
const needsNoAction: Answer = (hole) =>
  hole.kind === "objectInteractionRuling"
    ? { value: { requiresUtilize: false } }
    : undefined;

/** Makes each attack at the door, which loses what the attack does. */
async function breaks(table: Table, door: Door, turn: readonly Strike[]) {
  for (const [summary, damage] of turn) {
    const played = await table.act(casts(summary), strikes(door));
    expect([summary, door.takes(played)]).toEqual([summary, damage]);
  }
}

// .references/srd-5.2.1/playing-the-game.md "Making an Attack": "Pick a target
// within your attack's range: a creature, an object, or a location."
describe.each(SURFACES)("an attack on a door on the %s surface", (surface) => {
  it.each(TURNS)("the %s breaks it with each attack of a turn", (who, turn) =>
    Table.play(surface, doorBattle(who), async (table) => {
      const door = new Door();
      await breaks(table, door, turn);
      expect(door.hitPoints).toBe(
        60 - turn.reduce((sum, [, damage]) => sum + damage, 0),
      );
      await table.goesOn();
    }),
  );

  it("goes on after the Ogre's Opportunity Attack in the middle of the turn", () =>
    Table.play(surface, doorBattle("barbarian"), async (table) => {
      const door = new Door();
      await breaks(table, door, [["Attack action with Longsword", 6]]);
      const provoked = await table.act(
        ({ label }) => label === "Move",
        [walksAwayFrom(OGRE)],
      );
      const hit = await table.react(provoked, "opportunityAttack", [
        attacksFrom("barbarian", 5),
        hits,
        rollsTwos,
        declines,
      ]);
      expect(hitPointsOf(hit, "barbarian")).toBeLessThan(
        hitPointsOf(provoked, "barbarian") ?? 0,
      );
      await table.passes(hit, []);
      await breaks(table, door, [["Attack action with Unarmed Strike", 5]]);
      expect(door.hitPoints).toBe(49);
      await table.goesOn();
    }));

  // .references/srd-5.2.1/spells.md:4499 (Ray of Enfeeblement): the target
  // "subtracts 1d8 from all its damage rolls". An Unarmed Strike rolls none.
  it("a creature under Ray of Enfeeblement does 1d8 less to it", () =>
    Table.play(surface, doorBattle("barbarian", "wizard"), async (table) => {
      await isEnfeebled(table);
      const door = new Door();
      const played = await table.act(casts("Attack action with Longsword"), [
        rollsPenalty(3),
        ...strikes(door),
      ]);
      expect(door.takes(played)).toBe(3);
      await breaks(table, door, [["Attack action with Unarmed Strike", 5]]);
      await table.goesOn([recovers]);
    }));

  it("each strike of a Flurry of Blows can hit it", () =>
    Table.play(surface, doorBattle("monk"), async (table) => {
      const door = new Door();
      await table.act(casts("Monk's Focus: Flurry of Blows"), []);
      const strike: Strike = [
        "Flurry of Blows Unarmed Strike (bludgeoning)",
        5,
      ];
      await breaks(table, door, [strike, strike, strike]);
      await table.goesOn();
    }));

  it("a thrown weapon that misses it lies under it until it is picked up", () =>
    Table.play(surface, doorBattle("monk"), async (table) => {
      const missed = await table.act(casts("by throwing Dagger"), [
        new Door().isAttacked,
        misses,
      ]);
      expect(objectDamagesOf(missed)).toEqual([]);

      await table.act(casts("Pick Up Weapon to Carry"), [needsNoAction]);
      await table.goesOn();
    }));

  it("a character with nobody else in the battle can attack it", () =>
    Table.play(surface, doorBattle("barbarian", "nobody"), async (table) => {
      await breaks(table, new Door(), [["Attack action with Longsword", 6]]);
      await table.goesOn();
    }));

  it.each<Strike>([
    ["Greatclub", 8],
    ["Javelin as a ranged attack", 8],
  ])("an Ogre can make its attack at it: %s", (weapon, damage) =>
    Table.play(surface, doorBattle("barbarian"), async (table) => {
      await table.endTurn();
      await breaks(table, new Door(), [[weapon, damage]]);
      await table.goesOn();
    }),
  );
});

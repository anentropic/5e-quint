import { srdStatBlockCatalog } from "@dnd/surface/surface/stat-block-catalog";
import type { SpellRecord, StatBlockRecord } from "@dnd/surface/surface/types";
import { Result } from "effect";
import { describe, expect, test } from "vitest";
import { repeatedActTexts } from "./battle-act-distinct-summaries.test-support.ts";
import { battleAmmunitionStock } from "./battle-ammunition.ts";
import {
  battleId,
  characterSeed,
  unitLibrary,
} from "./battle-runtime.test-support.ts";
import {
  combatantId,
  discoverBattleActs,
  initiativeScore,
  startBattle,
  type BattleRuntimeSession,
} from "./index.ts";
import { spellBattle } from "./unit-profile-admission-spell-battle.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";
import { zeroAbilityWeaponAttack } from "./unit-profile-admission-creature-fixture.test-support.ts";

const statBlockNamed = (name: string) => {
  const record = srdStatBlockCatalog
    .listStatBlocks()
    .find((entry) => entry.name === name);
  if (record === undefined) throw new Error(`Expected the SRD ${name}.`);
  return record;
};

const startedBy = (statBlock: StatBlockRecord) =>
  startBattle({
    battleId: battleId("battle-distinct-acts"),
    combatants: [
      {
        combatantId: combatantId("monster"),
        statBlock,
        unitCatalog: unitLibrary,
        ...(typeof statBlock.statBlock.size === "string"
          ? {}
          : { size: "medium" as const }),
        initiative: initiativeScore(20),
        ammunitionStocks: (["arrow", "bolt", "bullet", "needle"] as const).map(
          (kind) => battleAmmunitionStock(kind, 20),
        ),
        conditions: [],
      },
      characterSeed({ initiative: 10 }),
    ],
  });

const summariesOf = (session: BattleRuntimeSession, about: string) =>
  discoverBattleActs(session).flatMap(({ summary }) =>
    summary.includes(about) ? [summary] : [],
  );

const monsterSummaries = (name: string, about: string) =>
  summariesOf(Result.getOrThrow(startedBy(statBlockNamed(name))), about);
/** A caster on its turn with the spell, or these, and a slot of each level. */
const casterWith = (
  spells: readonly SpellRecord[],
  own: Pick<
    Parameters<typeof spellBattle>[0],
    "attack" | "casterClassLevels" | "spellSlots"
  > = {},
) => {
  const isCantrip = ({ mechanics }: SpellRecord) => mechanics.level === 0;
  return spellBattle({
    cantrips: spells.filter(isCantrip),
    preparedSpells: spells.filter((spell) => !isCantrip(spell)),
    casterClassLevels: [{ className: "wizard", level: 9 }],
    spellSlots: ([1, 2, 3, 4, 5] as const).map((spellLevel) => ({
      spellLevel,
      count: 1,
    })),
    ...own,
  });
};

describe("no two acts of a turn read the same", () => {
  test("for any Stat Block that can start a battle", () => {
    const battles = srdStatBlockCatalog.listStatBlocks().flatMap((record) => {
      const started = startedBy(record);
      return Result.isFailure(started)
        ? []
        : [{ name: record.name, session: started.success }];
    });

    expect(battles.length).toBeGreaterThan(250);
    expect(
      battles.flatMap(({ name, session }) =>
        repeatedActTexts(discoverBattleActs(session)).map((text) => [
          name,
          text,
        ]),
      ),
    ).toEqual([]);
  });

  test("for any spell, with a slot of every level that casts it", () => {
    const acts = unitLibrary.listUnits().flatMap((unit) =>
      // The bare record of this spell has a target no profile runs.
      unit.kind === "spell" && unit.id !== "chain_lightning"
        ? [
            {
              name: unit.name,
              offered: discoverBattleActs(casterWith([unit])),
            },
          ]
        : [],
    );
    const cast = acts.filter(({ name, offered }) =>
      offered.some(({ label }) => label === name),
    );

    expect(cast.length).toBeGreaterThan(100);
    expect(acts.flatMap(({ offered }) => repeatedActTexts(offered))).toEqual(
      [],
    );
  });
});

describe("what tells acts apart", () => {
  test("the damage of a Stat Block attack, rolled or as printed", () => {
    expect(monsterSummaries("Ogre", "Greatclub")).toEqual([
      "Take the Attack action with Greatclub. Damage: 2d8+4 bludgeoning.",
      "Take the Attack action with Greatclub. Damage: 13 bludgeoning.",
    ]);
    expect(monsterSummaries("Goblin Warrior", "Scimitar")).toEqual([
      "Take the Attack action with Scimitar. Damage: 1d6+2 slashing, 1d4 slashing more with Advantage.",
      "Take the Attack action with Scimitar. Damage: 1d6+2 slashing, 2 slashing more with Advantage.",
      "Take the Attack action with Scimitar. Damage: 5 slashing, 1d4 slashing more with Advantage.",
      "Take the Attack action with Scimitar. Damage: 5 slashing, 2 slashing more with Advantage.",
    ]);
  });

  test("the Speed a Dash uses", () => {
    expect(monsterSummaries("Phase Spider", "Dash")).toEqual([
      "Use Dash. Uses its Speed.",
      "Use Dash. Uses its Climb Speed.",
    ]);
    expect(monsterSummaries("Ogre", "Dash")).toEqual(["Use Dash."]);
  });

  test("what an attacker does with the weapon in hand first", () => {
    const session = casterWith([], {
      attack: zeroAbilityWeaponAttack("weapon_club"),
    });
    expect(summariesOf(session, "Unarmed Strike")).toEqual([
      "Take the Attack action with Unarmed Strike.",
      "Take the Attack action with Unarmed Strike. Stow Club first.",
      "Take the Attack action with Unarmed Strike. Drop Club first.",
      "Use Unarmed Strike (Grapple).",
      "Use Unarmed Strike (Shove).",
      "Use Unarmed Strike (Grapple). Stow Club first.",
      "Use Unarmed Strike (Grapple). Drop Club first.",
      "Use Unarmed Strike (Shove). Stow Club first.",
      "Use Unarmed Strike (Shove). Drop Club first.",
    ]);
  });

  test("the form a spell takes", () => {
    const session = casterWith(
      ["dancing_lights", "enlarge_reduce"].map(spellRecord),
      { spellSlots: [{ spellLevel: 2, count: 1 }] },
    );
    expect(summariesOf(session, "Dancing Lights")).toEqual([
      "Use Dancing Lights. Separate lights.",
      "Use Dancing Lights. One Medium form.",
    ]);
    expect(summariesOf(session, "Enlarge/Reduce")).toEqual([
      "Use Enlarge/Reduce. Enlarge. Level 2 Spell Slot.",
      "Use Enlarge/Reduce. Reduce. Level 2 Spell Slot.",
    ]);
  });
});

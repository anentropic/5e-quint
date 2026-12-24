// KERNEL-COVERAGE: parity-witness BATTLE.ITEM.OWNED_CONSUMABLE_EFFECTS
// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test magic-item.owned-consumable-effects
import { describe, expect, it } from "vitest";
import { potionHolderAndOgre } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  BARBARIAN,
  type Json,
  OGRE,
  SURFACES,
  Table,
  casts,
} from "./damage-reaction-table.test-support.ts";

const POTION = "magic_item_potion_of_gaseous_form";
const END_FORM = "End Misty Form (Bonus Action)";

const givesPotion =
  (recipient: Json): Answer =>
  ({ kind }) =>
    kind === "consumableRecipient"
      ? { value: { recipient, swallowed: true } }
      : undefined;

/** What becomes of the creature as its Fly Speed ends. */
const landsOnEnd =
  (value: Json): Answer =>
  ({ kind }) =>
    kind === "grantedFlightEndDisposition" ? { value } : undefined;

const speedOf = (played: Awaited<ReturnType<Table["act"]>>, id: string) =>
  played.operation.result.envelope.checkpoint.combatants.find(
    ({ combatantId }) => combatantId === id,
  )?.movement.speedFeet;

const offersFormEnd = async (table: Table) =>
  (await table.acts()).some(({ label }) => label === END_FORM);

/** The battle ends, and the holder's sheet no longer has the potion. */
async function endsWithoutThePotion(table: Table) {
  const { refused, text } = await table.call("end_battle", {});
  expect(refused).toBe(false);
  expect(text).toContain('"owned":');
  expect(text).not.toContain(POTION);
}

// .references/srd-5.2.1/magic-items.md, "Potion of Gaseous Form": "you gain the
// effect of the Gaseous Form spell for 1 hour (no Concentration required) or
// until you end the effect as a Bonus Action."
describe.each(SURFACES)(
  "a Potion of Gaseous Form played on the %s surface",
  (surface) => {
    it("turns its drinker to mist until it spends a Bonus Action, and is used up", async () => {
      await Table.play(surface, potionHolderAndOgre(POTION), async (table) => {
        const misty = await table.act(casts("Use Held Potion"), [
          givesPotion({ kind: "drink" }),
        ]);
        expect(speedOf(misty, BARBARIAN)).toBe(10);
        expect(await offersFormEnd(table)).toBe(false);
        const early = await table.call("end_battle", {});
        expect(early.refused).toBe(true);
        expect(early.text).toContain("active battle effects");
        await table.endTurn();
        await table.endTurn();

        const offered = (await table.acts()).map(({ label }) => label);
        expect(offered).toContain(END_FORM);
        expect(offered).not.toContain("Attack");
        const solid = await table.act(casts(END_FORM), []);
        expect(speedOf(solid, BARBARIAN)).toBe(40);
        await table.act(casts("granted Fly Speed"), [
          landsOnEnd({ kind: "notAloft" }),
        ]);
        const labels = (await table.acts()).map(({ label }) => label);
        expect(labels).toContain("Attack");
        // The Bonus Action is spent.
        expect(labels).not.toContain("Rage");
        await table.endTurn();
        await endsWithoutThePotion(table);
      });
    });

    it("administered to another creature, is that creature's to end, also aloft", async () => {
      await Table.play(surface, potionHolderAndOgre(POTION), async (table) => {
        const misty = await table.act(casts("Use Held Potion"), [
          givesPotion({
            kind: "administer",
            targetId: OGRE,
            distanceFeet: 5,
          }),
        ]);
        expect(speedOf(misty, OGRE)).toBe(10);
        expect(speedOf(misty, BARBARIAN)).toBe(40);
        await table.endTurn();
        await table.endTurn();
        // The holder has its Bonus Action again, but the form isn't its own.
        expect((await table.acts()).map(({ label }) => label)).toContain(
          "Rage",
        );
        expect(await offersFormEnd(table)).toBe(false);
        await table.endTurn();
        await table.act(casts(END_FORM), []);
        await table.act(casts("granted Fly Speed"), [
          landsOnEnd({ kind: "cannotStopFall", reactionSpellTargetFacts: [] }),
        ]);
        await table.endTurn();
        await endsWithoutThePotion(table);
      });
    });
  },
);

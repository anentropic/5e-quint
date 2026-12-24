// Battles in which a monster attacks a character first, and what their table does.
import { combatantId } from "@dnd/battle-runtime";
import { statBlockId } from "@dnd/shared/game-facts";
import { attackExecutionSelectionForSubjectForTest } from "../../battle-runtime/src/battle-runtime.test-support.ts";
import {
  attackSubject,
  characterSheet,
  legalFighterBuild,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import { createClassLevelPathBuild } from "../../character-creation-runtime/src/class-level-path-comparison.test-support.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import { wizardLevelPathScenario } from "../../character-creation-runtime/src/wizard-level-path-scenario.test-support.ts";
import {
  attacksFrom,
  hits,
  rolls,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import {
  type Answer,
  type Battle,
  CASTER,
  FIGHTER,
  type Table,
} from "./damage-reaction-table.test-support.ts";
import { MONSTER } from "./nowhere-to-go-battle.test-support.ts";

type Monster = "ice_devil" | "medusa";

const monsterAgainst = (
  name: Monster,
  character: ReturnType<typeof characterSheet>,
): Battle =>
  battleOf({
    battleIdText: "battle:monster-attack",
    characters: [character],
    monsters: [
      monsterBattleInput(
        combatantId(MONSTER),
        20,
        srdStatBlock(statBlockId(`stat_block_${name}`)),
      ),
    ],
  });

/** A created Fighter 5, whose turn comes after the monster's. */
export const monsterAgainstFighter = (
  name: Monster,
  fighterInitiative = 10,
): Battle =>
  monsterAgainst(
    name,
    characterSheet({
      characterIdText: "character:fighter",
      combatantId: combatantId(FIGHTER),
      build: legalFighterBuild(5),
      initiative: fighterInitiative,
    }),
  );

/** A created Wizard 8, who can cast Shield, on its turn after the monster's. */
export const monsterAgainstWizard = (name: Monster): Battle =>
  monsterAgainst(
    name,
    characterSheet({
      characterIdText: "character:wizard",
      combatantId: combatantId(CASTER),
      build: createClassLevelPathBuild(wizardLevelPathScenario, unitLibrary, 8),
      initiative: 10,
      unitLibrary,
    }),
  );

/** How the Fighter attacks a creature that leaves its reach. */
export const fighterAttacks = () => ({
  reactorId: FIGHTER,
  distanceFeet: 5,
  ...attackExecutionSelectionForSubjectForTest(
    attackSubject(
      monsterAgainstFighter("ice_devil", 30).session,
      combatantId(FIGHTER),
      "Longsword",
    ),
  ),
});

/** Whether its attack with this name can be taken, and is no other attack. */
export const attacksWith =
  (name: string) =>
  ({ summary }: { readonly summary: string }): boolean =>
    new RegExp(`with ${name}( as a melee attack)?\\.$`).test(summary);

/** The monster attacks the Fighter beside it, and hits unless `roll` says else. */
export const attacksFighter = (
  table: Table,
  name: string,
  roll: Answer = hits,
) => table.act(attacksWith(name), [attacksFrom(FIGHTER, 5), roll, rollsTwos]);

/**
 * The monster's attack comes to this total against the Wizard beside it, who
 * casts Shield: 5 more Armor Class, against this attack too.
 */
export async function attacksThroughShield(
  table: Table,
  name: string,
  total: number,
): Promise<Awaited<ReturnType<Table["act"]>>> {
  const answers = [attacksFrom(CASTER, 5), rolls(total), rollsTwos];
  const hit = await table.act(attacksWith(name), answers);
  return table.react(hit, "castTriggeredReactionSpell", answers);
}

/** The labels of the acts offered, and the attacks by their names. */
export async function offered(table: Table): Promise<ReadonlySet<string>> {
  return new Set(
    (await table.acts()).map(({ label, summary }) =>
      label === "Attack"
        ? summary.replace(/^Take the Attack action with (.*)\.$/, "$1")
        : label,
    ),
  );
}

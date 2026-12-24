// Battles of casters whose act can turn out to be impossible, and what the
// table answers to their questions.
import { combatantId } from "@dnd/battle-runtime";
import { statBlockId, unitId } from "@dnd/shared/game-facts";
import { Schema } from "effect";
import { expect } from "vitest";
import { spellSlotInvocationRef } from "../../battle-runtime/src/battle-subjects.ts";
import { requireCharacterSpellProcedureRefForTest } from "../../battle-runtime/src/battle-runtime.test-support.ts";
import {
  characterSheet,
  monsterBattleInput,
  srdStatBlock,
} from "../../character-battle-runtime/src/sdk-integration.test-support.ts";
import {
  classUnitId,
  creationChoiceOptionId,
  finalizeCharacterDraft,
} from "../../character-creation-runtime/src/index.ts";
import {
  CLASS_CANTRIP_CHOICE_KEY,
  CLASS_PREPARED_SPELL_CHOICE_KEY,
} from "../../character-creation-runtime/src/phase1-manifest.ts";
import { unitLibrary } from "../../character-creation-runtime/src/repeated-feat-grants.test-support.ts";
import {
  completeSupportedProgressionDraft,
  manifestFixtureOptionIds,
  testProgression,
  testUnitChoiceSourceKey,
} from "../../character-creation-runtime/src/supported-progression-fill.test-support.ts";
import { CANCEL_IMPOSSIBLE_ACTION } from "./battle-action-cancellation-guidance.ts";
import { battleOf } from "./damage-reaction-battle.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Answer,
  type Battle,
  CASTER,
  OGRE,
  SATYR,
  type Table,
} from "./damage-reaction-table.test-support.ts";

export const SECOND_CASTER = "second-caster";
export const BALOR = "balor";

const CASTERS = {
  class_sorcerer: {
    cantrips: [
      "sorcerous_burst",
      "fire_bolt",
      "light",
      "mage_hand",
      "prestidigitation",
    ],
    prepared: [
      "chromatic_orb",
      "scorching_ray",
      "blindness_deafness",
      "levitate",
      "counterspell",
      "magic_missile",
      "shield",
      "fireball",
      "misty_step",
    ],
  },
  class_warlock: {
    cantrips: ["eldritch_blast", "chill_touch", "poison_spray"],
    prepared: [
      "hex",
      "charm_person",
      "hellish_rebuke",
      "misty_step",
      "hold_person",
      "counterspell",
      "fly",
    ],
  },
  class_cleric: {
    cantrips: ["guidance", "sacred_flame", "light", "thaumaturgy"],
    prepared: [
      "spiritual_weapon",
      "bless",
      "command",
      "cure_wounds",
      "guiding_bolt",
      "healing_word",
      "sanctuary",
      "hold_person",
      "revivify",
    ],
  },
} as const;
type CasterClass = keyof typeof CASTERS;

/** A caster of level 5 with these cantrips and prepared spells. */
export function casterSheet(
  className: CasterClass,
  id: typeof CASTER | typeof SECOND_CASTER,
  initiative: number,
) {
  const classId = classUnitId(unitId(className));
  const { cantrips, prepared } = CASTERS[className];
  const finalized = finalizeCharacterDraft({
    draft: completeSupportedProgressionDraft({
      draftId: `draft:${id}`,
      unitLibrary,
      fixtureOptionIds: manifestFixtureOptionIds,
      progression: testProgression(unitLibrary, classId, 5),
      preferredOptionIdsBySource: {
        [testUnitChoiceSourceKey(classId, CLASS_CANTRIP_CHOICE_KEY)]:
          cantrips.map(creationChoiceOptionId),
        [testUnitChoiceSourceKey(classId, CLASS_PREPARED_SPELL_CHOICE_KEY)]:
          prepared.map(creationChoiceOptionId),
      },
    }),
    unitLibrary,
  });
  if (finalized.tag !== "ready") throw new Error("Expected a legal caster.");
  return characterSheet({
    characterIdText: `character:${id}`,
    combatantId: combatantId(id),
    build: finalized.build,
    initiative,
    unitLibrary,
  });
}

const casterAnd = (
  className: CasterClass,
  ...monsterIds: readonly (typeof OGRE | typeof SATYR | typeof BALOR)[]
): Battle =>
  battleOf({
    battleIdText: "battle:cancelled",
    characters: [casterSheet(className, CASTER, 20)],
    monsters: monsterIds.map((monsterId, index) =>
      monsterBattleInput(
        combatantId(monsterId),
        10 - index,
        srdStatBlock(statBlockId(`stat_block_${monsterId}`)),
      ),
    ),
  });

/** A caster of level 5 on its turn, before that of an Ogre. */
export const casterAndOgre = (className: CasterClass) =>
  casterAnd(className, OGRE);

/** A Sorcerer of level 5 on its turn, before that of a Satyr. */
export const sorcererAndSatyr = () => casterAnd("class_sorcerer", SATYR);

/** A Sorcerer of level 5, then an Ogre, and a Balor with Legendary Resistance. */
export const sorcererOgreAndBalor = () =>
  casterAnd("class_sorcerer", OGRE, BALOR);

/** Two Sorcerers of level 5, each with Counterspell. */
export const twoSorcerers = (): Battle =>
  battleOf({
    battleIdText: "battle:cancelled",
    characters: [
      casterSheet("class_sorcerer", CASTER, 20),
      casterSheet("class_sorcerer", SECOND_CASTER, 10),
    ],
    monsters: [],
  });

/** A Cleric of level 5, and then a Sorcerer with Counterspell. */
export const clericAndSorcerer = (): Battle =>
  battleOf({
    battleIdText: "battle:cancelled",
    characters: [
      casterSheet("class_cleric", CASTER, 20),
      casterSheet("class_sorcerer", SECOND_CASTER, 10),
    ],
    monsters: [],
  });

/** The second caster sees the first one cast, near enough for Counterspell. */
export const seesTheCasting =
  ({ session }: Battle): Answer =>
  (hole) =>
    hole.kind === "targetSpatialFacts"
      ? {
          spatialFacts: [
            {
              kind: "spellCasterWithinReactionRange",
              reactorId: SECOND_CASTER,
              casterId: CASTER,
              sourceProcedureRef: requireCharacterSpellProcedureRefForTest(
                session,
                combatantId(SECOND_CASTER),
                spellSlotInvocationRef(
                  "counterspell",
                  3,
                  "spellCastInterruptionReaction",
                ),
              ),
              rangeFeet: 60,
              reactorCanSeeCaster: true,
            },
          ],
        }
      : undefined;

/** Answers a question of this kind with the value and its facts. */
export const says =
  (
    kind: string,
    value: unknown,
    more: Readonly<Record<string, unknown>> = {},
  ): Answer =>
  (hole) =>
    hole.kind === kind ? { value, ...more } : undefined;

export const AvailableSchema = Schema.Struct({
  kind: Schema.Literal("available"),
  tool: Schema.Literal("cancel_battle_action"),
  arguments: JsonSchema,
  instruction: Schema.Literal(CANCEL_IMPOSSIBLE_ACTION),
});
const ReadSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({ actionCancellation: JsonSchema }),
  }),
  chatGptBattleOperations: Schema.optionalKey(
    Schema.Struct({ cancellation: Schema.optionalKey(JsonSchema) }),
  ),
});

/**
 * Everything the host can read about the battle, with what can be done in it.
 * The keys of the acts are new after each selection, against delayed calls.
 */
export async function stateOf(table: Table): Promise<unknown> {
  const { text } = await table.call("read_battle_state", {});
  return JSON.parse(text.replaceAll(/"act:[0-9a-f]{32}"/gu, '"act"'));
}

export const cancellationOf = async (table: Table) => {
  const { operation, chatGptBattleOperations: chatGpt } =
    Schema.decodeUnknownSync(ReadSchema)(await stateOf(table));
  return chatGpt?.cancellation ?? operation.result.actionCancellation;
};

export const offeredCancellation = async (table: Table) =>
  Schema.decodeUnknownSync(AvailableSchema)(await cancellationOf(table));

/** The act is offered to be cancelled, and the battle is as it was before it. */
export async function cancels(table: Table, before: unknown) {
  const { tool, arguments: args } = await offeredCancellation(table);
  const { refused, text } = await table.call(tool, args);
  expect(refused, text).toBe(false);
  expect(await stateOf(table)).toEqual(before);
}

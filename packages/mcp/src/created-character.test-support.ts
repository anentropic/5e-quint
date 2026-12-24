// A character that the host creates with the MCP tools, from the choices they
// offer.
import type { Json, Table } from "./damage-reaction-table.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import { Schema } from "effect";

const OptionsSchema = Schema.Struct({ enum: Schema.Array(Schema.String) });
const ChoiceFieldsSchema = Schema.Struct({
  optionIds: Schema.Struct({
    items: Schema.Union([
      OptionsSchema,
      // One option alone is published as a union of one.
      Schema.Struct({ anyOf: Schema.Tuple([OptionsSchema]) }),
    ]),
    minItems: Schema.Number,
  }),
});
const InputSchema = Schema.Struct({
  holeId: Schema.String,
  fillSchema: Schema.Struct({
    properties: Schema.StructWithRest(
      Schema.Struct({
        kind: Schema.Struct({ enum: Schema.Tuple([Schema.String]) }),
      }),
      [JsonSchema],
    ),
  }),
});
const RevisionSchema = Schema.Struct({ revision: Schema.Number });
const CreationSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      creationInputs: Schema.Array(InputSchema),
      draft: Schema.optionalKey(RevisionSchema),
      storedDraft: Schema.optionalKey(RevisionSchema),
      result: Schema.optionalKey(
        Schema.Struct({
          tag: Schema.String,
          issues: Schema.optionalKey(Schema.Array(JsonSchema)),
        }),
      ),
    }),
  }),
});
const FinalizedSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      finalization: Schema.Struct({ tag: Schema.Literal("ready") }),
      session: Schema.Struct({ characterIds: Schema.Array(Schema.String) }),
    }),
  }),
});

type CreatedCharacter = {
  readonly draftId: string;
  /** The class of each level, in level order. */
  readonly classPath: readonly string[];
  readonly abilityScores: Json;
  /** Options to take wherever they are offered, before the first ones listed. */
  readonly takes: readonly string[];
};

function answerTo(
  { holeId, fillSchema }: typeof InputSchema.Type,
  { classPath, abilityScores, takes }: CreatedCharacter,
): Json {
  const [kind] = fillSchema.properties.kind.enum;
  if (kind === "progression") return { kind, holeId, classPath };
  if (kind === "abilityScores") {
    return { kind, holeId, method: "standardArray", value: abilityScores };
  }
  const { optionIds } = Schema.decodeUnknownSync(ChoiceFieldsSchema)(
    fillSchema.properties,
  );
  const offered =
    "enum" in optionIds.items
      ? optionIds.items.enum
      : optionIds.items.anyOf[0].enum;
  const wanted = takes.filter((option) => offered.includes(option));
  return {
    kind,
    holeId,
    optionIds: [...new Set([...wanted, ...offered])].slice(
      0,
      optionIds.minItems,
    ),
  };
}

/** Creates the character, answering what the tools ask, and gives its id. */
export async function createCharacter(
  table: Table,
  character: CreatedCharacter,
): Promise<string> {
  const { draftId } = character;
  const ask = async (name: string, args: Json) =>
    Schema.decodeUnknownSync(CreationSchema)(await table.accepted(name, args))
      .operation.result;
  let asked = await ask("create_character_draft", { draftId });
  while (asked.creationInputs.length > 0) {
    asked = await ask("apply_character_creation_choices", {
      draftId,
      expectedRevision: (asked.draft ?? asked.storedDraft)?.revision,
      fills: asked.creationInputs.map((input) => answerTo(input, character)),
    });
    if (asked.result?.tag !== "accepted") {
      throw new Error(`Refused choices: ${JSON.stringify(asked.result)}`);
    }
  }
  const { session } = Schema.decodeUnknownSync(FinalizedSchema)(
    await table.accepted("finalize_character", { draftId }),
  ).operation.result;
  const [characterId] = session.characterIds.slice(-1);
  if (characterId === undefined) throw new Error("Nobody was created.");
  return characterId;
}

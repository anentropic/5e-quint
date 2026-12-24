import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Schema } from "effect";
import type { Json, Surface } from "./battle-surface-client.test-support.ts";
import { createMcpApplicationServices } from "./composition-root.ts";
import { PlaySessionIdSchema } from "./play-session.ts";
import { createDndMcpProtocolServer } from "./protocol-server.ts";

/** Preferred option ids, by the end of the id of the choice they answer. */
export type Answers = Readonly<Record<string, readonly string[]>>;

const TextContentSchema = Schema.Struct({
  isError: Schema.optionalKey(Schema.Boolean),
  content: Schema.Tuple([Schema.Struct({ text: Schema.String })]),
});
const OperationSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Record(Schema.String, Schema.Unknown),
  }),
});
const CreationStateSchema = Schema.Struct({
  draft: Schema.Struct({ revision: Schema.Number }),
  holes: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      holeId: Schema.String,
      cardinality: Schema.optionalKey(
        Schema.Struct({
          count: Schema.optionalKey(Schema.Number),
          min: Schema.optionalKey(Schema.Number),
        }),
      ),
      options: Schema.optionalKey(
        Schema.Array(Schema.Struct({ optionId: Schema.String })),
      ),
    }),
  ),
});
const FinalizedSchema = Schema.Struct({
  finalization: Schema.StructWithRest(Schema.Struct({ tag: Schema.String }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
});
const OpenOptionsSchema = Schema.Struct({
  cardinality: Schema.Struct({
    count: Schema.optionalKey(Schema.Number),
    min: Schema.optionalKey(Schema.Number),
  }),
  options: Schema.Array(Schema.String),
});
const RefusedGainSchema = Schema.Struct({
  details: Schema.Struct({
    message: Schema.String,
    openChoices: Schema.optionalKey(
      Schema.Array(
        Schema.Union([
          Schema.Struct({
            gainedChoice: Schema.Struct({
              kind: Schema.Literal("unitChoice"),
              featureUnitId: Schema.String,
              choiceKey: Schema.String,
            }),
            optionIds: OpenOptionsSchema,
          }),
          Schema.Struct({
            gainedChoice: Schema.Struct({
              kind: Schema.Literal("feat"),
              featureUnitId: Schema.String,
              grantLevel: Schema.Number,
            }),
            selectedFeatUnitId: OpenOptionsSchema,
          }),
        ]),
      ),
    ),
  }),
});
type OpenChoice = NonNullable<
  (typeof RefusedGainSchema.Type)["details"]["openChoices"]
>[number];
type CreationHole = (typeof CreationStateSchema.Type)["holes"][number];

export type CharacterPlan = {
  readonly draftId: string;
  readonly classPath: readonly string[];
  readonly abilityScores: Json;
  /** Any choice not named here takes its first options. */
  readonly answers: Answers;
};

const ADVANCE_TOOL = {
  regular: "apply_character_session_operation",
  chatgpt: "advance_class_level",
} as const satisfies Record<Surface, string>;

/** One Play Session of a surface, reached only through its MCP tools. */
export async function connectPlayer(surface: Surface) {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const host = createDndMcpProtocolServer(
    createMcpApplicationServices(),
    undefined,
    { toolSurface: surface, requestIdentity: { tag: "localProcess" } },
  );
  const client = new Client({ name: "character-play", version: "0.1.0" });
  await host.server.connect(serverTransport);
  await client.connect(clientTransport);

  const callRaw = async (name: string, args: Json) => {
    const { content, isError } = Schema.decodeUnknownSync(TextContentSchema)(
      await client.callTool({ name, arguments: args }),
    );
    return { payload: JSON.parse(content[0].text), isError: isError === true };
  };
  const { playSessionId } = Schema.decodeUnknownSync(
    Schema.Struct({ playSessionId: PlaySessionIdSchema }),
  )((await callRaw("create_play_session", {})).payload);

  /** Calls a tool of this Play Session, whether it accepts or refuses. */
  const attempt = async (name: string, args: Json = {}) => {
    const { payload, isError } = await callRaw(name, {
      playSessionId,
      ...args,
    });
    const operation = Schema.decodeUnknownOption(OperationSchema)(payload);
    if (operation._tag === "None") {
      throw new Error(`${name}: ${JSON.stringify(payload)}`);
    }
    return { isError, result: operation.value.operation.result };
  };
  const call = async (name: string, args: Json = {}): Promise<Json> => {
    const { isError, result } = await attempt(name, args);
    if (isError) throw new Error(`${name}: ${JSON.stringify(result)}`);
    return result;
  };

  return {
    attempt,
    call,
    /** Creates a character by answering one offered choice at a time. */
    async create(plan: CharacterPlan): Promise<string> {
      const { draftId } = plan;
      await call("create_character_draft", { draftId });
      for (;;) {
        const { draft, holes } = Schema.decodeUnknownSync(CreationStateSchema)(
          await call("get_character_creation_choices", { draftId }),
        );
        const [hole] = holes;
        if (hole === undefined) break;
        const applied = await call("apply_character_creation_choices", {
          draftId,
          expectedRevision: draft.revision,
          fills: [creationFill(hole, plan)],
        });
        const { result } = Schema.decodeUnknownSync(
          Schema.Struct({ result: Schema.Struct({ tag: Schema.String }) }),
        )(applied);
        if (result.tag !== "accepted") {
          throw new Error(`${hole.holeId}: ${JSON.stringify(applied)}`);
        }
      }
      const finalized = await call("finalize_character", { draftId });
      const { finalization } =
        Schema.decodeUnknownSync(FinalizedSchema)(finalized);
      if (finalization.tag !== "ready") {
        throw new Error(`${draftId}: ${JSON.stringify(finalization)}`);
      }
      const { characters } = Schema.decodeUnknownSync(
        Schema.Struct({
          characters: Schema.Array(
            Schema.Struct({ characterId: Schema.String }),
          ),
        }),
      )(await call("list_characters"));
      const created = characters.at(-1);
      if (created === undefined) throw new Error("No character was created.");
      return created.characterId;
    },
    /**
     * Gains a level by submitting it, and answering the choices that each
     * refusal lists until the level is taken. Gives the choices as they came.
     */
    async gainLevel(input: {
      readonly characterId: string;
      readonly levelGain: Json;
      readonly answers: Answers;
    }): Promise<readonly Json[]> {
      const gainedChoices: Json[] = [];
      for (;;) {
        const { isError, result } = await attempt(ADVANCE_TOOL[surface], {
          characterId: input.characterId,
          operation: {
            kind: "advanceClassLevel",
            levelGain: {
              ...input.levelGain,
              ...(gainedChoices.length === 0 ? {} : { gainedChoices }),
            },
          },
        });
        if (!isError) return gainedChoices;
        const { message, openChoices = [] } =
          Schema.decodeUnknownSync(RefusedGainSchema)(result).details;
        const [open] = openChoices;
        if (open === undefined) throw new Error(message);
        gainedChoices.push(gainedChoice(open, input.answers));
      }
    },
    /** Starts a battle against a Rat, the character first. */
    startBattle: (characterId: string, characterFacts: Json = {}) =>
      attempt("start_battle", {
        battleId: `battle:${characterId}`,
        initiativeMode: "direct",
        companionAdmissions: [],
        initialCombatants: [
          {
            kind: "characterSession",
            ammunitionStocks: [],
            characterId,
            combatantId: "character",
            initiative: 18,
            ...characterFacts,
          },
          {
            kind: "statBlock",
            ammunitionStocks: [],
            statBlockId: "stat_block_rat",
            combatantId: "rat",
            initiative: 7,
            admissionSource: { kind: "encounterParticipant" },
          },
        ],
      }),
    async close() {
      await Promise.allSettled([client.close(), host.server.close()]);
    },
  };
}

const BattleSchema = Schema.Struct({
  envelope: Schema.Struct({
    checkpoint: Schema.Struct({
      combatants: Schema.Array(
        Schema.Struct({
          combatantId: Schema.String,
          armorClass: Schema.Number,
          hp: Schema.Number,
        }),
      ),
    }),
  }),
});

/** A combatant as a battle tool's result shows it. */
export function shownCombatant(result: Json, combatantId: string) {
  const { combatants } =
    Schema.decodeUnknownSync(BattleSchema)(result).envelope.checkpoint;
  const shown = combatants.find(
    (combatant) => combatant.combatantId === combatantId,
  );
  if (shown === undefined) throw new Error(`${combatantId} isn't there.`);
  return shown;
}

function creationFill(
  { kind, holeId, options = [], cardinality }: CreationHole,
  { classPath, abilityScores, answers }: CharacterPlan,
): Json {
  if (kind === "progression") return { kind, holeId, classPath };
  if (kind === "abilityScores") {
    return { kind, holeId, method: "standardArray", value: abilityScores };
  }
  return {
    kind,
    holeId,
    optionIds: chosen(
      holeId,
      {
        cardinality: cardinality ?? {},
        options: options.map(({ optionId }) => optionId),
      },
      answers,
    ),
  };
}

function gainedChoice(open: OpenChoice, answers: Answers): Json {
  if ("optionIds" in open) {
    const { featureUnitId, choiceKey } = open.gainedChoice;
    const optionIds = chosen(
      `${featureUnitId}:${choiceKey}`,
      open.optionIds,
      answers,
    );
    return { ...open.gainedChoice, optionIds };
  }
  const { featureUnitId } = open.gainedChoice;
  const [selectedFeatUnitId] = chosen(
    `${featureUnitId}:feat`,
    open.selectedFeatUnitId,
    answers,
  );
  return { ...open.gainedChoice, selectedFeatUnitId };
}

/** The preferred options, which have to be offered, or else the first ones. */
function chosen(
  choice: string,
  { cardinality, options }: typeof OpenOptionsSchema.Type,
  answers: Answers,
): readonly string[] {
  const preferred = Object.entries(answers).find(([end]) =>
    choice.endsWith(end),
  )?.[1];
  const missing = preferred?.find((option) => !options.includes(option));
  if (missing !== undefined) {
    throw new Error(`${choice} doesn't offer ${missing}: ${options.join()}.`);
  }
  return preferred ?? options.slice(0, cardinality.count ?? cardinality.min);
}

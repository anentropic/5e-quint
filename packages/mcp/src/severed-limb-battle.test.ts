// The Troll's Loathsome Limbs (ASSUMPTIONS.md A186), played through the tools of
// both surfaces from `start_battle` to `end_battle`.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Schema } from "effect";
import { expect, test } from "vitest";
import { createMcpApplicationServices } from "./composition-root.ts";
import { createDndMcpProtocolServer } from "./protocol-server.ts";

const SURFACES = ["regular", "chatgpt"] as const;
type Surface = (typeof SURFACES)[number];
type Json = Readonly<Record<string, unknown>>;

const JsonSchema = Schema.Record(Schema.String, Schema.Unknown);
const HoleSchema = Schema.Struct({
  kind: Schema.String,
  holeId: Schema.String,
  attack: Schema.optionalKey(JsonSchema),
});
type Hole = typeof HoleSchema.Type;
/** What an attack's target question says about the attack. */
const AttackSchema = Schema.Struct({
  actorId: Schema.String,
  selection: JsonSchema,
});
const ActSchema = Schema.Struct({
  label: Schema.String,
  summary: Schema.String,
  subject: Schema.optionalKey(JsonSchema),
  initialHoles: Schema.optionalKey(Schema.Array(HoleSchema)),
  readyCalls: Schema.optionalKey(
    Schema.Array(Schema.Struct({ tool: Schema.String, arguments: JsonSchema })),
  ),
});
const PlayedSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      envelope: Schema.Struct({
        frontier: Schema.Struct({
          acts: Schema.optionalKey(Schema.Array(ActSchema)),
          holes: Schema.optionalKey(Schema.Array(HoleSchema)),
        }),
        checkpoint: Schema.Struct({
          currentActorId: Schema.String,
          turnOrder: Schema.Array(Schema.String),
          combatants: Schema.Array(
            Schema.Struct({
              combatantId: Schema.String,
              displayName: Schema.String,
              hp: Schema.Number,
              exhaustionLevel: Schema.Number,
              movement: Schema.Struct({ speedFeet: Schema.Number }),
            }),
          ),
        }),
      }),
    }),
  }),
  // Only the ChatGPT surface adds what its host acts on.
  chatGptBattleOperations: Schema.optionalKey(
    Schema.Struct({ acts: Schema.optionalKey(Schema.Array(ActSchema)) }),
  ),
});
type Played = typeof PlayedSchema.Type;

const combatant = (played: Played, id: string) => {
  const { checkpoint } = played.operation.result.envelope;
  const found = checkpoint.combatants.find(
    ({ combatantId }) => combatantId === id,
  );
  if (found === undefined) throw new Error(`${id} isn't in the battle.`);
  return found;
};

/** The distance that an attack's target question asks for. */
const within5Feet = (attacking: Json | undefined, targetId: unknown) => {
  const { actorId, selection } =
    Schema.decodeUnknownSync(AttackSchema)(attacking);
  return {
    kind: "attackTargetDistance",
    actorId,
    targetId,
    distanceFeet: 5,
    ...selection,
  };
};

const rollsToHit = (naturalD20: number) => ({
  total: naturalD20 + 5,
  d20TestRoll: { tag: "single", naturalD20 },
});

async function playedOn(
  surface: Surface,
  game: (table: {
    readonly play: (name: string, args: Json) => Promise<Played>;
    readonly attack: (weapon: string, answers: Json) => Promise<Played>;
    readonly endTurn: () => Promise<Played>;
    readonly endBattle: () => Promise<Json>;
  }) => Promise<void>,
) {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const host = createDndMcpProtocolServer(
    createMcpApplicationServices(),
    undefined,
    { toolSurface: surface, requestIdentity: { tag: "localProcess" } },
  );
  const client = new Client({ name: "severed-limb-battle", version: "0.1.0" });
  await host.server.connect(serverTransport);
  await client.connect(clientTransport);
  let playSessionId: unknown;
  const call = async (name: string, args: Json): Promise<Json> => {
    const { isError, content } = Schema.decodeUnknownSync(
      Schema.Struct({
        isError: Schema.optionalKey(Schema.Boolean),
        content: Schema.Tuple([Schema.Struct({ text: Schema.String })]),
      }),
    )(
      await client.callTool({
        name,
        arguments:
          playSessionId === undefined ? args : { playSessionId, ...args },
      }),
    );
    if (isError === true) throw new Error(`${name}: ${content[0].text}`);
    return Schema.decodeUnknownSync(JsonSchema)(JSON.parse(content[0].text));
  };
  const play = async (name: string, args: Json) =>
    Schema.decodeUnknownSync(PlayedSchema)(await call(name, args));
  const offered = async (summary: string) => {
    const played = await play("discover_battle_acts", {});
    const acts =
      played.chatGptBattleOperations?.acts ??
      played.operation.result.envelope.frontier.acts ??
      [];
    const act = acts.find((candidate) => candidate.summary === summary);
    if (act === undefined) {
      throw new Error(`Offered: ${acts.map((one) => one.summary).join(" ")}`);
    }
    return { act, ready: act.readyCalls?.[0] };
  };

  /** Answers each question the attack asks, and says nothing else. */
  const attack = async (weapon: string, answers: Json): Promise<Played> => {
    const { act, ready } = await offered(
      `Take the Attack action with ${weapon}.`,
    );
    let played =
      ready === undefined ? undefined : await play(ready.tool, ready.arguments);
    let asked: readonly Hole[] | undefined =
      played === undefined
        ? act.initialHoles
        : played.operation.result.envelope.frontier.holes;
    while (asked?.[0] !== undefined) {
      const [{ kind, holeId, attack: attacking }] = asked;
      const fill = {
        kind,
        holeId,
        value: answers[kind],
        ...(kind === "targetChoice"
          ? { spatialFacts: [within5Feet(attacking, answers[kind])] }
          : {}),
      };
      played = await (surface === "chatgpt"
        ? play("provide_battle_input", { fill })
        : play("fill_battle_hole", { subject: act.subject, fill }));
      asked = played.operation.result.envelope.frontier.holes;
    }
    if (played === undefined) throw new Error("The attack asked nothing.");
    return played;
  };
  const endTurn = async () => {
    const { ready } = await offered("Use End Turn.");
    const { checkpoint } = (await play("discover_battle_acts", {})).operation
      .result.envelope;
    return play(
      "end_turn",
      ready?.arguments ?? { actorId: checkpoint.currentActorId },
    );
  };

  try {
    ({ playSessionId } = await call("create_play_session", {}));
    await game({
      play,
      attack,
      endTurn,
      endBattle: () => call("end_battle", {}),
    });
  } finally {
    await client.close();
    await host.server.close();
  }
}

test.each(SURFACES)(
  "a Troll loses a limb that fights on, on the %s surface",
  async (surface) => {
    await playedOn(surface, async ({ play, attack, endTurn, endBattle }) => {
      await play("start_battle", {
        battleId: "battle:severed-limb",
        initiativeMode: "direct",
        companionAdmissions: [],
        initialCombatants: [
          { statBlockId: "stat_block_knight", size: "medium" },
          { statBlockId: "stat_block_ogre" },
          { statBlockId: "stat_block_troll", currentHp: 47 },
        ].map((creature, index) => ({
          kind: "statBlock",
          combatantId: creature.statBlockId.replace("stat_block_", ""),
          initiative: 20 - index,
          ammunitionStocks:
            index === 0 ? [{ ammunition: "bolt", remaining: 10 }] : [],
          admissionSource: { kind: "encounterParticipant" },
          ...creature,
        })),
      });

      // 15 Slashing and 1 Radiant damage to a Bloodied Troll.
      const hit = await attack("Greatsword", {
        targetChoice: "troll",
        attackRoll: rollsToHit(15),
        rolledDice: [{ results: [6, 6] }, { results: [1] }],
      });
      expect(combatant(hit, "troll").hp).toBe(31);
      expect(hit.operation.result.envelope.checkpoint.turnOrder).toHaveLength(
        3,
      );

      const limb = "troll-severed-limb-1";
      const severed = await endTurn();
      expect(severed.operation.result.envelope.checkpoint).toMatchObject({
        currentActorId: "ogre",
        turnOrder: ["knight", "ogre", "troll", limb],
      });
      expect(combatant(severed, "troll")).toMatchObject({
        exhaustionLevel: 1,
        movement: { speedFeet: 25 },
      });
      expect(combatant(severed, limb)).toMatchObject({
        displayName: "Troll Limb",
        hp: 14,
      });

      // The Troll regenerates, which grows the limb back. The severed one stays.
      const regrown = await endTurn();
      expect(combatant(regrown, "troll")).toMatchObject({
        hp: 46,
        exhaustionLevel: 0,
        movement: { speedFeet: 30 },
      });

      const limbsTurn = await endTurn();
      const knightHp = combatant(limbsTurn, "knight").hp;
      expect(
        limbsTurn.operation.result.envelope.checkpoint.currentActorId,
      ).toBe(limb);
      const rent = await attack("Rend", {
        targetChoice: "knight",
        attackRoll: rollsToHit(19),
        rolledDice: [{ results: [1, 1] }],
      });
      // 2d4 + 4 Slashing damage.
      expect(combatant(rent, "knight").hp).toBe(knightHp - 6);

      const nextRound = await endTurn();
      expect(
        nextRound.operation.result.envelope.checkpoint.currentActorId,
      ).toBe("knight");
      expect(await endBattle()).toMatchObject({
        operation: { result: { endedBattleId: "battle:severed-limb" } },
      });
    });
  },
);

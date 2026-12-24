// A table that plays a Wizard's Arcane Recovery through the MCP tools: from the
// spell that spends a Spell Slot to the rest that gives the feature back.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ELAPSED_TIME_TICKS_PER_HOUR } from "@dnd/shared/elapsed-time";
import { Schema } from "effect";
import { expect, test } from "vitest";
import {
  callTool,
  createAndFinalizeElfWizardTwo,
  expectToolError,
  playSessionId,
  resultHole,
  rolledDiceFill,
  testCharacterId,
  type JsonObject,
} from "../test-support/mcp-acceptance-scenarios.ts";
import { MCP_TOOL_SURFACES, type McpToolSurface } from "./mcp-tool-surface.ts";
import { createDndMcpProtocolServer } from "./protocol-server.ts";

const DRAFT = "draft:arcane-recovery";
const WIZARD = testCharacterId(DRAFT);

const RecoverySchema = Schema.Struct({
  tag: Schema.Literal("resourceRecovery"),
  unitId: Schema.String,
  count: Schema.Number,
  expended: Schema.Number,
});
const CharactersSchema = Schema.Struct({
  characters: Schema.Tuple([
    Schema.Struct({
      spellSlots: Schema.Array(
        Schema.Struct({ spellLevel: Schema.Number, expended: Schema.Number }),
      ),
      resources: Schema.Tuple([RecoverySchema]),
    }),
  ]),
});
const TargetsHoleSchema = Schema.Struct({
  kind: Schema.Literal("spellTargetAllocation"),
  holeId: Schema.String,
  spellTargetSpatialFactRequest: Schema.Struct({
    casterId: Schema.String,
    sourceProcedureRef: Schema.String,
  }),
});
const OfferSchema = Schema.Struct({
  label: Schema.String,
  subject: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  initialHoles: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  readyCalls: Schema.optionalKey(
    Schema.Tuple([
      Schema.Struct({
        tool: Schema.String,
        arguments: Schema.Record(Schema.String, Schema.Unknown),
      }),
    ]),
  ),
});
const DiscoveredSchema = Schema.Struct({
  structuredContent: Schema.Struct({
    operation: Schema.Struct({
      result: Schema.Struct({
        envelope: Schema.Struct({
          frontier: Schema.Struct({ acts: Schema.Array(OfferSchema) }),
        }),
      }),
    }),
    // Only the ChatGPT surface adds what its host acts on.
    chatGptBattleOperations: Schema.optionalKey(
      Schema.Struct({ acts: Schema.Array(OfferSchema) }),
    ),
  }),
});
const SelectedSchema = Schema.Struct({
  envelope: Schema.Struct({
    frontier: Schema.Struct({ holes: Schema.Array(Schema.Unknown) }),
  }),
});

async function sheet(client: Client) {
  const {
    characters: [
      {
        spellSlots,
        resources: [recovery],
      },
    ],
  } = Schema.decodeUnknownSync(CharactersSchema)(
    await callTool(client, "list_characters", {}),
  );
  return { spellSlots, recovery };
}

/** Casts Magic Missile in a battle, from its offer to the battle's end. */
async function castMagicMissileInBattle(
  client: Client,
  surface: McpToolSurface,
) {
  await callTool(client, "start_battle", {
    battleId: "arcane-recovery",
    initiativeMode: "direct",
    companionAdmissions: [],
    initialCombatants: [
      {
        kind: "characterSession",
        ammunitionStocks: [],
        characterId: WIZARD,
        combatantId: "wizard",
        initiative: 20,
      },
      {
        kind: "statBlock",
        ammunitionStocks: [{ ammunition: "arrow", remaining: 20 }],
        statBlockId: "stat_block_skeleton",
        combatantId: "skeleton",
        initiative: 10,
        admissionSource: { kind: "encounterParticipant" },
      },
    ],
  });
  const { operation, chatGptBattleOperations } = Schema.decodeUnknownSync(
    DiscoveredSchema,
  )(
    await client.callTool({
      name: "discover_battle_acts",
      arguments: { playSessionId: await playSessionId(client) },
    }),
  ).structuredContent;
  const offer = (
    chatGptBattleOperations?.acts ?? operation.result.envelope.frontier.acts
  ).find(({ label }) => label === "Magic Missile");
  if (offer === undefined) throw new Error("Expected Magic Missile's offer.");
  const [ready] = offer.readyCalls ?? [];
  const [asked] =
    ready === undefined
      ? (offer.initialHoles ?? [])
      : Schema.decodeUnknownSync(SelectedSchema)(
          await callTool(client, ready.tool, ready.arguments),
        ).envelope.frontier.holes;
  const { kind, holeId, spellTargetSpatialFactRequest } =
    Schema.decodeUnknownSync(TargetsHoleSchema)(asked);
  const answer = (fill: JsonObject) =>
    surface === "chatgpt"
      ? callTool(client, "provide_battle_input", { fill })
      : callTool(client, "fill_battle_hole", { subject: offer.subject, fill });
  const aimed = await answer({
    kind,
    holeId,
    value: { allocations: [{ targetId: "skeleton", count: 3 }] },
    spatialFacts: [
      {
        kind: "spellTarget",
        casterId: spellTargetSpatialFactRequest.casterId,
        sourceProcedureRef: spellTargetSpatialFactRequest.sourceProcedureRef,
        targetId: "skeleton",
      },
    ],
  });
  const cast = await answer(
    rolledDiceFill(resultHole(aimed, "rolledDice").holeId, [[1, 1, 1]]),
  );
  expect(cast).toMatchObject({ result: { tag: "resolved" } });
  await callTool(client, "end_battle", {});
}

function rest(surface: McpToolSurface, operation: JsonObject) {
  const tool = {
    regular: "apply_character_session_operation",
    chatgpt:
      operation.kind === "completeLongRest"
        ? "complete_long_rest"
        : "complete_short_rest",
  }[surface];
  return [tool, { characterId: WIZARD, operation }] as const;
}

test.each(MCP_TOOL_SURFACES)(
  "a Wizard uses Arcane Recovery once until a Long Rest on the %s surface",
  async (surface) => {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const host = createDndMcpProtocolServer(undefined, undefined, {
      requestIdentity: { tag: "localProcess" },
      toolSurface: surface,
    });
    const client = new Client({ name: "arcane-recovery", version: "0.1.0" });
    await host.server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      await createAndFinalizeElfWizardTwo(client, DRAFT);
      const available = {
        tag: "resourceRecovery",
        unitId: "wizard_arcane_recovery",
        count: 1,
        expended: 0,
      };
      expect((await sheet(client)).recovery).toEqual(available);

      await castMagicMissileInBattle(client, surface);
      const afterBattle = await sheet(client);
      expect(afterBattle).toEqual({
        spellSlots: [{ spellLevel: 1, expended: 1 }],
        recovery: available,
      });

      const shortRest = {
        kind: "completeShortRest",
        restedTicks: ELAPSED_TIME_TICKS_PER_HOUR,
      };
      const recover = {
        ...shortRest,
        spellSlotRecoveries: [
          {
            featureUnitId: afterBattle.recovery.unitId,
            refundSpellSlots: [{ spellLevel: 1, count: 1 }],
          },
        ],
      };
      await callTool(client, ...rest(surface, recover));
      const spent = {
        spellSlots: [{ spellLevel: 1, expended: 0 }],
        recovery: { ...available, expended: 1 },
      };
      expect(await sheet(client)).toEqual(spent);

      const refused = await expectToolError(client, ...rest(surface, recover));
      expect(JSON.stringify(refused)).toContain(
        "cannot be used again until a Long Rest",
      );
      await callTool(client, ...rest(surface, shortRest));
      expect(await sheet(client)).toEqual(spent);

      await callTool(
        client,
        ...rest(surface, {
          kind: "completeLongRest",
          timing: { tag: "noPriorLongRest" },
          restedTicks: ELAPSED_TIME_TICKS_PER_HOUR * 8,
        }),
      );
      expect((await sheet(client)).recovery).toEqual(available);
    } finally {
      await client.close();
      await host.server.close();
    }
  },
  60_000,
);

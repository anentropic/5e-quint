// The MCP server and client of a table that plays on either tool surface.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Result } from "effect";
import { createMcpApplicationServices } from "./composition-root.ts";
import { decodePrincipalId } from "./play-session-access.ts";
import { createDndMcpProtocolServer } from "./protocol-server.ts";
import { openSqlitePlaySessionRepository } from "./recoverable-play-session.ts";

export const SURFACES = ["regular", "chatgpt"] as const;
export type Surface = (typeof SURFACES)[number];

export const LOCAL_HOST = { tag: "localProcess" } as const;
export const SAVED_HOST = {
  tag: "authenticated",
  principalId: Result.getOrThrow(decodePrincipalId("principal:saved-table")),
} as const;

/** A server of this surface and its client, which saves games in a database. */
export async function connected(surface: Surface, databasePath?: string) {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const services = createMcpApplicationServices();
  const repository =
    databasePath === undefined
      ? undefined
      : Result.getOrThrow(
          openSqlitePlaySessionRepository(databasePath, services),
        );
  const host =
    repository === undefined
      ? createDndMcpProtocolServer(services, undefined, {
          toolSurface: surface,
          requestIdentity: LOCAL_HOST,
        })
      : createDndMcpProtocolServer(services, undefined, {
          toolSurface: surface,
          requestIdentity: SAVED_HOST,
          playSessionRepository: repository,
        });
  const client = new Client({ name: "retaliation", version: "0.1.0" });
  await host.server.connect(serverTransport);
  await client.connect(clientTransport);
  let isOpen = true;
  return {
    host,
    client,
    close: async () => {
      if (!isOpen) return;
      isOpen = false;
      await client.close();
      await host.server.close();
      repository?.close();
    },
  };
}

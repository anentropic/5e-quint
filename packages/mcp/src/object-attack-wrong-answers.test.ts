import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  attacksFrom,
  declines,
  hits,
  rollsTwos,
} from "./damage-reaction-answers.test-support.ts";
import { JsonSchema } from "./damage-reaction-played.test-support.ts";
import {
  type Json,
  OGRE,
  SURFACES,
  Table,
  casts,
} from "./damage-reaction-table.test-support.ts";
import {
  Door,
  doorBattle,
  isEnfeebled,
  recovers,
  rollsPenalty,
} from "./object-attack-battle.test-support.ts";

const FillSchema = Schema.Struct({ spatialFacts: Schema.Array(JsonSchema) });
const SelectionHoleSchema = Schema.Struct({
  attack: Schema.Struct({
    selection: Schema.Struct({ procedureRef: Schema.String }),
  }),
});
const CancellationSchema = Schema.Struct({
  operation: Schema.Struct({
    result: Schema.Struct({
      actionCancellation: Schema.Struct({
        kind: Schema.Literal("available"),
        arguments: JsonSchema,
      }),
    }),
  }),
});

type Facts = readonly Json[];
type Wrong = readonly [
  what: string,
  change: (facts: Facts, hole: Json) => Facts,
];

/** The facts with these fields in place of the door's, or of the landing's. */
const door =
  (fields: Json) =>
  (facts: Facts): Facts =>
    facts.map((fact) =>
      fact.kind === "attackObjectTarget" ? { ...fact, ...fields } : fact,
    );
const landing =
  (fields: Json) =>
  (facts: Facts): Facts =>
    facts.map((fact) =>
      fact.kind === "thrownWeaponLanding" ? { ...fact, ...fields } : fact,
    );
const without =
  (kind: string) =>
  (facts: Facts): Facts =>
    facts.filter((fact) => fact.kind !== kind);
const twice =
  (kind: string) =>
  (facts: Facts): Facts => [
    ...facts,
    ...facts.filter((fact) => fact.kind === kind),
  ];

/** A melee attack's own weapon lands somewhere, as a thrown one would. */
const landsToo = (facts: Facts, hole: Json): Facts => [
  ...facts,
  {
    kind: "thrownWeaponLanding",
    attackerId: "barbarian",
    procedureRef:
      Schema.decodeUnknownSync(SelectionHoleSchema)(hole).attack.selection
        .procedureRef,
    positionId: "under-the-door",
  },
];

const RANGED = {
  kind: "rangedRange",
  band: "normal",
  enemyWithin5FeetCanSeeAttacker: false,
};
const WRONG_DOORS: readonly Wrong[] = [
  ["nothing about the door", without("attackObjectTarget")],
  ["the door twice", twice("attackObjectTarget")],
  ["another object", door({ objectId: "window" })],
  ["another attacker", door({ actorId: OGRE })],
  ["the door behind Total Cover", door({ cover: "total" })],
  ["a wall that isn't there", door({ projectileDeflectedBy: "wall" })],
];
const ATTACKS = [
  {
    who: "monk",
    attack: "Attack action by throwing Dagger",
    wrong: [
      ...WRONG_DOORS,
      ["the door in reach", door({ range: { kind: "meleeReach" } })],
      ["no landing", without("thrownWeaponLanding")],
      ["two landings", twice("thrownWeaponLanding")],
      ["another thrower's landing", landing({ attackerId: OGRE })],
    ],
  },
  {
    who: "barbarian",
    attack: "Attack action with Longsword",
    wrong: [
      ...WRONG_DOORS,
      ["the door in range", door({ range: RANGED })],
      ["a landing", landsToo],
    ],
  },
] as const satisfies readonly {
  readonly who: string;
  readonly attack: string;
  readonly wrong: readonly Wrong[];
}[];

const battleAt = async (table: Table) =>
  (await table.played("read_battle_state", {})).operation.result.envelope;

/** Chooses the act, and leaves its target question open. */
async function asks(table: Table, summary: string) {
  const act = (await table.acts()).find(casts(summary));
  await expect(table.act(casts(summary), [])).rejects.toThrow("Nobody answers");
  const { frontier } = await battleAt(table);
  const [hole] = frontier.holes ?? act?.initialHoles ?? [];
  if (hole === undefined) throw new Error(`${summary} asks nothing.`);
  return { subject: act?.subject, hole };
}

const answerTo = (hole: Json, answer: Json | undefined): Json => ({
  kind: hole.kind,
  holeId: hole.holeId,
  ...answer,
});

/** Cancels the chosen act, if the battle has one open. */
async function cancels(table: Table): Promise<boolean> {
  const { json } = await table.call("read_battle_state", {});
  if (!Schema.is(CancellationSchema)(json)) return false;
  const { refused } = await table.call(
    "cancel_battle_action",
    json.operation.result.actionCancellation.arguments,
  );
  return !refused;
}

async function refuses(table: Table, subject: Json | undefined, fill: Json) {
  const outcome = await table.answer(subject, fill).then(
    ({ operation }) => operation.result.result?.tag,
    () => "refused",
  );
  return outcome === "invalid" || outcome === "refused";
}

describe.each(SURFACES)(
  "a wrong answer about a door on the %s surface",
  (surface) => {
    it.each(ATTACKS)(
      "is refused for an $attack, which can then be cancelled or made",
      ({ who, attack, wrong }) =>
        Table.play(surface, doorBattle(who), async (table) => {
          const before = (await battleAt(table)).checkpoint;
          const { subject, hole } = await asks(table, attack);
          const right = answerTo(hole, new Door().isAttacked(hole));
          const { spatialFacts } = Schema.decodeUnknownSync(FillSchema)(right);
          const accepted: string[] = [];
          for (const [what, change] of wrong) {
            const fill = { ...right, spatialFacts: change(spatialFacts, hole) };
            if (!(await refuses(table, subject, fill))) accepted.push(what);
          }
          expect(accepted).toEqual([]);

          // The question is still open, and takes one target.
          const rolls = await table.answer(subject, right);
          const { frontier } = rolls.operation.result.envelope;
          expect(frontier.holes?.map(({ kind }) => kind)).toEqual([
            "attackRoll",
          ]);
          const ogre = answerTo(hole, attacksFrom(OGRE, 5)(hole));
          for (const second of [right, ogre])
            expect(await refuses(table, frontier.replaySubject, second)).toBe(
              true,
            );

          expect(await cancels(table)).toBe(true);
          expect((await battleAt(table)).checkpoint).toEqual(before);

          const intact = new Door();
          intact.takes(
            await table.act(casts(attack), [
              intact.isAttacked,
              hits,
              declines,
              rollsTwos,
            ]),
          );
          expect(intact.hitPoints).toBeLessThan(60);
          await table.goesOn();
        }),
    );

    it("is refused for Ray of Enfeeblement's 1d8, and the next attack can be cancelled", () =>
      Table.play(surface, doorBattle("barbarian", "wizard"), async (table) => {
        await isEnfeebled(table);
        const door = new Door();
        const penalties: Json[] = [];
        await expect(
          table.act(casts("Attack action with Longsword"), [
            door.isAttacked,
            hits,
            declines,
            // The damage dice, which come before the penalty.
            (hole) => {
              if (hole.sourceDamageRollPenalty === undefined)
                return rollsTwos(hole);
              penalties.push(hole);
              return undefined;
            },
          ]),
        ).rejects.toThrow("Nobody answers");
        const [penalty] = penalties;
        if (penalty === undefined) throw new Error("No penalty is asked.");
        const { replaySubject } = (await battleAt(table)).frontier;
        const accepted: unknown[] = [];
        for (const value of [
          [{ results: [9] }],
          [{ results: [0] }],
          [{ results: [3, 3] }],
          [],
        ]) {
          const fill = answerTo(penalty, { value });
          if (!(await refuses(table, replaySubject, fill)))
            accepted.push(value);
        }
        expect(accepted).toEqual([]);

        // The dice are rolled, so the attack goes on with the right answer.
        const right = answerTo(penalty, rollsPenalty(3)(penalty));
        expect(door.takes(await table.answer(replaySubject, right))).toBe(3);

        // The next attack doesn't take it before its own damage roll.
        const { subject, hole } = await asks(
          table,
          "Attack action with Longsword",
        );
        expect(await refuses(table, subject, right)).toBe(true);
        const rolls = await table.answer(
          subject,
          answerTo(hole, door.isAttacked(hole)),
        );
        expect(
          await refuses(
            table,
            rolls.operation.result.envelope.frontier.replaySubject,
            right,
          ),
        ).toBe(true);
        expect(await cancels(table)).toBe(true);
        await table.goesOn([recovers]);
      }));

    // .references/srd-5.2.1/rules-glossary.md:836 (Grappling): "A creature can
    // grapple another creature". Shove names only "the target", and an object
    // "fails all saving throws" (359), but shoving one isn't supported: the
    // battle keeps no place for an object to be pushed to.
    it.each(["Unarmed Strike (Grapple)", "Unarmed Strike (Shove)"])(
      "the door can't be the target of an %s",
      (summary) =>
        Table.play(surface, doorBattle("barbarian"), async (table) => {
          const { subject, hole } = await asks(table, summary);
          expect(hole).not.toHaveProperty("attack.acceptsObjectTarget");
          const fill = {
            kind: "objectTargetChoice",
            holeId: hole.holeId,
            value: "door",
            spatialFacts: [],
          };
          expect(await refuses(table, subject, fill)).toBe(true);
          await cancels(table);
          await table.goesOn();
        }),
    );
  },
);

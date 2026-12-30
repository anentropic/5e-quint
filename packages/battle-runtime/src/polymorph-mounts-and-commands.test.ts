// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-save-gated-shape-shift
// KERNEL-COVERAGE: parity-witness BATTLE.SPELL.SAVE_GATED_SHAPE_SHIFT
// Polymorph on a rider, on its steed, and on a caster with an image or
// reanimated creatures to command. ASSUMPTIONS.md A221.
import { movementFeet } from "@dnd/shared/types";
import { describe, expect, test } from "vitest";

import {
  oneSkeleton,
  offered,
  ordering,
  reanimationBattle,
  skeletonId,
  withReanimated,
} from "./animate-dead.test-support.ts";
import { rideOf } from "./battle-reducer/mounted-combat.ts";
import { findSteedUnitId, steedId } from "./find-steed.test-support.ts";
import {
  answered,
  askedHole,
  begun,
  openedPlay,
  type BattlePlay,
} from "./battle-play.test-support.ts";
import {
  afterBiteDamage,
  afterBiteSave,
  afterStrikeAnswer,
  endedTurn,
  houndBattle,
  houndUnitId,
  TARGET_HP,
  withHound,
} from "./faithful-hound.test-support.ts";
import { settledSession } from "./gaseous-form.test-support.ts";
import {
  castImage,
  imageBattle,
  isMove,
  onlyImage,
  tryMove,
} from "./illusory-image.test-support.ts";
import { discoverBattleActs, type BattleRuntimeSession } from "./index.ts";
import { onSteed } from "./mounted-combat.test-support.ts";
import {
  askedForm,
  catalogStatBlocks,
  creatureOf,
  formOf,
  POLYMORPH,
  polymorphed,
  expectReopens,
  untilTurnOf,
} from "./polymorph.test-support.ts";
import {
  spellCasterId,
  spellTargetId,
} from "./unit-profile-admission-catalog.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";

const RAT = "stat_block_rat";
const RIDING_HORSE = "stat_block_riding_horse";
const CAN_POLYMORPH = {
  casterShapeShiftStatBlocks: catalogStatBlocks,
  casterClassLevels: [{ className: "wizard", level: 7 }],
} as const;

const afterNoBite = (play: BattlePlay) =>
  afterStrikeAnswer(play, { kind: "noEnemyWithinReach" });

/** The rider's next turn, on its steed, with a slot for Polymorph. */
const mounted = () =>
  untilTurnOf(
    onSteed({
      ...CAN_POLYMORPH,
      preparedSpells: [findSteedUnitId, POLYMORPH].map((id) => spellRecord(id)),
      spellSlots: [
        { spellLevel: 2, count: 1 },
        { spellLevel: 4, count: 2 },
      ],
    }).session,
    spellCasterId,
  );

const rides = ({ state }: BattleRuntimeSession) =>
  rideOf(state, spellCasterId) !== undefined;

describe("mounted combat", () => {
  test("a rider that becomes a smaller Beast stays on its steed and directs it", () => {
    const rat = polymorphed(mounted(), RAT, spellCasterId);
    expect(formOf(rat, spellCasterId)).toBe(RAT);
    expect(rides(rat)).toBe(true);
    expect(offered(rat)).toContain("moveMount");
    expectReopens(rat);
  });

  test("a rider that becomes a Beast as large as its steed is off it", () => {
    const horse = polymorphed(mounted(), RIDING_HORSE, spellCasterId);
    expect(rides(horse)).toBe(false);
    expect(creatureOf(horse, spellCasterId).riding).toBeUndefined();
    expect(offered(horse)).not.toContain("saveToStayMounted");
    expect(offered(horse)).not.toContain("mountCreature");
    expectReopens(horse);
  });

  test("a steed that becomes a Beast carries nobody until it is itself again", () => {
    const asked = askedForm(mounted(), steedId);
    // It prints "CR None" and no level, so only a Beast of Challenge Rating 0.
    expect(
      new Set(asked.choices.map(({ challengeRating }) => challengeRating)),
    ).toEqual(new Set([0]));
    const rat = polymorphed(mounted(), RAT, steedId);
    expect(creatureOf(rat, spellCasterId).riding).toBeUndefined();
    expect(offered(rat)).not.toContain("mountCreature");
    expect(offered(rat)).not.toContain("saveToStayMounted");
    expectReopens(rat);
  });
});

describe("commands of earlier spells that need no speech", () => {
  test("a caster that is a Beast still moves its Major Image", () => {
    const image = castImage(
      imageBattle([spellRecord(POLYMORPH)], CAN_POLYMORPH),
      { slotLevel: 5 },
    );
    const rat = untilTurnOf(
      polymorphed(untilTurnOf(image, spellCasterId), RAT, spellCasterId),
      spellCasterId,
    );
    expect(formOf(rat, spellCasterId)).toBe(RAT);
    expect(onlyImage(rat.state).sourceCombatantId).toBe(spellCasterId);
    expect(discoverBattleActs(rat).some(({ subject }) => isMove(subject))).toBe(
      true,
    );
    expect(tryMove(rat).tag).toBe("accepted");
    expectReopens(rat);
  });

  test("a caster that is a Beast still moves its Faithful Hound, which bites", () => {
    const hound = withHound(
      houndBattle({
        ...CAN_POLYMORPH,
        preparedSpells: [spellRecord(houndUnitId), spellRecord(POLYMORPH)],
      }),
    );
    // Both cast a spell with a slot, so on different turns.
    const later = afterNoBite(endedTurn(endedTurn(hound)));
    const rat = openedPlay(polymorphed(later.session, RAT, spellCasterId));
    const bites = endedTurn(endedTurn(rat));
    expect(formOf(bites.session, spellCasterId)).toBe(RAT);
    const bitten = afterBiteDamage(
      afterBiteSave(
        afterStrikeAnswer(bites, {
          kind: "strikesEnemyWithinReach",
          targetId: spellTargetId,
        }),
        spellTargetId,
        false,
      ),
      [1, 1, 1, 1],
    );
    expect(creatureOf(bitten.session).hp).toBe(TARGET_HP - 4);
    const move = discoverBattleActs(bitten.session).find(
      ({ subject }) =>
        subject.tag === "runtimeCommand" &&
        subject.command === "movableZoneReposition",
    );
    if (move === undefined) throw new Error("Expected the hound's move.");
    const moving = begun(bitten, move);
    const { kind, holeId } = askedHole(moving, "movableZoneRepositionMovement");
    const moved = answered(moving, {
      kind,
      holeId,
      value: { moveFeet: movementFeet(30) },
    });
    expectReopens(settledSession(moved));
  });

  test("a caster that is a Beast still orders its Animate Dead creatures", () => {
    const skeleton = withReanimated(
      oneSkeleton,
      reanimationBattle({
        ...CAN_POLYMORPH,
        preparedSpells: [spellRecord(POLYMORPH)],
        spellSlots: [
          { spellLevel: 3, count: 1 },
          { spellLevel: 4, count: 1 },
        ],
      }),
    );
    const rat = untilTurnOf(
      polymorphed(untilTurnOf(skeleton, spellCasterId), RAT, spellCasterId),
      spellCasterId,
    );
    expect(formOf(rat, spellCasterId)).toBe(RAT);
    expect(ordering(rat, [skeletonId], "nextTurn").tag).toBe("settled");
    expectReopens(rat);
  });
});

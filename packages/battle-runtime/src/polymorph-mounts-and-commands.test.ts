// UNIT-PROFILE-COVERAGE: verification-owner:runtime-test spell.invocation-save-gated-shape-shift
// KERNEL-COVERAGE: parity-witness BATTLE.SPELL.SAVE_GATED_SHAPE_SHIFT
// Polymorph on a rider, on its steed, and on a caster with an image or
// reanimated creatures to command. ASSUMPTIONS.md A219.
import { Result } from "effect";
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
  castImage,
  imageBattle,
  isMove,
  onlyImage,
  tryMove,
} from "./illusory-image.test-support.ts";
import {
  discoverBattleActs,
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
  type BattleRuntimeSession,
} from "./index.ts";
import { onSteed } from "./mounted-combat.test-support.ts";
import {
  askedForm,
  catalogStatBlocks,
  creatureOf,
  formOf,
  POLYMORPH,
  polymorphed,
  untilTurnOf,
} from "./polymorph.test-support.ts";
import { spellCasterId } from "./unit-profile-admission-catalog.test-support.ts";
import { spellRecord } from "./unit-profile-admission-spell-record.test-support.ts";

const RAT = "stat_block_rat";
const RIDING_HORSE = "stat_block_riding_horse";
const CAN_POLYMORPH = {
  casterShapeShiftStatBlocks: catalogStatBlocks,
  casterClassLevels: [{ className: "wizard", level: 7 }],
} as const;

const reopened = (session: BattleRuntimeSession) =>
  Result.isSuccess(
    restoreBattleRuntimeContinuation(
      structuredClone(
        Result.getOrThrow(retainBattleRuntimeContinuation(session, null)),
      ),
    ),
  );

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
    expect(reopened(rat)).toBe(true);
  });

  test("a rider that becomes a Beast as large as its steed is off it", () => {
    const horse = polymorphed(mounted(), RIDING_HORSE, spellCasterId);
    expect(rides(horse)).toBe(false);
    expect(creatureOf(horse, spellCasterId).riding).toBeUndefined();
    expect(offered(horse)).not.toContain("saveToStayMounted");
    expect(offered(horse)).not.toContain("mountCreature");
    expect(reopened(horse)).toBe(true);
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
    expect(reopened(rat)).toBe(true);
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
    expect(reopened(rat)).toBe(true);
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
    expect(reopened(rat)).toBe(true);
  });
});

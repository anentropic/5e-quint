import {
  abilityScore,
  abilityScoreToMod,
  Integer,
  NonNegativeInteger,
  PositiveInteger,
  attackBonus,
  proficiencyBonus,
  spellSlotLevel,
  type ReadonlyNonEmptyArray,
} from "@dnd/shared/types";
import { StatBlockProcedureOrdinalSchema } from "@dnd/surface/surface/schema";
import type {
  CreatureNamedAttackRoll,
  CreatureStatBlock,
  CreatureStatBlockOverrides,
  DiceAmount,
  SpawnedCreatureMechanics,
  StatBlockLiteralValue,
  StatBlockValue,
} from "@dnd/surface/surface/types";

import type { BattleStatBlockPresentationSource } from "./battle-runtime-context.ts";
import { optionalProperty } from "./optional-property.ts";
import { mapReadonlyNonEmptyArray } from "./readonly-non-empty-array.ts";
import type { SummoningCast } from "./procedure-execution/spell-execution-vocabulary.ts";
import {
  authoredTraitPresentations,
  runtimeStatBlockProjection,
} from "./stat-block-authored-projection.ts";
import type {
  BattleStatBlockExecutionSource,
  BattleStatBlockRuntimeProcedure,
  BattleStatBlockRuntimeSpeed,
} from "./stat-block-execution-state.ts";
import { supportedStatBlockTraitAttackRollModes } from "./statblock-action-execution-support.ts";
import { creatureAttackRollMechanicsAreSupported } from "./statblock-attack-execution-mechanics.ts";

/** One creature a casting can bring in, with every number of its Stat Block settled. */
export type SummonableCreatureProjection = {
  readonly runtime: Omit<BattleStatBlockExecutionSource, "id">;
  readonly presentation: BattleStatBlockPresentationSource;
};

type InlineCreatureMechanics = SpawnedCreatureMechanics & {
  readonly creature: Extract<
    SpawnedCreatureMechanics["creature"],
    { readonly kind: "inline" }
  >;
};

export function spellPrintsItsCreature(
  mechanics: SpawnedCreatureMechanics,
): mechanics is InlineCreatureMechanics {
  return mechanics.creature.kind === "inline";
}

/**
 * The creatures the spell prints, or null when battle can't run one of them.
 * No casting changes what kind of creature they are, or their size.
 */
export function printedSummonableCreatures(
  mechanics: InlineCreatureMechanics,
): ReadonlyNonEmptyArray<
  Pick<BattleStatBlockExecutionSource["statBlock"], "creatureType" | "size">
> | null {
  const projections = summonableCreatureProjections(mechanics, {
    spellLevel: spellSlotLevel(mechanics.level),
    spellAttackBonus: attackBonus(0),
    proficiencyBonus: proficiencyBonus(2),
  });
  return projections === null
    ? null
    : mapReadonlyNonEmptyArray(projections, ({ runtime }) => runtime.statBlock);
}

/**
 * The creatures the caster chooses from when casting the spell, in the order
 * the spell lists them, or null when battle can't run one of them.
 */
export function summonableCreatureProjections(
  mechanics: InlineCreatureMechanics,
  cast: SummoningCast,
): ReadonlyNonEmptyArray<SummonableCreatureProjection> | null {
  const [first, ...rest] = (
    mechanics.mode?.options.map(({ overrides }) => overrides) ?? [{}]
  ).map((overrides) =>
    summonableCreatureProjection(mechanics, cast, overrides),
  );
  return first === undefined || first === null || !rest.every(isProjected)
    ? null
    : [first, ...rest];
}

function isProjected<T>(projection: T | null): projection is T {
  return projection !== null;
}

function summonableCreatureProjection(
  mechanics: InlineCreatureMechanics,
  cast: SummoningCast,
  overrides: CreatureStatBlockOverrides,
): SummonableCreatureProjection | null {
  const {
    displayName,
    size,
    creatureType,
    ac,
    hp,
    speeds: printedSpeeds,
    abilityScores: scores,
    traits,
    actions,
    ...unsupportedFacts
  }: CreatureStatBlock = { ...mechanics.creature.statBlock, ...overrides };
  const armorClass = settledValue(ac, cast);
  const hitPoints = settledValue(hp, cast);
  const speeds = settledSpeeds(printedSpeeds, cast);
  const attacks = settledAttacks(actions, cast);
  if (
    Object.keys(unsupportedFacts).length > 0 ||
    typeof size !== "string" ||
    typeof creatureType !== "string" ||
    armorClass === null ||
    hitPoints === null ||
    speeds === null ||
    attacks === null
  ) {
    return null;
  }
  const abilityScores = {
    str: abilityScore(scores.str),
    dex: abilityScore(scores.dex),
    con: abilityScore(scores.con),
    int: abilityScore(scores.int),
    wis: abilityScore(scores.wis),
    cha: abilityScore(scores.cha),
  };
  const initiativeModifier = abilityScoreToMod(abilityScores.dex);
  const attackRollModes = supportedStatBlockTraitAttackRollModes(traits);
  return {
    runtime: {
      challengeRating: {
        kind: "none",
        proficiencyBonus: PositiveInteger(Number(cast.proficiencyBonus)),
      },
      statBlock: runtimeStatBlockProjection(
        {
          creatureType,
          ac: { value: positiveValue(armorClass) },
          hp: positiveValue(hitPoints),
          abilityScores,
          initiative: {
            modifier: Integer(initiativeModifier),
            score: NonNegativeInteger(10 + initiativeModifier),
          },
          passivePerception: NonNegativeInteger(
            10 + abilityScoreToMod(abilityScores.wis),
          ),
          ...optionalProperty("traits", traits),
        },
        size,
        speeds,
      ),
      procedures: attacks.map(({ attack }, index) => ({
        kind: "attack",
        section: "actions",
        procedureOrdinal: procedureOrdinal(index),
        attack,
        resourceRefs: [],
        ...optionalProperty("traitAttackRollModes", attackRollModes),
      })),
      resources: [],
    },
    presentation: {
      displayName,
      communication: {
        kind: "none",
        ...optionalProperty("telepathy", telepathy(mechanics.control)),
      },
      traits: authoredTraitPresentations(traits ?? []),
      orderedProcedures: attacks.map(({ name }, index) => ({
        kind: "attack",
        section: "actions",
        procedureOrdinal: procedureOrdinal(index),
        name,
        resourceRefs: [],
      })),
      spellPresentationSources: [],
    },
  };
}

function positiveValue({ kind, value }: StatBlockLiteralValue) {
  return { kind, value: PositiveInteger(value) };
}

function telepathy(control: InlineCreatureMechanics["control"]) {
  return control?.telepathy === undefined
    ? undefined
    : { rangeFeet: PositiveInteger(control.telepathy.rangeFeet) };
}

function procedureOrdinal(index: number) {
  return StatBlockProcedureOrdinalSchema.make(PositiveInteger(index + 1));
}

function settledSpeeds(
  speeds: CreatureStatBlock["speeds"],
  cast: SummoningCast,
): ReadonlyNonEmptyArray<BattleStatBlockRuntimeSpeed> | null {
  const [first, ...rest] = speeds
    .filter(
      ({ requiresSlotLevel }) =>
        requiresSlotLevel === undefined || cast.spellLevel >= requiresSlotLevel,
    )
    .map(({ kind, feet }) => {
      const settled = settledValue(feet, cast);
      return settled === null ? null : { kind, feet: settled };
    });
  return first === undefined || first === null || !rest.every(isProjected)
    ? null
    : [first, ...rest];
}

type SettledAttack = {
  readonly name: string;
  readonly attack: Extract<
    BattleStatBlockRuntimeProcedure,
    { readonly kind: "attack" }
  >["attack"];
};

/** The creature's attacks, or null when it can do anything else. */
function settledAttacks(
  actions: CreatureStatBlock["actions"],
  cast: SummoningCast,
): readonly SettledAttack[] | null {
  const { attacks = [], ...otherActions } = actions ?? {};
  if (Object.keys(otherActions).length > 0) return null;
  const settled = attacks.map((attack) => settledAttack(attack, cast));
  return settled.every(isProjected) ? settled : null;
}

function settledAttack(
  {
    name,
    description: _description,
    limitedUse,
    ...printed
  }: CreatureNamedAttackRoll,
  cast: SummoningCast,
): SettledAttack | null {
  const attackBonus = settledValue(printed.attackBonus, cast);
  const [firstEffect, ...otherEffects] = printed.onHit.map((effect) =>
    settledHitEffect(effect, cast),
  );
  if (
    limitedUse !== undefined ||
    attackBonus === null ||
    firstEffect === undefined ||
    firstEffect === null ||
    !otherEffects.every(isProjected)
  ) {
    return null;
  }
  const onHit = [firstEffect, ...otherEffects] as const;
  const attack = { ...printed, attackBonus, onHit };
  return creatureAttackRollMechanicsAreSupported(attack)
    ? { name, attack }
    : null;
}

type HitEffect = CreatureNamedAttackRoll["onHit"][number];

function settledHitEffect(
  effect: HitEffect,
  cast: SummoningCast,
): HitEffect | null {
  if (effect.kind !== "damage" || effect.amount.kind === "fixed") return effect;
  const amount = settledDamage(effect.amount, cast);
  return amount === null ? null : { ...effect, amount };
}

function levelsAbove(startingAtLevel: number, cast: SummoningCast): number {
  return Math.max(0, cast.spellLevel - startingAtLevel);
}

function settledDamage(
  amount: DiceAmount,
  cast: SummoningCast,
): DiceAmount | null {
  if (amount.kind !== "linear_per_level" || amount.axis !== "slot") return null;
  const levels = levelsAbove(amount.startingAtLevel, cast);
  const { dice, dieSize, flat = 0 } = amount.base;
  return {
    kind: "fixed",
    expr: {
      dice: dice + (amount.perLevel.dice ?? 0) * levels,
      dieSize,
      flat: flat + (amount.perLevel.flat ?? 0) * levels,
    },
  };
}

function settledValue(
  value: StatBlockValue,
  cast: SummoningCast,
): StatBlockLiteralValue | null {
  switch (value.kind) {
    case "literal":
      return value;
    case "linear_per_level":
      return value.axis === "slot"
        ? {
            kind: "literal",
            value:
              value.base +
              value.perLevel * levelsAbove(value.startingAtLevel, cast),
          }
        : null;
    case "caster_derived":
      return value.source === "spell_attack_mod"
        ? { kind: "literal", value: Number(cast.spellAttackBonus) }
        : null;
  }
}

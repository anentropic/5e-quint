// Some hosts see nothing of an act but its label and summary, so no two acts
// offered together may read the same.
import type { ReadonlyNonEmptyArray } from "@dnd/shared/types";
import { Match } from "effect";
import type { BattleMovementSpeedKind } from "./active-effect/execution-vocabulary.ts";
import type { SelfTransformationModeKind } from "./battle-reducer/domain-constants.ts";
import type { AvailableBattleAct } from "./battle-state-execution.ts";
import type {
  AttackWeaponChange,
  BattleSubject,
  SpellInvocationRef,
} from "./battle-subjects.ts";
import type {
  BattleEffectExecutionRef,
  BattleObjectId,
  CombatantId,
} from "./identity.ts";

type KeyOf<Value> = Value extends unknown ? keyof Value : never;
type FieldValue<Subject, Field extends PropertyKey> = Subject extends unknown
  ? Field extends keyof Subject
    ? Exclude<Subject[Field], undefined>
    : never
  : never;
/** Every field that some act's subject has a value in. */
type SubjectField = {
  [Field in KeyOf<BattleSubject>]: [FieldValue<BattleSubject, Field>] extends [
    never,
  ]
    ? never
    : Field;
}[KeyOf<BattleSubject>];

/** The names that the words of an act need from the battle. */
export type ActNames = {
  /** What the act's procedure is, where its label leaves that open. */
  readonly procedure: (act: AvailableBattleAct) => string | undefined;
  readonly attackDamage: (subject: BattleSubject) => string | undefined;
  readonly weapon: (actorId: CombatantId, weapon: BattleObjectId) => string;
  readonly effectSource: (
    effect: BattleEffectExecutionRef,
  ) => string | undefined;
};

type Words = (act: AvailableBattleAct, names: ActNames) => string | undefined;

/** The label or the summary always says what the field holds. */
const ALREADY_SAID: Words = () => undefined;

function hasField<Field extends SubjectField>(
  subject: BattleSubject,
  field: Field,
): subject is BattleSubject & {
  readonly [Key in Field]: FieldValue<BattleSubject, Field>;
} {
  return field in subject && Reflect.get(subject, field) !== undefined;
}

function words<Field extends SubjectField>(
  field: Field,
  say: (
    value: FieldValue<BattleSubject, Field>,
    names: ActNames,
    subject: BattleSubject,
  ) => string | undefined,
): Words {
  return ({ subject }, names) =>
    hasField(subject, field) ? say(subject[field], names, subject) : undefined;
}

const SPEED_NAMES = {
  walk: "Speed",
  climb: "Climb Speed",
  swim: "Swim Speed",
  fly: "Fly Speed",
} as const satisfies Record<BattleMovementSpeedKind, string>;

const TRANSFORMATION_MODE_NAMES = {
  aquaticAdaptation: "Aquatic Adaptation",
  changeAppearance: "Change Appearance",
  naturalWeapons: "Natural Weapons",
} as const satisfies Record<SelfTransformationModeKind, string>;

const AREA_TRIGGER_WORDS = {
  appearsInArea: "The area appears on it.",
  areaMovesIntoSpace: "The area moves onto it.",
  entersArea: "It enters the area.",
  startsTurnInArea: "It starts its turn in the area.",
  endsTurnInArea: "It ends its turn in the area.",
  endsTurnInLine: "It ends its turn in the Line.",
  endsTurnWithinFiveFeetOfSphere: "It ends its turn within 5 feet.",
  rammedBySphere: "It is rammed.",
} as const satisfies Record<FieldValue<BattleSubject, "trigger">, string>;

function weaponChangeWords(change: AttackWeaponChange, weapon: string): string {
  return Match.value(change).pipe(
    Match.discriminatorsExhaustive("kind")({
      stow: () => `Stow ${weapon}`,
      drop: () => `Drop ${weapon}`,
      equip: ({ slot }) =>
        `Equip ${weapon} as the ${slot === "mainWeapon" ? "main" : "off-hand"} weapon`,
    }),
  );
}

function capitalized(word: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

/** Words that name the combatant, area or item by the id the table knows. */
function named<Field extends SubjectField>(
  field: Field &
    (FieldValue<BattleSubject, Field> extends string ? Field : never),
  role: string,
): Words {
  return words(field, (id) => `${role}: ${String(id)}.`);
}

/**
 * The words for each field of an act's subject. The record is exhaustive, so a
 * new field needs its words, or a decision that the text already says it.
 */
const FIELD_WORDS: Readonly<Record<SubjectField, Words>> = {
  procedureRef: (act, names) => names.procedure(act),
  statBlockDamageSelection: (act, names) => names.attackDamage(act.subject),
  weaponChange: words("weaponChange", (change, names, subject) => {
    // Only the releases of a readied attack, which are no acts, have a timing.
    if ("timing" in change) return undefined;
    const said = weaponChangeWords(
      change,
      names.weapon(subject.actorId, change.objectId),
    );
    return subject.tag === "action" ? `${said} first.` : `${said}.`;
  }),
  weaponItemId: words(
    "weaponItemId",
    (id, names, { actorId }) => `Weapon: ${names.weapon(actorId, id)}.`,
  ),
  objectId: words(
    "objectId",
    (id, names, { actorId }) => `Weapon: ${names.weapon(actorId, id)}.`,
  ),
  speedKind: words("speedKind", (kind) => `Uses its ${SPEED_NAMES[kind]}.`),
  standardAction: words(
    "standardAction",
    (action) => `Take the ${capitalized(action)} action.`,
  ),
  // The label names every other mode.
  mode: words("mode", (mode) =>
    mode === "aquaticAdaptation" ||
    mode === "changeAppearance" ||
    mode === "naturalWeapons"
      ? `${TRANSFORMATION_MODE_NAMES[mode]}.`
      : undefined,
  ),
  naturalWeaponDamageType: words(
    "naturalWeaponDamageType",
    (type) => `Damage: ${type}.`,
  ),
  trigger: words("trigger", (trigger) => AREA_TRIGGER_WORDS[trigger]),
  grip: words("grip", (grip) => `Grip: ${grip.replaceAll("_", " ")}.`),
  spellSlotLevel: words(
    "spellSlotLevel",
    (level) => `Spell Slot level ${level}.`,
  ),
  spellSlotPool: words("spellSlotPool", (pool) =>
    pool === "pactMagic" ? "Pact Slot." : "Spell Slot.",
  ),
  activationId: words(
    "activationId",
    (id) => `Activation: ${id.replaceAll("_", " ")}.`,
  ),
  condition: words("condition", (condition) => `${capitalized(condition)}.`),
  relevantEffect: words(
    "relevantEffect",
    (effect) => `${capitalized(effect)}.`,
  ),
  spellAction: words("spellAction", (action) =>
    action === "bonusAction" ? "As a Bonus Action." : "As an action.",
  ),
  effectRef: words("effectRef", (effect, names) => names.effectSource(effect)),
  sourceEffectRef: words("sourceEffectRef", (effect, names) =>
    names.effectSource(effect),
  ),
  actorId: named("actorId", "Actor"),
  targetId: named("targetId", "Target"),
  reactorId: named("reactorId", "Reactor"),
  retaliatorId: named("retaliatorId", "Dealt by"),
  readiedActorId: named("readiedActorId", "Readied by"),
  readiedMovementActorId: named("readiedMovementActorId", "Readied by"),
  readiedSpellCasterId: named("readiedSpellCasterId", "Readied by"),
  fallingCreatureId: named("fallingCreatureId", "Creature"),
  companionId: named("companionId", "Familiar"),
  familiarId: named("familiarId", "Familiar"),
  sourceCombatantId: named("sourceCombatantId", "Source"),
  effectOwnerId: named("effectOwnerId", "Caster"),
  areaId: named("areaId", "Area"),
  directionId: named("directionId", "Direction"),
  instanceId: named("instanceId", "Item"),
  tag: ALREADY_SAID,
  action: ALREADY_SAID,
  command: ALREADY_SAID,
  option: ALREADY_SAID,
  skill: ALREADY_SAID,
  route: ALREADY_SAID,
  metamagic: ALREADY_SAID,
  formExecutionRef: ALREADY_SAID,
  attackAbility: ALREADY_SAID,
  attackDamageType: ALREADY_SAID,
  ammunitionMagicBonus: ALREADY_SAID,
  weaponDelivery: ALREADY_SAID,
  statBlockAttackType: ALREADY_SAID,
  areaMembershipTrigger: ALREADY_SAID,
  auraRef: ALREADY_SAID,
  originId: ALREADY_SAID,
  memberIds: ALREADY_SAID,
  creatureId: ALREADY_SAID,
  light: ALREADY_SAID,
  inLight: ALREADY_SAID,
  // References and table facts that come with one of the fields above.
  invocationRef: ALREADY_SAID,
  focusProcedureRef: ALREADY_SAID,
  resourcePoolRef: ALREADY_SAID,
  casterSightFacts: ALREADY_SAID,
  sameSpellAreaMembership: ALREADY_SAID,
  cover: ALREADY_SAID,
  distanceFeet: ALREADY_SAID,
};
const ALL_WORDS: readonly Words[] = Object.values(FIELD_WORDS);

/**
 * The acts, where those that would read the same also say in their summary what
 * tells them apart: the words of each field that differs among them.
 */
export function actsWithDistinctSummaries(
  acts: readonly AvailableBattleAct[],
  names: ActNames,
): readonly AvailableBattleAct[] {
  const groups = new Map<
    string,
    [AvailableBattleAct, ...AvailableBattleAct[]]
  >();
  for (const act of acts) {
    const group = groups.get(actText(act));
    if (group === undefined) groups.set(actText(act), [act]);
    else group.push(act);
  }
  if (groups.size === acts.length) return acts;
  const summaries = new Map(
    [...groups.values()]
      .filter((group) => group.length > 1)
      .flatMap((group) => distinctSummaries(group, names)),
  );
  return acts.map((act) => {
    const summary = summaries.get(act);
    return summary === undefined ? act : { ...act, summary };
  });
}

function actText({ label, summary }: AvailableBattleAct): string {
  return JSON.stringify([label, summary]);
}

function distinctSummaries(
  acts: ReadonlyNonEmptyArray<AvailableBattleAct>,
  names: ActNames,
): readonly (readonly [AvailableBattleAct, string])[] {
  const said = ALL_WORDS.map((say) => acts.map((act) => say(act, names)));
  const differing = said.filter((column) => new Set(column).size > 1);
  return acts.map((act, index) => [
    act,
    [act.summary, ...differing.flatMap((column) => column[index] ?? [])].join(
      " ",
    ),
  ]);
}

/**
 * How a spell is cast. Castings of one spell read the same whichever slot,
 * class or item they use. The class is named only where the caster has several,
 * as the pool is.
 */
export function castingWords(
  invocation: SpellInvocationRef,
  accessName: string | undefined,
): readonly string[] {
  const source =
    "source" in invocation && invocation.source.tag === "classSpellcasting"
      ? invocation.source.className
      : accessName;
  const paidWith = Match.value(invocation).pipe(
    Match.when(
      { tag: "spellSlot" },
      ({ slotLevel, slotPool }) =>
        `Level ${slotLevel} ${slotPool === "pactMagic" ? "Pact Slot" : "Spell Slot"}.`,
    ),
    Match.when(
      { tag: "spellAccessFreeCast" },
      () => "Free casting, no Spell Slot.",
    ),
    Match.when(
      { tag: "heldItemCharges" },
      ({ castLevel }) => `Level ${castLevel} from the item's charges.`,
    ),
    Match.orElse(() => undefined),
  );
  return [
    ...(source === undefined ? [] : [`${capitalized(source)} spell.`]),
    ...(paidWith === undefined ? [] : [paidWith]),
  ];
}

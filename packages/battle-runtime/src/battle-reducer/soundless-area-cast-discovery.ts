// UNIT-PROFILE-COVERAGE: runtime-owner spell.invocation-soundless-area
// KERNEL-COVERAGE: runtime-owner BATTLE.SPELL.SOUNDLESS_AREA
import type {
  BattleActDiscoveryCandidate,
  BattleHole,
  BattleState,
} from "../battle-state-execution.ts";
import {
  battleSubjectIdentityKey,
  type BattleSubject,
} from "../battle-subjects.ts";
import { creatureSpellProcedure } from "../creature-spell-procedure.ts";
import { soundlessAreas } from "./soundless-area.ts";
import {
  soundlessAreaPreventsCast,
  subtleCastSelections,
} from "./soundless-area-spellcasting.ts";
import { SUBTLE_METAMAGIC_EFFECT_KIND } from "./metamagic.ts";
import { spellCastMetamagicPairing } from "./spells-discovery.ts";

type CastSubject = Extract<
  BattleSubject,
  {
    readonly tag:
      | "actionSpell"
      | "bonusActionSpell"
      | "spawnedCompanionTouchSpellProxy";
  }
>;

function isCastSubject(subject: BattleSubject): subject is CastSubject {
  return (
    subject.tag === "actionSpell" ||
    subject.tag === "bonusActionSpell" ||
    subject.tag === "spawnedCompanionTouchSpellProxy"
  );
}

/**
 * The acts a creature inside a soundless area can take. Of its casts that
 * need Subtle Spell there, those that use it stay, each plain cast becomes the
 * same one with it, and the others are left out.
 */
export function actsPossibleInSoundlessAreas(input: {
  readonly state: BattleState;
  readonly candidates: readonly BattleActDiscoveryCandidate[];
  readonly initialHoles: (
    subject: BattleSubject,
  ) => readonly BattleHole[] | null;
}): readonly BattleActDiscoveryCandidate[] {
  const { state, candidates } = input;
  if (soundlessAreas(state).length === 0) return candidates;
  const offered = new Set(
    candidates.map(({ subject }) => battleSubjectIdentityKey(subject)),
  );
  return candidates.flatMap((candidate) => {
    const { subject } = candidate;
    if (!isCastSubject(subject) || !castNeedsSubtleSpell(state, subject)) {
      return [candidate];
    }
    return subtleCastSubjects(state, subject)
      .filter((subtle) => !offered.has(battleSubjectIdentityKey(subtle)))
      .flatMap((subtle) => subtleCastAct(input, subtle));
  });
}

function castNeedsSubtleSpell(
  state: BattleState,
  subject: CastSubject,
): boolean {
  const actor = state.combatants.get(subject.actorId);
  const invocation =
    actor && creatureSpellProcedure(actor, subject.procedureRef);
  return (
    actor !== undefined &&
    invocation !== undefined &&
    (subject.mode.tag === "cast" || subject.mode.tag === "ready") &&
    subject.metamagic?.some(
      ({ effectKind }) => effectKind === SUBTLE_METAMAGIC_EFFECT_KIND,
    ) !== true &&
    soundlessAreaPreventsCast({ state, actor, invocation })
  );
}

/** The plain Magic action cast with Subtle Spell, when the caster can add it. */
function subtleCastSubjects(
  state: BattleState,
  subject: CastSubject,
): readonly CastSubject[] {
  const actor = state.combatants.get(subject.actorId);
  const invocation =
    actor && creatureSpellProcedure(actor, subject.procedureRef);
  return actor === undefined ||
    invocation === undefined ||
    subject.tag !== "actionSpell" ||
    subject.mode.tag !== "cast" ||
    subject.metamagic !== undefined
    ? []
    : subtleCastSelections({ actor, invocation }).map((metamagic) => ({
        ...subject,
        metamagic,
      }));
}

/** The cast with the holes that resolution and spell discovery ask for first. */
function subtleCastAct(
  {
    state,
    initialHoles,
  }: Pick<
    Parameters<typeof actsPossibleInSoundlessAreas>[0],
    "state" | "initialHoles"
  >,
  subject: CastSubject,
): readonly BattleActDiscoveryCandidate[] {
  const holes = initialHoles(subject);
  const casting = spellCastMetamagicPairing(state, subject.actorId);
  return holes === null || casting === null
    ? []
    : [casting.withSpellCastHoles({ subject, initialHoles: holes })];
}

// What a table sends to start a battle of Stat Blocks.

/** A Stat Block's creature, with the choices its Stat Block leaves open. */
export type Monster = {
  readonly combatantId: string;
  readonly statBlockId: string;
  readonly inLair?: boolean;
  readonly size?: string;
};

/** The arguments of `start_battle` for these creatures, the first one first. */
export const battleOfMonsters = (monsters: readonly Monster[]) => ({
  battleId: "battle:monsters",
  initiativeMode: "direct",
  companionAdmissions: [],
  initialCombatants: monsters.map(({ combatantId, ...choices }, index) => ({
    kind: "statBlock",
    combatantId,
    initiative: 20 - index,
    ammunitionStocks: [],
    admissionSource: { kind: "encounterParticipant" },
    ...choices,
  })),
});

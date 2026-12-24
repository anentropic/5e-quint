import type { AvailableBattleAct } from "./index.ts";

/** What two or more of the acts say in the same words. */
export function repeatedActTexts(
  acts: readonly Pick<AvailableBattleAct, "label" | "summary">[],
): readonly string[] {
  const texts = acts.map(({ label, summary }) => `${label}: ${summary}`);
  return texts.filter((text, index) => texts.indexOf(text) !== index);
}

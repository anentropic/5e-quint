import type { CharacterSheetId } from "@dnd/character-sheet-runtime";
import { errorContent } from "./tool-content.ts";

/** The refusal of a Character Session operation that has only a message. */
export function characterSessionOperationInvalid(
  characterId: CharacterSheetId,
  message: string,
) {
  return errorContent("Character session operation failed.", {
    code: "CHARACTER_SESSION_OPERATION_INVALID",
    characterId,
    message,
  });
}

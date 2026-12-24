// An attack played the way a host plays one, in a battle that is saved and
// loaded at each question it asks.
import { Result } from "effect";
import {
  restoreBattleRuntimeContinuation,
  retainBattleRuntimeContinuation,
  settleBattleRuntimeTransaction,
} from "./battle-runtime-transaction.ts";
import {
  type startBattleSessionRight,
  transactionNextAnswerForTest,
} from "./battle-runtime.test-support.ts";
import type {
  BattleFill,
  BattleHole,
  BattleInterruptDecisionHole,
  BattleInterruptProcedureChoice,
  BattleSubject,
} from "./index.ts";

/**
 * Plays an attack through the host transactions, the battle saved and loaded at
 * each question.
 */
export function playedAttack(
  session: ReturnType<typeof startBattleSessionRight>,
  subject: BattleSubject,
  answer: (hole: BattleHole) => BattleFill,
  react: (
    hole: BattleInterruptDecisionHole,
    choice: BattleInterruptProcedureChoice,
  ) => BattleFill = () => {
    throw new Error("Expected no Reaction.");
  },
) {
  type Settle = Parameters<typeof settleBattleRuntimeTransaction>[0];
  let at: Pick<Settle, "session" | "transaction"> = {
    session,
    transaction: null,
  };
  const asked: BattleHole[] = [];
  const settle = (operation: Settle["operation"]) => {
    const result = settleBattleRuntimeTransaction({ ...at, operation });
    if (result.tag === "settled") {
      at = { session: result.session, transaction: null };
    } else if (result.tag === "needsHoles") {
      const waiting = transactionNextAnswerForTest(result);
      at = Result.getOrThrow(
        restoreBattleRuntimeContinuation(
          structuredClone(
            Result.getOrThrow(
              retainBattleRuntimeContinuation(
                waiting.session,
                waiting.transaction,
              ),
            ),
          ),
        ),
      );
    } else {
      throw new Error(`The attack was refused: ${result.tag}.`);
    }
    return result;
  };
  let result = settle({ kind: "ordinarySubject", subject, fills: [] });
  while (result.tag === "needsHoles") {
    const { frontier } = result.resolution.envelope;
    if (frontier.kind === "holes") {
      const [hole] = frontier.holes;
      asked.push(hole);
      result = settle({
        kind: "ordinarySubject",
        subject: frontier.replaySubject,
        fills: [answer(hole)],
      });
      continue;
    }
    if (frontier.kind !== "interruptDecision")
      throw new Error("Expected a question.");
    asked.push(frontier.decisionHole);
    const fill = react(frontier.decisionHole, frontier.choices[0]);
    if (fill.kind !== "interruptDecision")
      throw new Error("Expected the Reaction's answer.");
    result = settle({ kind: "interruptDecision", fill });
  }
  return { session: at.session, after: at.session.state, asked };
}

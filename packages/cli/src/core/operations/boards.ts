/**
 * Board discovery operation (`list_boards`, ticket hftrzxnp930w4be2m9wkwspc).
 *
 * The machine-readable counterpart of the board line `vibeflow status`
 * prints: every board the credential can see, so a client can learn a
 * `boardId` BEFORE it makes a board-scoped call. The endpoint
 * (`GET /api/v0/boards`) is account-scoped by design — membership is the
 * filter, so this read needs NO board scope header and answers on exactly
 * the multi-board accounts where every scoped read answers 422
 * SCOPE_REQUIRED.
 *
 * Read-only and credential-scoped (ADR-0005): the token comes from this
 * project's own resolution; a local project refuses with the same
 * not-authenticated mapping every online read uses (`saasFailure`), never
 * a global credential, never a guessed board.
 */
import { fetchBoards, type SaasBoard } from "../../saas/client.js";
import { saasFailure, saasReadErrorMessage } from "../../saas/failure.js";
import type {
  ListBoardsInputType,
  OperationContext,
  OperationResult,
} from "../operations.js";

export async function listBoards(
  ctx: OperationContext,
  _input: ListBoardsInputType,
): Promise<OperationResult<{ boards: SaasBoard[] }>> {
  const result = await fetchBoards(ctx.projectDir);
  if (!result.ok) {
    const failure = saasFailure(result.error);
    return {
      ok: false,
      error: {
        code: failure.code,
        message: saasReadErrorMessage(result.error),
        retryable: failure.retryable,
        ...(failure.suggestion ? { suggestion: failure.suggestion } : {}),
      },
    };
  }
  return { ok: true, data: { boards: result.data.boards } };
}

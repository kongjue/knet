/**
 * Two-step ticket confirmation helper for gateway control mutations.
 */

export async function withTicketConfirm<TPrepare, TResult>(
  prepare: () => Promise<TPrepare>,
  commit: (prepared: TPrepare) => Promise<TResult>,
  prepared?: TPrepare
): Promise<TResult> {
  const ticket = prepared !== undefined ? prepared : await prepare();
  return commit(ticket);
}

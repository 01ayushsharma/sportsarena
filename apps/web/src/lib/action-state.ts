import type { ErrorCode } from '@arena/shared';

export type ActionState =
  { status: 'idle' } | { status: 'ok' } | { status: 'error'; error: ErrorCode };

export const IDLE: ActionState = { status: 'idle' };

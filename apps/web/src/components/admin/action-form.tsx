'use client';

import type { Messages } from '@arena/shared';
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/components/ui/button';
import { IDLE, type ActionState } from '@/lib/action-state';
import { cn } from '@/lib/utils';

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

/**
 * Admin form bound to a Server Action. Submits without React's automatic reset so
 * input is kept on validation errors; `resetOnSuccess` clears "add new" forms.
 */
export function ActionForm({
  action,
  submitLabel,
  savedLabel,
  errors,
  children,
  className,
  variant = 'primary',
  resetOnSuccess = false,
}: {
  action: Action;
  submitLabel: string;
  savedLabel: string;
  errors: Messages['errors'];
  children?: ReactNode;
  className?: string;
  variant?: 'primary' | 'outline';
  resetOnSuccess?: boolean;
}) {
  const [state, dispatch, pending] = useActionState(action, IDLE);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (resetOnSuccess && state.status === 'ok') formRef.current?.reset();
  }, [state, resetOnSuccess]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className={cn('flex flex-wrap items-end gap-3', className)}
    >
      {children}
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant={variant} disabled={pending}>
          {submitLabel}
        </Button>
        <span aria-live="polite" className="text-sm">
          {state.status === 'error' && (
            <span role="alert" className="text-destructive-text">
              {errors[state.error]}
            </span>
          )}
          {state.status === 'ok' && <span className="text-muted-foreground">{savedLabel}</span>}
        </span>
      </div>
    </form>
  );
}

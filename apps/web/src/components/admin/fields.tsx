import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const control =
  'h-9 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

function Labelled({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('grid gap-1 text-xs font-medium text-muted-foreground', className)}>
      {label}
      {children}
    </label>
  );
}

export function TextField({
  label,
  name,
  defaultValue,
  type = 'text',
  required = true,
  className,
  ...rest
}: {
  label: string;
  name: string;
  defaultValue?: string | number | null;
  type?: 'text' | 'number' | 'time' | 'date';
  required?: boolean;
  className?: string;
  min?: number;
  max?: number;
  step?: number | string;
  inputMode?: 'numeric' | 'decimal';
  lang?: string;
}) {
  return (
    <Labelled label={label} className={className}>
      <input
        name={name}
        type={type}
        defaultValue={defaultValue ?? ''}
        required={required}
        className={cn(control, 'text-foreground')}
        {...rest}
      />
    </Labelled>
  );
}

export function SelectField({
  label,
  name,
  defaultValue,
  options,
  className,
}: {
  label: string;
  name: string;
  defaultValue?: string | number | null;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <Labelled label={label} className={className}>
      <select
        name={name}
        defaultValue={
          defaultValue === null || defaultValue === undefined ? '' : String(defaultValue)
        }
        className={cn(control, 'text-foreground')}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

export function CheckboxField({
  label,
  name,
  defaultChecked,
}: {
  label: string;
  name: string;
  defaultChecked?: boolean;
}) {
  return (
    <label className="flex h-9 items-center gap-2 text-sm">
      <input
        type="checkbox"
        name={name}
        defaultChecked={defaultChecked}
        className="size-4 accent-primary"
      />
      {label}
    </label>
  );
}

export function Hidden({ name, value }: { name: string; value: string | number }) {
  return <input type="hidden" name={name} value={value} />;
}

export function AdminSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4">
      <div className="grid gap-1">
        <h1 className="text-2xl">{title}</h1>
        {hint && <p className="max-w-prose text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-lg border bg-card p-4', className)}>{children}</div>;
}

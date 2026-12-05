import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

// ─────────────── Card ───────────────
export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-2xl border border-ink-900/[0.07] bg-white shadow-soft', className)} {...props} />;
}
export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1 p-5 pb-3 sm:p-6 sm:pb-3', className)} {...props} />;
}
export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('font-sans text-[0.95rem] font-semibold tracking-normal text-ink-900', className)} {...props} />;
}
export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-sm text-ink-400', className)} {...props} />;
}
export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5 pt-0 sm:p-6 sm:pt-0', className)} {...props} />;
}

// ─────────────── Badge ───────────────
const badgeVariants = cva('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'bg-porcelain-200 text-ink-600',
      gold: 'bg-champagne-200 text-champagne-700',
      success: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/15',
      warning: 'bg-amber-50 text-amber-800 ring-1 ring-amber-600/20',
      danger: 'bg-red-50 text-red-800 ring-1 ring-red-600/15',
      info: 'bg-sky-50 text-sky-800 ring-1 ring-sky-600/15',
      mist: 'bg-mist-100 text-mist-700',
      dark: 'bg-white/10 text-champagne-300 ring-1 ring-white/15',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

// ─────────────── Form fields ───────────────
const fieldBase =
  'w-full rounded-xl border border-ink-900/12 bg-white px-4 text-[0.95rem] text-ink-900 shadow-[inset_0_1px_2px_rgb(11_17_28/0.04)] transition placeholder:text-ink-300 focus:border-champagne-500 focus:ring-4 focus:ring-champagne-300/30 focus:outline-none aria-[invalid=true]:border-danger disabled:bg-porcelain-100';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldBase, 'h-12', className)} {...props} />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldBase, 'min-h-28 py-3 leading-relaxed', className)} {...props} />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(fieldBase, 'h-12 appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%278%27%3E%3Cpath d=%27M1 1l5 5 5-5%27 stroke=%27%236b7487%27 stroke-width=%271.5%27 fill=%27none%27/%3E%3C/svg%3E")] bg-[position:right_1rem_center] bg-no-repeat pr-10', className)} {...props} />
));
Select.displayName = 'Select';

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink-700">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink-400">{hint}</p>
      ) : null}
    </div>
  );
}

export function Checkbox({ id, label, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode }) {
  return (
    <label htmlFor={id} className={cn('flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-ink-600', className)}>
      <input id={id} type="checkbox" className="mt-0.5 size-4.5 shrink-0 cursor-pointer rounded border-ink-900/25 accent-champagne-600" {...props} />
      <span>{label}</span>
    </label>
  );
}

// ─────────────── Misc ───────────────
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton rounded-lg', className)} aria-hidden />;
}

export function Separator({ className }: { className?: string }) {
  return <div role="separator" className={cn('h-px w-full bg-ink-900/[0.07]', className)} />;
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-ink-900/10 px-6 py-14 text-center">
      {icon && <div className="text-champagne-500">{icon}</div>}
      <p className="font-display text-xl text-ink-800">{title}</p>
      {description && <p className="max-w-sm text-sm text-ink-400">{description}</p>}
      {action}
    </div>
  );
}

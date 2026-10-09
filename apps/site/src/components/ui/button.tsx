import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium tracking-wide transition-all duration-300 ease-[var(--ease-luxe)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        gold: 'bg-gradient-to-r from-champagne-400 via-champagne-500 to-champagne-600 text-ink-950 shadow-[0_10px_30px_-10px_rgb(184_147_90/0.7)] hover:shadow-[0_14px_40px_-10px_rgb(184_147_90/0.9)] hover:brightness-105',
        ink: 'bg-ink-900 text-porcelain-50 hover:bg-ink-800 shadow-soft',
        outline: 'border border-ink-900/15 bg-transparent text-ink-900 hover:border-ink-900/40 hover:bg-ink-900/[0.03]',
        'outline-light': 'border border-white/25 bg-white/5 text-porcelain-50 backdrop-blur hover:border-champagne-400/70 hover:bg-white/10',
        ghost: 'text-ink-700 hover:bg-ink-900/5',
        soft: 'bg-porcelain-200 text-ink-800 hover:bg-porcelain-300',
        danger: 'bg-danger text-white hover:brightness-110',
        success: 'bg-success text-white hover:brightness-110',
        link: 'h-auto rounded-none p-0 text-champagne-700 underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-9 px-4 text-sm',
        md: 'h-11 px-6 text-sm',
        lg: 'h-13 px-8 text-[0.95rem]',
        icon: 'size-10',
      },
    },
    defaultVariants: { variant: 'ink', size: 'md' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Loader2 className="animate-spin" aria-hidden />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';

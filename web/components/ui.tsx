import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Adapted from the shadcn/ui New York registry (MIT).
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function Icon({ name }: { name: string }) {
  return <svg className="icon" aria-hidden="true"><use href={'/assets/icons.svg#' + name} /></svg>;
}

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground',
        outline: 'border border-border bg-card text-foreground',
        ghost: 'bg-transparent text-foreground',
      },
      size: { default: 'h-9 px-4', icon: 'size-9 px-0', lg: 'h-11 px-5' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export function Button({
  className, variant = 'default', size = 'default', type = 'button', ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button data-slot="button" data-variant={variant} data-size={size} type={type}
    className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section data-slot="card"
    className={cn('flex flex-col rounded-xl border border-border bg-card text-foreground shadow-sm', className)}
    {...props} />;
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input"
    className={cn('flex w-full min-w-0 rounded-md border border-input bg-transparent text-sm', className)}
    {...props} />;
}

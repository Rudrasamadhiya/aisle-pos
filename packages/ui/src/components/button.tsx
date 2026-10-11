"use client";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../lib";

const buttonVariants = cva(
  // 44 px minimum height on every touchable size: the HIG / Material floor.
  "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-fast ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-on hover:bg-primary-hover shadow-[0_1px_0_0_rgb(255_255_255/0.15)_inset]",
        secondary: "bg-raised text-ink border border-border hover:border-ink-faint/50 hover:bg-sunken",
        ghost: "text-ink-muted hover:text-ink hover:bg-raised",
        outline: "border border-border text-ink hover:bg-raised",
        danger: "bg-danger/12 text-danger border border-danger/30 hover:bg-danger/20",
        success: "bg-success text-primary-on hover:brightness-110",
        accent: "bg-accent text-black hover:brightness-110",
      },
      size: {
        sm: "h-9 min-h-[36px] rounded-md px-3 text-sm",
        md: "h-11 min-h-[44px] rounded-md px-4 text-[15px]",
        lg: "h-12 min-h-[48px] rounded-lg px-5 text-base",
        xl: "h-16 min-h-[64px] rounded-lg px-6 text-lg font-semibold",
        icon: "h-11 w-11 min-h-[44px] rounded-md",
        "icon-sm": "h-9 w-9 rounded-md",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, asChild, loading, disabled, children, ...props },
  ref,
) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {children}
        </>
      )}
    </Comp>
  );
});

export { buttonVariants };

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-[background-color,color,opacity] duration-100 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** The one thing to do here: the person's pen. */
        default: "bg-pen text-on-pen hover:bg-pen/88 active:bg-pen/80",
        /** Everything else that is worth a surface. */
        secondary: "bg-press hover:bg-press-more active:bg-press-more",
        /** Written, not framed. */
        link: "text-pen hover:underline hover:underline-offset-4",
        /** The second step of something that cannot be undone. */
        destructive: "text-red hover:bg-red/10",
      },
      size: {
        default: "min-h-11 px-4",
        /** In lists. The hit area reaches 44 px. */
        sm: "min-h-8 px-2.5 before:absolute before:-inset-x-1 before:-inset-y-1.5 before:content-['']",
        icon: "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };

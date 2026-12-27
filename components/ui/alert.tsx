import * as React from "react";

import { cn } from "@/lib/utils";

/** Something that went wrong, or that needs the reader now. The words carry it; red is only for what failed. */
function Alert({ className, variant = "default", ...props }: React.ComponentProps<"div"> & { variant?: "default" | "destructive" }) {
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role="alert"
      className={cn("sheet flex w-full flex-col items-start gap-1 px-5 py-4 text-sm", className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="alert-title" className={cn("font-semibold in-data-[variant=destructive]:text-red", className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="alert-description" className={cn("grid justify-items-start gap-1 text-quiet", className)} {...props} />;
}

export { Alert, AlertTitle, AlertDescription };

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";

import { cn } from "~/lib/utils";

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      className={cn("flex flex-col gap-3", className)}
      data-slot="radio-group"
      {...props}
    />
  );
}

function Radio({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding shadow-xs/5 outline-none transition-shadow before:pointer-events-none before:absolute before:inset-0 before:rounded-full not-data-disabled:not-data-checked:not-aria-invalid:before:shadow-[0_1px_--theme(--color-black/4%)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive/36 focus-visible:aria-invalid:border-destructive/64 focus-visible:aria-invalid:outline-destructive/48 data-disabled:opacity-64 sm:size-4 dark:not-data-checked:bg-input/32 dark:focus-visible:aria-invalid:outline-destructive/24 dark:not-data-disabled:not-data-checked:not-aria-invalid:before:shadow-[0_-1px_--theme(--color-white/6%)] [[data-disabled],[data-checked],[aria-invalid=true]]:shadow-none",
        className,
      )}
      data-slot="radio"
      {...props}
    >
      <RadioPrimitive.Indicator
        className="-inset-px absolute flex size-4.5 items-center justify-center rounded-full before:size-2 before:rounded-full before:bg-primary-foreground data-unchecked:hidden data-checked:bg-primary sm:size-4 sm:before:size-1.5 in-[[data-slot=radio]:focus-visible]:inset-shadow-[0_0_0_3px_var(--background)] in-[[data-slot=radio]:focus-visible]:outline-2 in-[[data-slot=radio]:focus-visible]:outline-solid in-[[data-slot=radio]:focus-visible]:-outline-offset-2 in-[[data-slot=radio]:focus-visible]:outline-inherit forced-colors:forced-color-adjust-none forced-colors:data-checked:bg-[Highlight] forced-colors:before:bg-[HighlightText]"
        data-slot="radio-indicator"
      />
    </RadioPrimitive.Root>
  );
}

/** A radio as large as its text: a title, a line about it, and optionally an icon. */
function RadioCard({
  title,
  detail,
  description,
  icon,
  size = "default",
  ...props
}: Omit<RadioPrimitive.Root.Props, "className" | "children" | "title"> & {
  readonly title: React.ReactNode;
  /** A muted word beside the title, such as the name the rest of the app uses. */
  readonly detail?: React.ReactNode;
  readonly description: React.ReactNode;
  readonly icon?: React.ReactNode;
  readonly size?: "default" | "lg";
}) {
  return (
    <RadioPrimitive.Root
      className={cn(
        "group/radio-card flex w-full cursor-pointer items-start gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-start outline-none transition-[background-color,border-color,box-shadow] not-data-disabled:not-data-checked:hover:bg-muted/50 dark:border-transparent dark:not-data-checked:bg-white/[0.035] dark:not-data-disabled:not-data-checked:hover:bg-accent",
        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-disabled:cursor-default data-disabled:opacity-64",
        "data-checked:border-primary data-checked:ring-2 data-checked:ring-inset data-checked:ring-primary/25 dark:data-checked:border-transparent dark:data-checked:bg-primary/10 dark:data-checked:ring-1 dark:data-checked:ring-primary/70 forced-colors:data-checked:outline-2",
        size === "lg" && "px-4 py-3.5",
      )}
      data-slot="radio-card"
      {...props}
    >
      {icon ? (
        <span
          aria-hidden
          className="mt-0.5 flex shrink-0 text-muted-foreground group-data-checked/radio-card:text-primary [&_svg]:size-4"
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0">
        <span
          className={cn("block font-medium text-foreground text-sm", size === "lg" && "text-base")}
        >
          {title}
          {detail ? (
            <span className="ms-2 font-normal text-muted-foreground text-xs">{detail}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "block text-pretty text-muted-foreground text-xs",
            size === "lg" && "mt-0.5 text-sm",
          )}
        >
          {description}
        </span>
      </span>
    </RadioPrimitive.Root>
  );
}

export { RadioGroup, Radio, Radio as RadioGroupItem, RadioCard };

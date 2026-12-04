import { cn, getInitials } from "@/lib/utils";

export function Avatar({
  name,
  size = "md",
  className,
}: {
  name: string | null | undefined;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const sizes = { sm: "h-7 w-7 text-[11px]", md: "h-9 w-9 text-xs", lg: "h-12 w-12 text-sm" }[size];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand to-brand-2 font-semibold text-brand-ink",
        sizes,
        className,
      )}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}

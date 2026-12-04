import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin", className)} aria-hidden="true" />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-dashed border-line px-6 py-14 text-center",
        className,
      )}
    >
      {icon && <div className="mb-3 rounded-2xl bg-surface-2 p-3 text-muted">{icon}</div>}
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {description && <p className="mt-1.5 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Alert({
  variant = "info",
  title,
  children,
  className,
}: {
  variant?: "info" | "success" | "warning" | "error";
  title?: string;
  children?: ReactNode;
  className?: string;
}) {
  const styles = {
    info: "border-brand/30 bg-brand/10 text-ink",
    success: "border-success/30 bg-success/10 text-ink",
    warning: "border-warning/30 bg-warning/10 text-ink",
    error: "border-danger/30 bg-danger/10 text-ink",
  }[variant];
  const Icon = { info: Info, success: CheckCircle2, warning: AlertCircle, error: AlertCircle }[variant];
  const iconColor = {
    info: "text-brand",
    success: "text-success",
    warning: "text-warning",
    error: "text-danger",
  }[variant];

  return (
    <div className={cn("flex gap-3 rounded-xl border p-3.5 text-sm", styles, className)} role="status">
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", iconColor)} aria-hidden="true" />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && "mt-0.5", "text-muted")}>{children}</div>}
      </div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-surface-2", className)} aria-hidden="true" />;
}

import type { ReactNode } from "react";
import { StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { ResourceCard } from "@/components/resources/resource-card";
import type { ResourceKind } from "@/lib/constants";
import type { ImportantQuestion, Material, Paper } from "@/lib/types";

export function ResourceGrid({
  kind,
  items,
  bookmarks,
}: {
  kind: ResourceKind;
  items: (Material | Paper | ImportantQuestion)[];
  bookmarks?: Set<string>;
}) {
  return (
    <StaggerGroup className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => (
        <StaggerItem key={item.id} className="h-full">
          <ResourceCard kind={kind} resource={item} bookmarked={bookmarks?.has(item.id) ?? false} />
        </StaggerItem>
      ))}
    </StaggerGroup>
  );
}

export function LibraryShell({
  filters,
  total,
  children,
  footer,
}: {
  filters: ReactNode;
  total: number;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="container-page grid gap-8 py-8 lg:grid-cols-[290px_1fr] lg:py-10">
      <aside aria-label="Filters">{filters}</aside>
      <section>
        <p className="mb-4 text-sm text-muted" aria-live="polite">
          {total === 1 ? "1 resource" : `${total.toLocaleString()} resources`}
        </p>
        {children}
        {footer}
      </section>
    </div>
  );
}

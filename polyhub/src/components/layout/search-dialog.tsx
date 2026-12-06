"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, FileQuestion, HelpCircle, Loader2, Megaphone, Search, Star, Video, X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { REVISION_SCHEMES, parseRevisionScheme, revisionBadgeLabel, type RevisionScheme } from "@/lib/revisions";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type SearchResult = {
  kind: string;
  id: string;
  title: string;
  subtitle: string | null;
  subject_code: string | null;
  semester_number: number | null;
  branch_name: string | null;
  url: string;
  revision?: string | null;
};

const KIND_META: Record<string, { label: string; icon: typeof BookOpen }> = {
  material: { label: "Study material", icon: BookOpen },
  paper: { label: "Question paper", icon: FileQuestion },
  important_question: { label: "Important questions", icon: Star },
  video: { label: "Video", icon: Video },
  notification: { label: "Notification", icon: Megaphone },
  doubt: { label: "Doubt", icon: HelpCircle },
};

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const supabase = createClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState<RevisionScheme | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || query.trim().length < 2) return;
    let cancelled = false;
    const q = query.trim();
    const timer = window.setTimeout(async () => {
      const { data } = await supabase.rpc("global_search", { p_query: q, p_limit: 24 });
      if (!cancelled) {
        setResults((data ?? []) as SearchResult[]);
        setLoading(false);
      }
    }, 260);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, open, supabase]);

  const close = () => {
    setQuery("");
    setResults([]);
    setLoading(false);
    onClose();
  };

  const visibleResults = revision
    ? results.filter((r) => (parseRevisionScheme(r.revision) ?? "2021") === revision)
    : results;

  const changeQuery = (value: string) => {
    setQuery(value);
    setResults([]);
    setLoading(value.trim().length >= 2);
  };

  const go = (url: string) => {
    close();
    router.push(url);
  };

  return (
    <Modal open={open} onClose={close} title="Search PolyHub" description="Materials, papers, videos, notifications and doubts" size="lg">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          placeholder="Search by title, topic or subject code (e.g. 3132)…"
          className="field pl-10 pr-10"
          aria-label="Search query"
        />
        {loading && <Loader2 className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 animate-spin text-muted" />}
        {!loading && query && (
          <button
            type="button"
            onClick={() => changeQuery("")}
            className="absolute top-1/2 right-3 -translate-y-1/2 rounded-md p-1 text-muted hover:text-ink"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by revision">
        <button
          type="button"
          onClick={() => setRevision(null)}
          className={cn(
            "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
            revision === null ? "border-brand/40 bg-brand/10 text-brand" : "border-line text-muted hover:text-ink",
          )}
        >
          All revisions
        </button>
        {REVISION_SCHEMES.map((rev) => (
          <button
            key={rev}
            type="button"
            onClick={() => setRevision(revision === rev ? null : rev)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
              revision === rev ? "border-brand/40 bg-brand/10 text-brand" : "border-line text-muted hover:text-ink",
            )}
          >
            {revisionBadgeLabel(rev)}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {query.trim().length < 2 ? (
          <p className="py-8 text-center text-sm text-muted">Type at least two characters to search.</p>
        ) : !loading && visibleResults.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No results for “{query.trim()}”.</p>
        ) : (
          <ul className="divide-y divide-line">
            {visibleResults.map((result) => {
              const meta = KIND_META[result.kind] ?? KIND_META.material;
              const Icon = meta.icon;
              return (
                <li key={`${result.kind}-${result.id}`}>
                  <button
                    type="button"
                    onClick={() => go(result.url)}
                    className={cn("flex w-full items-start gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-surface-2")}
                  >
                    <span className="mt-0.5 rounded-lg bg-surface-2 p-2 text-brand">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{result.title}</span>
                        {revisionBadgeLabel(result.revision) && (
                          <span className="shrink-0 rounded-full border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            {revisionBadgeLabel(result.revision)}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted">
                        {meta.label}
                        {result.subject_code ? ` · ${result.subject_code}` : ""}
                        {result.semester_number ? ` · Semester ${result.semester_number}` : ""}
                        {result.branch_name ? ` · ${result.branch_name}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}

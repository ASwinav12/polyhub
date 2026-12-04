"use client";

import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="container-page flex min-h-[60vh] flex-col items-center justify-center py-20 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10 text-danger">
        <AlertCircle className="h-6 w-6" />
      </span>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink sm:text-3xl">Something went wrong</h1>
      <p className="mt-3 max-w-md text-muted">
        The page could not be loaded. Your data was not affected. Try again, or go back to the library.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <Button onClick={() => reset()}>Try again</Button>
        <Link href="/materials" className={buttonClasses({ variant: "secondary" })}>
          Browse materials
        </Link>
      </div>
    </div>
  );
}

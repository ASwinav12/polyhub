import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="container-page flex min-h-[60vh] flex-col items-center justify-center py-20 text-center">
      <p className="font-mono text-sm text-brand">404</p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight text-ink sm:text-4xl">This page does not exist</h1>
      <p className="mt-3 max-w-md text-muted">
        The link may be outdated, or the resource may have been removed by a moderator.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <Link href="/" className={buttonClasses()}>
          Go home
        </Link>
        <Link href="/materials" className={buttonClasses({ variant: "secondary" })}>
          Browse materials
        </Link>
      </div>
    </div>
  );
}

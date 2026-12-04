const SCRIPT = "document.documentElement.classList.add('motion-ready')";

/**
 * Runs before the body is painted. `.motion-ready` lets globals.css start
 * reveal elements at opacity 0 only when scripts are enabled, so a page that
 * never loads its client bundle still shows all of its content.
 */
export function MotionBootstrap() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}

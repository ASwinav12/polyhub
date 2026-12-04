"use client";

/**
 * Docker-inspired motion primitives.
 *
 * Rules every component in this file follows:
 * - Only `transform` and `opacity` are animated, so everything stays on the
 *   compositor. Border and shadow polish is left to short CSS transitions.
 * - Nothing is ever hidden by the server-rendered HTML. Elements that fade in
 *   start at `opacity: 0` only when `MotionBootstrap` has flagged the document
 *   as script-enabled (`.motion-ready`), and hero content never fades at all.
 * - `MotionConfig reducedMotion="user"` turns transform animations into
 *   instant state changes; the stylesheet settles `[data-reveal]`,
 *   `[data-motion]` and `[data-parallax]` elements for reduced-motion users.
 */

import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  useRef,
  type CSSProperties,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import Link from "next/link";
import { MotionConfig, motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Quick, precise ease-out shared by every entrance. */
export const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Hover and tap feedback stays short so the interface feels immediate. */
const INTERACTION = { duration: 0.18, ease: EASE } as const;

const MotionLink = motion.create(Link);

/* -------------------------------------------------------------------------- */
/* Global                                                                     */
/* -------------------------------------------------------------------------- */

/** Wraps the app in the shared motion configuration and adds the scroll indicator. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <ScrollProgressBar />
      {children}
    </MotionConfig>
  );
}

/* -------------------------------------------------------------------------- */
/* Scroll                                                                     */
/* -------------------------------------------------------------------------- */

/** Thin reading-progress line pinned to the top of the viewport. */
export function ScrollProgressBar({ className }: { className?: string }) {
  const { scrollYProgress } = useScroll();
  const reduceMotion = useReducedMotion();
  const smoothed = useSpring(scrollYProgress, { stiffness: 200, damping: 32, restDelta: 0.001 });

  return (
    <motion.div
      aria-hidden="true"
      data-scroll-progress
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 origin-left bg-gradient-to-r from-brand to-brand-2",
        className,
      )}
      style={{ scaleX: reduceMotion ? scrollYProgress : smoothed }}
    />
  );
}

/**
 * Motion props for content that must be readable from the first paint, such as
 * hero copy, primary calls to action and page headers. Only the transform
 * moves: opacity is 1 in the server-rendered HTML and stays there.
 */
export function mountSlide({ delay = 0, y = 12, duration = 0.5 }: { delay?: number; y?: number; duration?: number } = {}) {
  return {
    "data-motion": true,
    initial: { y },
    animate: { y: 0 },
    transition: { duration, delay, ease: EASE },
  } as const;
}

/** Fades and lifts content into view the first time any part of it is visible. */
export function ScrollReveal({
  children,
  className,
  delay = 0,
  y = 20,
  duration = 0.5,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  /** Vertical slide distance in pixels (16–24 reads as crisp). */
  y?: number;
  duration?: number;
}) {
  return (
    <motion.div
      className={className}
      data-reveal
      initial={{ y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: "some" }}
      transition={{ duration, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

const StaggerContext = createContext({ columns: 3, stagger: 0.06 });

/**
 * Container for `StaggerItem`s. Each item reveals when it reaches the
 * viewport, so long lists animate a row at a time instead of all at once.
 * Items that appear together are offset by their position in the row.
 */
export function StaggerGroup({
  children,
  className,
  columns = 3,
  stagger = 0.06,
}: {
  children: ReactNode;
  className?: string;
  /** Items per row on the widest layout. Use 1 for stacked lists. */
  columns?: number;
  /** Seconds between neighbouring items in a row. */
  stagger?: number;
}) {
  const value = useMemo(() => ({ columns: Math.max(1, columns), stagger }), [columns, stagger]);

  return (
    <StaggerContext.Provider value={value}>
      <div className={className}>
        {Children.map(children, (child, index) =>
          isValidElement<{ index?: number }>(child) && child.type === StaggerItem ? cloneElement(child, { index }) : child,
        )}
      </div>
    </StaggerContext.Provider>
  );
}

/** Direct child of `StaggerGroup`. Reveals on first entering the viewport, offset by its column. */
export function StaggerItem({
  children,
  className,
  y = 18,
  index = 0,
}: {
  children: ReactNode;
  className?: string;
  y?: number;
  /** Set by `StaggerGroup`; pass it yourself only outside a group. */
  index?: number;
}) {
  const { columns, stagger } = useContext(StaggerContext);

  return (
    <motion.div
      className={className}
      data-reveal
      initial={{ y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: "some" }}
      transition={{ duration: 0.45, delay: (index % columns) * stagger, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

type ParallaxOffset = "start end" | "end start" | "start start" | "end start";

/**
 * Decorative layer that drifts against the scroll for a little depth. It is
 * hidden from assistive technology and settles to rest for reduced motion.
 * Pass `target` to track a section instead of the accent's own box.
 */
export function ParallaxAccent({
  children,
  className,
  style,
  distance = 40,
  target,
  offset = ["start end", "end start"],
}: {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Pixels travelled between the start and the end of the scroll range. */
  distance?: number;
  target?: RefObject<HTMLElement | null>;
  offset?: [ParallaxOffset, ParallaxOffset];
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: target ?? ownRef, offset });
  const y = useTransform(scrollYProgress, [0, 1], [distance, -distance]);

  return (
    <motion.div ref={ownRef} aria-hidden="true" data-parallax className={cn("pointer-events-none", className)} style={{ y, ...style }}>
      {children}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* Interaction                                                                */
/* -------------------------------------------------------------------------- */

const CARD_SURFACE =
  "rounded-2xl border border-line bg-surface transition-[border-color,box-shadow,background-color] duration-200 hover:border-line-strong hover:shadow-lg hover:shadow-brand/5";

/**
 * Card surface with a small hover lift and crisp press feedback. With `href`
 * the whole card becomes a link, so do not nest other links or buttons in it.
 */
export function InteractiveCard({
  children,
  className,
  href,
  lift = 2,
  press,
}: {
  children: ReactNode;
  className?: string;
  href?: string;
  /** Pixels the card rises on hover. */
  lift?: number;
  /** Scale while pressed; 1 turns the press feedback off. Links press by default. */
  press?: number;
}) {
  const reduceMotion = useReducedMotion();
  const pressScale = press ?? (href ? 0.985 : 1);
  const pressable = pressScale !== 1;
  const interaction = {
    whileHover: reduceMotion ? undefined : { y: -lift },
    whileTap: reduceMotion || !pressable ? undefined : { scale: pressScale },
    transition: INTERACTION,
  };
  // Framer Motion adds `tabIndex={0}` by itself when `whileTap` is set and no
  // `tabIndex` is given. Because the tap feedback is switched off for
  // reduced-motion users, the server (which cannot see that preference) would
  // render `tabindex="0"` and the client would not, which React reports as a
  // hydration mismatch. Passing it explicitly keeps both renders identical.
  const tabIndex = pressable ? 0 : undefined;
  const classes = cn(CARD_SURFACE, className);

  if (href) {
    return (
      <MotionLink href={href} className={classes} tabIndex={tabIndex} {...interaction}>
        {children}
      </MotionLink>
    );
  }

  return (
    <motion.div className={classes} tabIndex={tabIndex} {...interaction}>
      {children}
    </motion.div>
  );
}

export type MotionButtonProps = {
  children: ReactNode;
  className?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Renders a link styled as a button. */
  href?: string;
  /** Passed to `next/link` when `href` is set. */
  prefetch?: boolean;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  "aria-label"?: string;
};

/** Button or link styled as a button, with the same hover lift and tap feedback. */
export function MotionButton({
  children,
  className,
  variant,
  size,
  href,
  prefetch,
  type = "button",
  disabled,
  onClick,
  "aria-label": ariaLabel,
}: MotionButtonProps) {
  const reduceMotion = useReducedMotion();
  const interaction = {
    whileHover: reduceMotion ? undefined : { y: -1 },
    whileTap: reduceMotion ? undefined : { scale: 0.97 },
    transition: INTERACTION,
  };
  // `transition-colors` replaces the button's `transition-all` so CSS never
  // animates the transform that Framer Motion owns.
  const classes = buttonClasses({ variant, size, className: cn("transition-colors", className) });
  // See `InteractiveCard`: stated explicitly so the server and the client
  // render the same `tabindex` whether or not tap feedback is active.
  const tabIndex = 0;

  if (href) {
    return (
      <MotionLink href={href} prefetch={prefetch} className={classes} tabIndex={tabIndex} {...interaction}>
        {children}
      </MotionLink>
    );
  }

  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      className={classes}
      tabIndex={tabIndex}
      {...interaction}
    >
      {children}
    </motion.button>
  );
}

/* -------------------------------------------------------------------------- */
/* Composition                                                                */
/* -------------------------------------------------------------------------- */

/** Section title block that reveals with its section. */
export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "left",
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  align?: "left" | "center";
  className?: string;
}) {
  return (
    <ScrollReveal className={className}>
      <div className={cn("max-w-2xl", align === "center" && "mx-auto text-center")}>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 className="mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl lg:text-4xl">{title}</h2>
        {description && <p className="mt-3 text-base leading-relaxed text-muted">{description}</p>}
      </div>
    </ScrollReveal>
  );
}

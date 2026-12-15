import { motion } from "framer-motion";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import type { ReactNode } from "react";

/** Glass card with a subtle lift on hover (PRD 10). */
export function GlassCard({
  children,
  className = "",
  strong = false,
  hover = true,
  as = "section",
}: {
  children: ReactNode;
  className?: string;
  strong?: boolean;
  hover?: boolean;
  as?: "section" | "div";
}) {
  const Cls = as;
  const reduced = usePrefersReducedMotion();
  return (
    <Cls className={`${strong ? "glass-strong" : "glass"} ${hover && !reduced ? "card-hover" : ""} ${className}`}>
      {children}
    </Cls>
  );
}

/** One-shot scroll reveal: fade + short shift, triggered once (PRD 10). */
export function Reveal({ children, className = "", delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const reduced = usePrefersReducedMotion();
  if (reduced) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.45, ease: "easeOut", delay }}
    >
      {children}
    </motion.div>
  );
}

export function SectionTitle({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-[22px]">{children}</h2>
      {sub && <p className="text-soft m-0 mt-0.5 text-sm">{sub}</p>}
    </div>
  );
}

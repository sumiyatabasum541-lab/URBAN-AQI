import { useStore } from "@/store/store";

/** Visible "Pause background" toggle (PRD 8.2). */
export default function PauseBackgroundButton({ className = "" }: { className?: string }) {
  const bgPaused = useStore((s) => s.bgPaused);
  const setBgPaused = useStore((s) => s.setBgPaused);
  return (
    <button
      className={`btn-ghost ${className}`}
      onClick={() => setBgPaused(!bgPaused)}
      aria-pressed={bgPaused}
    >
      {bgPaused ? "Play background" : "Pause background"}
    </button>
  );
}

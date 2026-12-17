import { useEffect, useState } from "react";

const motionQuery = "(prefers-reduced-motion: reduce)";

export function useLandingReducedMotion() {
  const [reduced, setReduced] = useState(() => globalThis.matchMedia?.(motionQuery).matches ?? false);
  useEffect(() => {
    const query = globalThis.matchMedia?.(motionQuery);
    if (!query) return;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

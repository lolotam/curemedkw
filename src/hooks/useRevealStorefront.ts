import { useLayoutEffect } from "react";

export function useRevealStorefront(ready: boolean) {
  useLayoutEffect(() => {
    if (!ready) return;
    const preview = document.getElementById("store-preview");
    if (!preview) return;
    // Swap both views in the same paint, after the route has committed its content.
    document.getElementById("root")!.hidden = false;
    preview.remove();
    document.documentElement.classList.remove("store-starting");
  }, [ready]);
}

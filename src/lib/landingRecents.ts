const recentKey = "curemed.recent-products";

export function readLandingRecents(): string[] {
  try {
    const entries: unknown = JSON.parse(sessionStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(entries) ? entries.filter((entry): entry is string => typeof entry === "string").slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function rememberLandingProduct(productId: string) {
  try {
    sessionStorage.setItem(recentKey, JSON.stringify([productId, ...readLandingRecents().filter((id) => id !== productId)].slice(0, 12)));
  } catch {
    // Browsing remains available when storage is disabled.
  }
}

export function clearLandingRecents() {
  try {
    sessionStorage.removeItem(recentKey);
  } catch {
    // The displayed history can still be cleared.
  }
}

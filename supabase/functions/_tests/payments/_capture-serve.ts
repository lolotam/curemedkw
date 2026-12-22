// Must be imported BEFORE any edge entrypoint in Deno tests so static imports
// register their handlers into this registry without needing --allow-read.
type CapturedHandler = (req: Request) => Promise<Response>;

const registry: CapturedHandler[] = [];
const origServe = Deno.serve;

(Deno as unknown as { serve: (h: CapturedHandler) => unknown }).serve = (h: CapturedHandler) => {
  registry.push(h);
  return { finished: Promise.resolve(), shutdown: () => Promise.resolve() };
};

export function capturedHandlers(): CapturedHandler[] {
  return registry;
}

export function restoreServe() {
  (Deno as unknown as { serve: typeof origServe }).serve = origServe;
}

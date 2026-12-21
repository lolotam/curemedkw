import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { installSandboxHooks } from "../../../../scripts/shipa-sandbox-webhooks.ts";
const key = "sandbox-test";
const secret: string = crypto.randomUUID();
const callback =
  "https://shipa-sandbox.curemedkw.com/functions/v1/shipa-webhook";
function harness(fault?: string) {
  const hooks: Record<string, unknown>[] = [];
  let changes = 0;
  const send = (url: string, init: RequestInit) => {
    assertEquals(init.redirect, "error");
    if (url === callback) {
      const valid = new Headers(init.headers).get("x-secret") === secret;
      if (fault === "gateway") return Response.json({ ok: true });
      return Response.json({ ok: valid }, { status: valid ? 200 : 401 });
    }
    assertEquals(
      url,
      "https://sandbox-api.shipadelivery.com/v2/webhooks?apikey=" + key,
    );
    if (init.method === "GET") return Response.json(hooks);
    assertEquals(init.method, "POST");
    changes++;
    const body = JSON.parse(String(init.body));
    assertEquals(body.headers, { "X-Secret": secret });
    assertEquals(body.url, callback);
    const row = { ...body, objectId: crypto.randomUUID() };
    hooks.push(row);
    if (fault === "lost") throw Error("response lost");
    return Response.json(row);
  };
  return {
    hooks,
    changes: () => changes,
    run: (apply: boolean) =>
      installSandboxHooks(
        key,
        secret,
        apply,
        (url, init) => Promise.resolve(send(url, init)),
      ),
  };
}
Deno.test("registration checks existing hooks and validates gateway before installing only missing events", async () => {
  const h = harness();
  assertEquals((await h.run(false)).missing.length, 9);
  assertEquals(h.changes(), 0);
  assertEquals((await h.run(true)).installed, 9);
  assertEquals((await h.run(true)).installed, 9);
  assertEquals(h.changes(), 9);
  h.hooks[0].headers = { "X-Secret": "different" };
  await assertRejects(() => h.run(true));
  assertEquals(h.changes(), 9);
});
Deno.test("registration refuses wrong gateway and never retries a timed-out POST", async () => {
  const blocked = harness("gateway");
  await assertRejects(() => blocked.run(true));
  assertEquals(blocked.changes(), 0);
  const lost = harness("lost");
  await assertRejects(() => lost.run(true));
  assertEquals(lost.changes(), 1);
  assertEquals((await lost.run(false)).missing.length, 8);
});

import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { installSandboxHooks } from "../../../../scripts/shipa-sandbox-webhooks.ts";
const key = "sandbox-test";
const secret: string = crypto.randomUUID();
const callback =
  "https://shipa-sandbox.curemedkw.com/functions/v1/shipa-webhook";
function harness(fault?: string) {
  const hooks: Record<string, unknown>[] = [];
  const journal: { phase: string; event: string; objectId?: string }[] = [];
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
    if (init.method === "GET") {
      return Response.json(hooks.map((h) => {
        if (fault === "omitted") return { ...h, headers: undefined };
        if (fault === "masked") return { ...h, headers: { "X-Secret": "***" } };
        if (fault === "replaced") {
          return { ...h, objectId: crypto.randomUUID() };
        }
        return h;
      }));
    }
    assertEquals(init.method, "POST");
    changes++;
    const body = JSON.parse(String(init.body));
    assertEquals(journal.at(-1), { phase: "planned", event: body.event });
    assertEquals(body.headers, { "X-Secret": secret });
    assertEquals(body.url, callback);
    const row = { ...body, objectId: crypto.randomUUID() };
    hooks.push(row);
    if (fault === "lost" && changes === 1) throw Error("response lost");
    return Response.json(row);
  };
  return {
    hooks,
    journal,
    changes: () => changes,
    run: (apply: boolean) =>
      installSandboxHooks(
        key,
        secret,
        apply,
        (url, init) => Promise.resolve(send(url, init)),
        (receipt) => {
          if (fault === "disk") throw Error("disk unavailable");
          journal.push(receipt);
        },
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
  assertEquals(h.journal.length, 18);
  assertEquals(
    h.journal.filter((r) => r.phase === "created").map((r) => r.objectId),
    h.hooks.map((r) => r.objectId),
  );
  assertEquals(JSON.stringify(h.journal).includes(secret), false);
  assertEquals(JSON.stringify(h.journal).includes(key), false);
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
  assertEquals(lost.journal, [{
    phase: "planned",
    event: String(lost.hooks[0].event),
  }]);
  assertEquals((await lost.run(false)).missing.length, 8);
  await lost.run(true);
  assertEquals(lost.changes(), 9);
  assertEquals(lost.journal.filter((r) => r.phase === "created").length, 8);
});
Deno.test("missing or masked headers report incomplete verification and prevent further writes", async () => {
  for (const fault of ["omitted", "masked"]) {
    const h = harness(fault);
    const installed = await h.run(true);
    assertEquals(installed.unverified.length, 9);
    assertEquals((await h.run(false)).unverified.length, 9);
    await assertRejects(() => h.run(true));
    assertEquals(h.changes(), 9);
  }
});
Deno.test("registration requires a writable journal and stable created object IDs", async () => {
  const disk = harness("disk");
  await assertRejects(() => disk.run(true));
  assertEquals(disk.changes(), 0);
  await assertRejects(
    () =>
      installSandboxHooks(key, secret, true, () => {
        throw Error("unexpected network");
      }),
    Error,
    "invalid_configuration",
  );
  const swapped = harness("replaced");
  await assertRejects(
    () => swapped.run(true),
    Error,
    "registration_identity_changed",
  );
  assertEquals(swapped.journal.length, 18);
});

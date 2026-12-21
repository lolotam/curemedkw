import { assertEquals } from "jsr:@std/assert@1.0.19";
import { createShipaWebhookHandler } from "../../shipa-webhook/handler.ts";

const secret: string = crypto.randomUUID();
const actorId = crypto.randomUUID();
const base = {
  shipaRef: "SB-fixture",
  customerRef: "cm-fixture",
  date: "2023-12-21T07:00:00.000Z",
  event: "order.return.completed",
  storyStatusId: "26",
  status: "DELIVERED",
  storyStatusText: "not retained",
};
function setup(environment = "sandbox", ok: unknown = true) {
  const calls: unknown[] = [];
  const handler = createShipaWebhookHandler({
    actorId,
    secret,
    environment,
    record(args) {
      calls.push(args);
      return Promise.resolve(ok);
    },
  });
  return {
    calls,
    send: (body: unknown = base, key = secret, method = "POST") =>
      handler(
        new Request("https://example.test", {
          method,
          headers: { "X-Secret": key, "Content-Type": "application/json" },
          body: method === "GET"
            ? undefined
            : typeof body === "string"
            ? body
            : JSON.stringify(body),
        }),
      ),
  };
}
Deno.test("Sandbox callback authenticates before storage and refuses malformed or contradictory notifications", async () => {
  const { calls, send } = setup();
  assertEquals((await send(base, secret, "GET")).status, 405);
  for (const key of ["", secret + "x"]) {
    assertEquals((await send(base, key)).status, 401);
  }
  for (
    const invalid of [
      null,
      [],
      "x".repeat(17000),
      "{",
      '{"event":1,"ev\\u0065nt":2}',
      JSON.stringify(base).replace("{", '{"event":"order.cancelled",'),
      { ...base, event: "order.created" },
      { ...base, storyStatusId: "19" },
      { ...base, storyStatusId: "26x" },
      { ...base, date: "2026-02-31T10:00:00.000Z" },
      { ...base, shipaRef: ".." },
      { ...base, customerRef: null },
    ]
  ) {
    assertEquals((await send(invalid)).status, 400);
  }
  assertEquals(calls, []);
  const live = setup("live");
  assertEquals((await live.send()).status, 503);
  assertEquals(live.calls, []);
});
Deno.test("preserves sub-millisecond timestamps and rejects events far in the future", async () => {
  const { calls, send } = setup();
  const date = "2023-12-21T07:00:00.000123Z";
  assertEquals((await send({ ...base, date })).status, 200);
  assertEquals((calls[0] as { _at: string })._at, date);
  assertEquals(
    (await send({
      ...base,
      date: new Date(Date.now() + 600_000).toISOString(),
    })).status,
    400,
  );
  assertEquals(calls.length, 1);
});

Deno.test("nine standard events, including both failed attempt variants, forward only stable fields", async () => {
  for (
    const [suffix, code] of [
      ["pickup.initiated", 5],
      ["pickup.completed", 11],
      ["pickup.failed", 8],
      ["pickup.failed", 81],
      ["dropoff.initiated", 16],
      ["dropoff.completed", 19],
      ["dropoff.failed", 20],
      ["dropoff.failed", 82],
      ["return.initiated", 23],
      ["return.completed", 26],
      ["cancelled", 10],
    ] as const
  ) {
    const { calls, send } = setup();
    const event = "order." + suffix;
    for (const id of [code, String(code)]) {
      const res = await send({
        ...base,
        event,
        storyStatusId: id,
        cancelReasonText: "private",
      });
      assertEquals(res.status, 200);
      assertEquals(calls.at(-1), {
        _actor_id: actorId,
        _customer_ref: base.customerRef,
        _shipa_ref: base.shipaRef,
        _event: event,
        _code: code,
        _at: base.date,
      });
    }
  }
});
Deno.test("replays and unmatched shipments are acknowledged without disclosing existence, storage errors retry", async () => {
  const a = await setup().send(), b = await setup("sandbox", false).send();
  assertEquals(b.status, 200);
  assertEquals(await a.text(), await b.text());
  assertEquals((await setup("sandbox", null).send()).status, 503);
  const fail = createShipaWebhookHandler({
    actorId,
    secret,
    environment: "sandbox",
    record() {
      throw new Error("private");
    },
  });
  const res = await fail(
    new Request("https://example.test", {
      method: "POST",
      headers: { "X-Secret": secret, "Content-Type": "application/json" },
      body: JSON.stringify(base),
    }),
  );
  assertEquals(res.status, 503);
  assertEquals((await res.text()).includes("private"), false);
});

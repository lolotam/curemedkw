import { parseShipaOrderDetail } from "../../_shared/shipa-responses.ts";

Deno.test("Kuwait numeric story IDs normalize without relaxing other fields", () => {
  for (const storyStatusId of [4, "4", "04"]) {
    const parsed = parseShipaOrderDetail({ storyStatusId });
    if (!parsed.ok || parsed.value.storyStatusId !== 4) throw Error("ID lost");
  }
  for (const storyStatusId of ["", " 4", "4x", "1e3", -1, 1.1, "9007199254740992", false]) {
    if (parseShipaOrderDetail({ storyStatusId }).ok) throw Error("invalid ID");
  }
  if (parseShipaOrderDetail({ storyStatusId: "4", chargeableWeight: "1" }).ok) {
    throw Error("unexpected numeric coercion");
  }
});

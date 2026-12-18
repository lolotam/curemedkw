import { https, record } from "../curemed-higgsfield/provider.ts";
import { type Params, Refusal } from "./models.ts";

const base = "https://api.atlascloud.ai/api/v1/model";
const predictionId = /^[A-Za-z0-9_:-][A-Za-z0-9._:-]{0,127}$/;

export function outputUrl(value: unknown, hosts: string[]) {
  const url = typeof value === "string" && value.length <= 8192 ? https(value) : null;
  return url && hosts.includes(url.hostname) && !url.href.includes("#") ? url : null;
}

export function atlas(fetcher: typeof fetch, key: string, hosts: string[]) {
  async function request(path: string, payload?: Record<string, unknown>) {
    const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    const response = await fetcher(base + path, {
      method: payload ? "POST" : "GET",
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Atlas request failed");
    }
    const envelope = record(await response.json());
    return record(envelope.data ?? envelope);
  }

  return {
    async submit(params: Params) {
      const data = await request("/generateImage", {
        model: params.model,
        prompt: params.prompt,
        ...params.settings,
        ...(params.references.length ? { images: params.references } : {}),
        enable_sync_mode: false,
        enable_base64_output: false,
      });
      if (typeof data.id !== "string" || !predictionId.test(data.id)) {
        throw new Error("Atlas returned no prediction ID");
      }
      return data.id;
    },
    async poll(id: string) {
      if (!predictionId.test(id)) throw new Error("Invalid Atlas prediction ID");
      const data = await request("/prediction/" + encodeURIComponent(id));
      if (data.id !== id) throw new Error("Atlas returned a different prediction");
      if (data.status === "error" || data.status === "failed" || data.status === "timeout" ||
        data.status === "canceled" || data.status === "cancelled") {
        return { status: "failed", outputs: [] };
      }
      if (data.status !== "completed" && data.status !== "succeeded" && data.status !== "success") {
        return { status: "running", outputs: [] };
      }
      if (!Array.isArray(data.outputs) || !data.outputs.length) return { status: "failed", outputs: [] };
      const outputs = data.outputs.map((value) => outputUrl(value, hosts)?.href);
      if (outputs.some((url) => !url)) return { status: "failed", outputs: [] };
      return { status: "succeeded", outputs: [...new Set(outputs as string[])] };
    },
  };
}

const maxBytes = 50 * 1024 * 1024;
const signatures: Record<string, number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff],
};

export async function downloadImage(fetcher: typeof fetch, url: URL, headers: Record<string, string>) {
  const result = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(25_000) });
  const mime = (result.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  const signature = signatures[mime];
  if (!result.ok || !result.body || !Object.hasOwn(signatures, mime) ||
    Number(result.headers.get("Content-Length")) > maxBytes) {
    await result.body?.cancel();
    throw new Refusal("invalid_output");
  }

  const reader = result.body.getReader();
  let first = new Uint8Array(0);
  let extra = new Uint8Array(0);
  try {
    first = new Uint8Array(signature.length);
    let offset = 0;
    while (offset < first.length) {
      const { value, done } = await reader.read();
      if (done || value.byteLength > maxBytes) throw new Refusal("invalid_output");
      const length = Math.min(first.length - offset, value.byteLength);
      first.set(value.subarray(0, length), offset);
      offset += length;
      extra = value.subarray(length);
    }
    if (!signature.every((byte, index) => first[index] === byte)) throw new Refusal("invalid_output");
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  let size = first.byteLength + extra.byteLength;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first);
      if (extra.length) controller.enqueue(extra);
    },
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        controller.error(new Error("Image too large"));
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Response(stream, { headers: {
    ...headers,
    "Content-Type": "application/octet-stream",
    "X-Image-Type": mime,
    "Access-Control-Expose-Headers": "X-Image-Type",
  } });
}

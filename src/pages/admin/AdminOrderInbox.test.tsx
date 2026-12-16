import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxDetail, InboxThread, MailDraft } from "@/lib/orderInbox";
import AdminOrderInbox from "./AdminOrderInbox";

const { invoke, channel, removeChannel, on, subscribe } = vi.hoisted(() => {
  const on = vi.fn().mockReturnThis();
  const subscribe = vi.fn().mockReturnThis();
  return { invoke: vi.fn(), channel: vi.fn(() => ({ on, subscribe })), removeChannel: vi.fn(), on, subscribe };
});
vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { functions: { invoke }, channel, removeChannel },
}));

const date = "2026-12-16T10:00:00Z";
const first: InboxThread = {
  id: "one", order_number: "100", customer_name: "Nour", email: "n***@example.test",
  subject: "First order", updated_at: date, unread: true, status: "received", last_id: "m-one",
  message_ids: ["m-one", "old-one"],
};
const second: InboxThread = {
  ...first, id: "two", order_number: null, subject: "General question", unread: false, last_id: "m-two", message_ids: ["m-two"],
};
const held: InboxThread = {
  ...first, id: "held", order_number: null, unread: false, status: "held", subject: "Unverified email", message_ids: ["m-held"],
};
const arabicBody = "تم تأكيد طلبك\n<img src=x onerror=alert(1)>";
const detail = (thread: InboxThread): InboxDetail => ({
  thread, email: "customer@example.test", can_reply: true, order: null,
  messages: [{
    id: "m-" + thread.id, kind: "inbound", subject: "", body: thread === first ? arabicBody : "Other message",
    status: thread.status === "held" ? "held" : "received", created_at: date, attachments: ["bill.pdf"],
  }],
});

type Request = { action: string; id?: string; offset?: number; filter?: string; search?: string; payload?: object };
const success = (data: unknown) => ({ data, error: null });

function renderInbox() {
  const client = new QueryClient();
  return render(<QueryClientProvider client={client}><AdminOrderInbox /></QueryClientProvider>);
}

function choose(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function calls(action: string) {
  return invoke.mock.calls.map(([, { body }]) => body).filter((body) => body.action === action);
}

describe("Admin email", () => {
  const send = vi.fn();
  let load: (request: Request) => unknown;
  let draftStore: MailDraft[];
  beforeEach(() => {
    sessionStorage.clear();
    on.mockClear();
    channel.mockClear();
    removeChannel.mockClear();
    draftStore = [];
    send.mockReset().mockResolvedValue(success({ status: "failed" }));
    load = ({ action, id, filter, offset, payload }) => {
      if (action === "list") return success({
        enabled: true, threads: filter === "held" ? [held] : filter === "trash" ? [first] : offset ? [] : [first, second],
        more: !offset && filter === "inbox", unread: 1, held: 1,
      });
      if (action === "open") return success(detail([first, second, held].find((thread) => thread.id === id)!));
      if (action === "trash" || action === "restore") return success({ ok: true, count: 1 });
      if (action === "drafts") return success({ drafts: draftStore });
      if (action === "saveDraft") {
        draftStore = [{ id: id!, payload, updated_at: date }];
        return success({ ok: true });
      }
      if (action === "deleteDraft") {
        draftStore = draftStore.filter((draft) => draft.id !== id);
        return success({ ok: true });
      }
      if (action === "aiPreview") return success({ text: "Hello [redacted]", token: "mock", model: "test model" });
      if (action === "aiApply") return success({ text: "A proposed message." });
      if (action === "download") return success({ filename: "bill.pdf", content: "JVBERg==" });
      return success({ ok: true });
    };
    invoke.mockReset().mockImplementation(async (_name: string, { body }: { body: Request }) =>
      ["reply", "compose", "forward"].includes(body.action) ? send(body) : load(body));
  });

  it("marks the displayed version read, renders plain text, and restores a saved reply draft", async () => {
    const { container } = renderInbox();
    await screen.findByRole("button", { name: /First order/ });
    choose(/First order/);
    const message = await screen.findByText(/تم تأكيد طلبك/);
    expect(message).toHaveAttribute("dir", "auto");
    expect(message.textContent).toBe(arabicBody);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("button", { name: "Download bill.pdf" })).toBeInTheDocument();
    expect(calls("read")).toContainEqual({ action: "read", id: "one", last_id: "m-one" });
    choose("Reply");
    fireEvent.change(await screen.findByLabelText("Reply message"), { target: { value: "Draft for Nour" } });
    choose("Save draft");
    await screen.findByText("Draft saved.");
    choose("Close");
    choose(/General question/);
    await screen.findByText("Other message");
    expect(screen.queryByText(/تم تأكيد طلبك/)).toBeNull();
    choose("Drafts");
    fireEvent.click(await screen.findByRole("button", { name: /First order.*Reply draft/ }));
    expect(await screen.findByLabelText("Reply message")).toHaveValue("Draft for Nour");
    expect(calls("saveDraft")[0].payload).toEqual({
      mode: "reply", threadId: "one", to: "", subject: "First order", body: "Draft for Nour", reattach: false,
    });
  });

  it("ignores a delayed open for a conversation the admin has left and cleans up realtime", async () => {
    let resolveFirst!: (value: unknown) => void;
    const pending = new Promise((resolve) => { resolveFirst = resolve; });
    const original = load;
    load = (request) => request.action === "open" && request.id === "one" ? pending : original(request);
    const inbox = renderInbox();
    await screen.findByRole("button", { name: /First order/ });
    choose(/First order/);
    choose(/General question/);
    await screen.findByText("Other message");
    resolveFirst(success(detail(first)));
    await waitFor(() => expect(calls("open")).toContainEqual({ action: "open", id: "one" }));
    expect(screen.getByRole("heading", { name: "General question" })).toBeInTheDocument();
    expect(screen.queryByText(/تم تأكيد طلبك/)).toBeNull();
    expect(on).toHaveBeenCalledWith("postgres_changes", { event: "*", schema: "public", table: "order_inbox_signal" }, expect.any(Function));
    inbox.unmount();
    expect(removeChannel).toHaveBeenCalledTimes(1);
  });

  it("passes search, filter and page offsets and keeps held mail view only", async () => {
    renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(calls("list")).toContainEqual({ action: "list", search: "", filter: "inbox", offset: 30 }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search email" }), { target: { value: " Nour " } });
    choose(/Held \(1\)/);
    await waitFor(() => expect(calls("list")).toContainEqual({ action: "list", search: "Nour", filter: "held", offset: 0 }));
    fireEvent.click(await screen.findByRole("button", { name: /Unverified email/ }));
    expect(await screen.findByText(/held for view only/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Reply|Forward|Download bill.pdf)$/ })).toBeNull();
  });

  it("retries a confirmed failure with a fresh UUID and locks an ambiguous attempt across remounts", async () => {
    const inbox = renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: /First order/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    const composer = await screen.findByLabelText("Reply message");
    const sendButton = screen.getByRole("button", { name: "Send reply" });
    fireEvent.change(composer, { target: { value: "Please confirm" } });
    fireEvent.click(sendButton);
    await screen.findByText("Reply failed. Your draft is still available.");
    expect(composer).toHaveValue("Please confirm");
    send.mockRejectedValueOnce(new Error("network failed"));
    fireEvent.click(sendButton);
    await screen.findByText(/Sending is paused/);
    const [firstAttempt, retry] = calls("reply");
    expect(firstAttempt).toEqual({ action: "reply", id: "one", body: "Please confirm",
      draft_id: expect.stringMatching(/^[\da-f-]{36}$/i), request_id: expect.stringMatching(/^[\da-f-]{36}$/i) });
    expect(retry).toEqual({ ...firstAttempt, request_id: expect.stringMatching(/^[\da-f-]{36}$/i) });
    expect(retry.request_id).not.toBe(firstAttempt.request_id);
    expect(sendButton).toBeDisabled();
    choose("Save draft");
    await screen.findByText("Draft saved.");
    expect(calls("saveDraft")[0].id).toBe(retry.draft_id);
    inbox.unmount();

    renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: /First order/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    await screen.findByText(/Sending is paused/);
    expect(screen.getByRole("button", { name: "Send reply" })).toBeDisabled();
    expect(calls("reply")).toHaveLength(2);
  });

  it("checks a missing reservation before retrying a saved draft with the original keys", async () => {
    const previous = load;
    load = (request) => request.action === "delivery" ? success({ status: null }) : previous(request);
    renderInbox();
    await waitFor(() => expect(screen.getByRole("button", { name: "Compose" })).toBeEnabled());
    choose("Compose");
    fireEvent.change(screen.getByLabelText(/^To/), { target: { value: "external@example.test" } });
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hello" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Message body" } });
    choose("Save draft");
    await screen.findByText("Draft saved.");
    send.mockRejectedValueOnce(new Error("network failed"));
    choose("Send email");
    await screen.findByText(/Sending is paused/);
    choose("Check delivery");
    await screen.findByText(/No delivery attempt found/);
    expect(calls("compose")).toHaveLength(1);
    const attempt = calls("compose")[0];
    expect(attempt).toMatchObject({ draft_id: calls("saveDraft")[0].id });
    expect(calls("delivery")[0]).toEqual({
      action: "delivery", request_id: attempt.request_id, draft_id: calls("saveDraft")[0].id,
    });
    send.mockResolvedValueOnce(success({ status: "sent" }));
    choose("Send email");
    await screen.findByText("Message sent.");
    expect(calls("compose")).toEqual([attempt, attempt]);
  });

  it("reconciles the pending request on a visible realtime update without changing editor text", async () => {
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      renderInbox();
      fireEvent.click(await screen.findByRole("button", { name: /General question/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
      const editor = await screen.findByLabelText("Reply message");
      fireEvent.change(editor, { target: { value: "Original reply" } });
      send.mockResolvedValueOnce(success({ status: "sending" }));
      choose("Send reply");
      await screen.findByText(/Delivery pending.*Sending is paused/);
      const requestId = calls("reply")[0].request_id;
      const loaded = detail(second);
      loaded.messages.push({
        id: "sent-reply", kind: "reply", subject: "Re: General question", body: "Original reply",
        status: "sent", created_at: date, attachments: [], request_id: requestId,
      });
      const previous = load;
      load = (request) => request.action === "open" && request.id === "two" ? success(loaded) : previous(request);
      fireEvent.change(editor, { target: { value: "Edited while waiting" } });
      act(() => { on.mock.calls[0][2](); });
      expect(await screen.findByText("Message sent.")).toBeInTheDocument();
      expect(editor).toHaveValue("Edited while waiting");
      expect(screen.getByRole("button", { name: "Send reply" })).toBeDisabled();
      expect(calls("reply")).toHaveLength(1);
    } finally {
      visible.mockRestore();
    }
  });

  it("trashes a thread's message IDs and restores individually selected messages from Trash", async () => {
    renderInbox();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select conversation: First order" }));
    choose("Trash 2 selected");
    await waitFor(() => expect(calls("trash")).toEqual([{ action: "trash", ids: ["m-one", "old-one"] }]));
    choose("Trash");
    fireEvent.click(await screen.findByRole("button", { name: /First order/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select message: Incoming email" }));
    const thread = screen.getByRole("region", { name: "First order" });
    fireEvent.click(within(thread).getByRole("button", { name: "Restore 1 selected" }));
    await waitFor(() => expect(calls("restore")).toEqual([{ action: "restore", ids: ["m-one"] }]));
    expect(calls("open")).toContainEqual({ action: "open", id: "one", trash: true });
  });

  it("blocks reserved aliases and requires explicit redaction approval and proposal insertion", async () => {
    renderInbox();
    await waitFor(() => expect(screen.getByRole("button", { name: "Compose" })).toBeEnabled());
    choose("Compose");
    expect(screen.getByText("orders@notify.curemedkw.com")).toBeInTheDocument();
    const to = screen.getByLabelText(/^To/);
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Question" } });
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "Original body" } });
    const submit = screen.getByRole("button", { name: "Send email" });
    for (const address of ["info+internal@curemedkw.com", "i.n.f.o@curemedkw.com", "orders+internal@notify.curemedkw.com", "first@example.test,second@example.test"]) {
      fireEvent.change(to, { target: { value: address } });
      expect(submit).toBeDisabled();
    }
    fireEvent.change(to, { target: { value: "external@example.test" } });
    expect(submit).toBeEnabled();
    choose("Rewrite with AI");
    fireEvent.change(screen.getByLabelText("Edit the text you want to submit for redaction"), { target: { value: "Edited input" } });
    choose("Preview redaction");
    await screen.findByText("Hello [redacted]");
    expect(calls("aiPreview")).toEqual([{ action: "aiPreview", mode: "rewrite", text: "Edited input" }]);
    expect(calls("aiApply")).toEqual([]);
    choose("Approve redacted text and generate");
    await screen.findByText("A proposed message.");
    expect(calls("aiApply")).toEqual([{ action: "aiApply", mode: "rewrite", text: "Hello [redacted]", token: "mock" }]);
    expect(message).toHaveValue("Original body");
    choose("Use proposal in message");
    expect(message).toHaveValue("A proposed message.");
    expect(calls("compose")).toEqual([]);
    send.mockResolvedValueOnce(success({ status: "sent" }));
    fireEvent.click(submit);
    await screen.findByText("Message sent.");
    expect(calls("compose")).toEqual([{
      action: "compose", to: "external@example.test", subject: "Question", body: "A proposed message.",
      request_id: expect.any(String), draft_id: expect.any(String),
    }]);
  });

  it("persists the draft text and reattachment reminder without file contents", async () => {
    renderInbox();
    await waitFor(() => expect(screen.getByRole("button", { name: "Compose" })).toBeEnabled());
    choose("Compose");
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Subject"), { target: { value: "Attachment draft" } });
    fireEvent.change(within(dialog).getByLabelText("Message"), { target: { value: "Draft text" } });
    fireEvent.change(dialog.querySelector('input[type="file"]')!, {
      target: { files: [new File(["example"], "bill.pdf", { type: "application/pdf" })] },
    });
    expect(screen.getByText("bill.pdf")).toBeInTheDocument();
    choose("Close");
    choose("Save and close");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls("saveDraft")[0].payload).toEqual({ mode: "compose", to: "", subject: "Attachment draft", body: "Draft text", reattach: true });
    choose("Drafts");
    fireEvent.click(await screen.findByRole("button", { name: /Attachment draft.*No recipient/ }));
    expect(screen.getByText(/previously had attachments/)).toBeInTheDocument();
    expect(screen.queryByText("bill.pdf")).toBeNull();
  });

  it("forwards visible quoted text and only explicitly selected attachments", async () => {
    renderInbox();
    fireEvent.click(await screen.findByRole("button", { name: /General question/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Forward" }));
    const body = screen.getByLabelText("Message");
    expect((body as HTMLTextAreaElement).value).toContain("> Other message");
    expect(screen.getByLabelText("bill.pdf")).not.toBeChecked();
    fireEvent.click(screen.getByLabelText("bill.pdf"));
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "recipient@example.test" } });
    send.mockResolvedValueOnce(success({ status: "sent" }));
    choose("Send email");
    await screen.findByText("Message sent.");
    expect(calls("download")).toEqual([{ action: "download", id: "m-two", index: 0 }]);
    expect(calls("forward")).toEqual([{
      action: "forward", to: "recipient@example.test", subject: "Fwd: General question", body: expect.stringContaining("> Other message"),
      files: [{ filename: "bill.pdf", content: "JVBERg==" }], request_id: expect.any(String), draft_id: expect.any(String),
    }]);
  });
});

import { useAdminText } from "@/lib/adminText";
import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, FileText, Inbox, Mail, Mails, Pencil, RefreshCw, RotateCcw, Search, Send, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MailComposer } from "@/components/admin/mail/MailComposer";
import { forwardSeed, mailDetailKey, openMail, type ComposerSeed } from "@/components/admin/mail/composerSeed";
import { MailEmpty, MailStatus, MailThread, MailTime } from "@/components/admin/mail/MailThread";
import { recordDelivery } from "@/components/admin/mail/delivery";
import {
  MAIL_POLL_INTERVAL, MAIL_QUERY_KEY, readDraftPayload, requestOrderInbox, subscribeToMailChanges,
  type InboxFilter, type InboxList, type MailDraft,
} from "@/lib/orderInbox";
import { cn } from "@/lib/utils";

const LIST_KEY = [...MAIL_QUERY_KEY, "list"];
const DRAFTS_KEY = [...MAIL_QUERY_KEY, "drafts"];
const PAGE_SIZE = 30;
type Folder = InboxFilter | "drafts";

const FOLDERS = [
  { value: "inbox", label: "Inbox", icon: Inbox },
  { value: "unread", label: "Unread", icon: Mail },
  { value: "sent", label: "Sent", icon: Send },
  { value: "drafts", label: "Drafts", icon: FileText },
  { value: "failed", label: "Failed / uncertain", icon: AlertCircle },
  { value: "held", label: "Held", icon: ShieldAlert },
  { value: "trash", label: "Trash", icon: Trash2 },
  { value: "all", label: "All mail", icon: Mails },
] as const;

const queryOptions = { refetchInterval: MAIL_POLL_INTERVAL, retry: false, gcTime: 0 };
const EMPTY_IDS = new Set<string>();

function toggleIds(current: Set<string>, ids: string[]) {
  const next = new Set(current);
  const remove = ids.every((id) => next.has(id));
  for (const id of ids) {
    if (remove) next.delete(id);
    else next.add(id);
  }
  return next;
}

export default function AdminOrderInbox() {
  const tr = useAdminText();
  const client = useQueryClient();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState<Folder>("inbox");
  const [selected, setSelected] = useState<string | null>(() => {
    const search = new URLSearchParams(window.location.search);
    const id = search.get("thread") || search.get("order_id");
    return id && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) ? id : null;
  });
  const [checked, setChecked] = useState<Set<string>>(EMPTY_IDS);
  const [composer, setComposer] = useState<ComposerSeed | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteDraftId, setDeleteDraftId] = useState<string | null>(null);
  const [readError, setReadError] = useState("");
  const receipts = useRef(new Set<string>());
  const mutationLock = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearch(input.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [input]);

  useEffect(() => subscribeToMailChanges(() => {
    if (document.visibilityState === "visible") {
      // The realtime payload is a timestamp signal. Message data stays behind the Edge Function.
      void client.invalidateQueries({ queryKey: MAIL_QUERY_KEY });
    }
  }), [client]);

  const trash = folder === "trash";
  const list = useInfiniteQuery({
    ...queryOptions,
    queryKey: [...LIST_KEY, folder === "drafts" ? "inbox" : folder, search],
    queryFn: ({ pageParam }) => requestOrderInbox<InboxList>({
      action: "list", search, filter: folder === "drafts" ? "inbox" : folder, offset: pageParam,
    }),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, previousOffset) => last.more ? previousOffset + PAGE_SIZE : undefined,
  });
  const open = useQuery({
    ...queryOptions,
    queryKey: mailDetailKey(selected, trash),
    queryFn: () => openMail(selected!, trash),
    enabled: selected !== null,
  });
  const drafts = useQuery({
    ...queryOptions, queryKey: DRAFTS_KEY, enabled: folder === "drafts",
    queryFn: () => requestOrderInbox<{ drafts: MailDraft[] }>({ action: "drafts" }),
  });

  const detail = open.data;
  const thread = detail?.thread;
  const held = folder === "held" || thread?.status === "held" || !!detail?.messages.some((message) => message.status === "held");
  const openVersion = open.dataUpdatedAt;

  useEffect(() => {
    if (detail) recordDelivery(detail.messages);
  }, [detail]);

  useEffect(() => {
    if (!selected || !thread?.unread || held || trash) return;
    const key = JSON.stringify([selected, thread.last_id]);
    if (receipts.current.has(key)) return;
    const pending = receipts.current;
    pending.add(key);
    const failed = () => {
      pending.delete(key);
      setReadError(key);
    };
    void requestOrderInbox<{ ok: boolean }>({ action: "read", id: selected, last_id: thread.last_id })
      .then(({ ok }) => {
        if (!ok) {
          failed();
          return;
        }
        setReadError((current) => current === key ? "" : current);
        void client.invalidateQueries({ queryKey: LIST_KEY });
      }, failed);
  }, [client, held, openVersion, selected, thread, trash]);

  const page = list.data?.pages[0];
  const enabled = !!page?.enabled && !list.isError;
  const threads = Array.from(new Map(list.data?.pages.flatMap(({ threads }) => threads).map((entry) => [entry.id, entry])).values());
  const threadMessageIds = Array.from(new Set(threads.flatMap((entry) => entry.message_ids ?? [])));
  const allChecked = threadMessageIds.length > 0 && threadMessageIds.every((id) => checked.has(id));
  const refreshing = list.isFetching || open.isFetching || drafts.isFetching;
  const filteredDrafts = (drafts.data?.drafts ?? []).flatMap((draft) => {
    const payload = readDraftPayload(draft.payload);
    if (!payload || (search && ![payload.subject, payload.to, payload.body].some((value) => value.toLowerCase().includes(search.toLowerCase())))) return [];
    return [{ draft, payload }];
  });

  function refresh() {
    void list.refetch();
    if (selected) void open.refetch();
    if (folder === "drafts") void drafts.refetch();
  }

  function chooseFolder(value: Folder) {
    setFolder(value);
    setSelected(null);
    setChecked(EMPTY_IDS);
    setDeleteDraftId(null);
    setNotice("");
    setError("");
  }

  async function mailAction(ids: string[]) {
    if (!ids.length || ids.length > 100 || mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await requestOrderInbox<{ ok: boolean; count: number }>({ action: trash ? "restore" : "trash", ids });
      if (!result.ok) throw new Error("mutation_failed");
      setChecked((current) => new Set([...current].filter((id) => !ids.includes(id))));
      setNotice(trash ? "Restored " + result.count + " message(s)." : "Moved " + result.count + " message(s) to Trash.");
      if (detail?.messages.length && detail.messages.every((message) => ids.includes(message.id))) setSelected(null);
      void client.invalidateQueries({ queryKey: MAIL_QUERY_KEY });
    } catch {
      setError(trash ? "Could not restore the selected messages." : "Could not move the selected messages to Trash.");
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  async function deleteDraft(id: string) {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await requestOrderInbox<{ ok: boolean }>({ action: "deleteDraft", id });
      if (!result.ok) throw new Error("delete_failed");
      setDeleteDraftId(null);
      setNotice("Draft deleted.");
      void client.invalidateQueries({ queryKey: DRAFTS_KEY });
    } catch {
      setError("Could not delete the draft.");
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  return <div className="w-full min-w-0 space-y-4 p-3 sm:p-6 lg:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{tr("Email")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{tr("General mail and order conversations")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="gap-2" disabled={refreshing} onClick={refresh}>
          <RefreshCw aria-hidden="true" className={cn("size-4", refreshing && "animate-spin")} /> {tr("Refresh")}
        </Button>
        <Button size="sm" className="gap-2" disabled={!enabled} onClick={() => {
          setComposer({ id: crypto.randomUUID(), payload: { mode: "compose", to: "", subject: "", body: "" } });
        }}><Pencil aria-hidden="true" className="size-4" /> {tr("Compose")}</Button>
      </div>
    </header>

    {page && !page.enabled && <p role="status" className="rounded-xl border bg-muted/35 px-4 py-3 text-sm">{tr("Sending is disabled. Existing email is available to view.")}</p>}
    {notice && <p role="status" className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">{notice}</p>}
    {error && <p role="alert" className="rounded-lg border border-destructive/30 px-3 py-2 text-sm text-destructive">{error}</p>}

    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/25 p-3 sm:p-4">
        <nav aria-label={tr("Mail folders")} className="flex flex-wrap gap-1">
          {FOLDERS.map(({ value, label, icon: Icon }) => {
            const count = value === "unread" ? page?.unread : value === "held" ? page?.held : 0;
            return <Button key={value} type="button" size="sm" variant={folder === value ? "secondary" : "ghost"} className="gap-1.5 px-2 sm:px-3"
              aria-pressed={folder === value} disabled={busy} onClick={() => chooseFolder(value)}>
              <Icon aria-hidden="true" className="size-4" /> {tr(label)}{!!count && <span className="text-xs tabular-nums text-muted-foreground"> ({count})</span>}
            </Button>;
          })}
        </nav>
        <div className="relative w-full sm:max-w-72">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-2.5 size-4 text-muted-foreground" />
          <Input ref={searchInput} aria-label={tr("Search email")} placeholder={folder === "drafts" ? tr("Search drafts") : tr("Search email")} value={input} maxLength={200}
            className="h-9 bg-background ps-9" onChange={(event) => { setInput(event.target.value); setChecked(EMPTY_IDS); }} />
        </div>
      </div>

      {folder === "drafts" ? <section aria-label={tr("Drafts")} className="min-h-64">
        {drafts.isPending && <p role="status" className="p-4 text-sm text-muted-foreground">{tr("Loading drafts…")}</p>}
        {drafts.isError && <p role="alert" className="p-4 text-sm text-destructive">{tr("Could not load drafts. Use Refresh to try again.")}</p>}
        {drafts.isSuccess && !filteredDrafts.length && <MailEmpty>{search ? tr("No drafts match your search.") : tr("No saved drafts.")}</MailEmpty>}
        <ul className="divide-y">
          {filteredDrafts.map(({ draft, payload }) => <li key={draft.id} className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
            <button type="button" className="min-w-0 flex-1 space-y-1 rounded-lg p-2 text-start text-sm hover:bg-muted/50"
              onClick={() => setComposer({ id: draft.id, payload, saved: true })}>
              <bdi className="block truncate font-medium">{payload.subject || "(No subject)"}</bdi>
              <span className="block truncate text-xs text-muted-foreground"><bdi>{payload.to || (payload.mode === "reply" ? "Reply draft" : "No recipient")}</bdi> · <MailTime value={draft.updated_at} /></span>
            </button>
            {deleteDraftId === draft.id ? <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr("Confirm draft deletion")}>
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => void deleteDraft(draft.id)}>{tr("Delete draft")}</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDeleteDraftId(null)}>{tr("Cancel")}</Button>
            </div> : <Button variant="ghost" size="icon" disabled={busy} aria-label={"Delete draft " + (payload.subject || "(No subject)")}
              onClick={() => setDeleteDraftId(draft.id)}><Trash2 aria-hidden="true" className="size-4" /></Button>}
          </li>)}
        </ul>
      </section> : <div className="grid min-w-0 lg:h-[clamp(30rem,67dvh,58rem)] lg:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <section aria-label={tr("Conversations")} className={cn("min-w-0 flex-col lg:border-e", selected ? "hidden lg:flex" : "flex")}>
          {threads.length > 0 && <div className="flex min-h-12 flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
            <label className="flex items-center gap-2 text-muted-foreground">
              <input type="checkbox" className="size-4 accent-primary" disabled={busy || !threadMessageIds.length} checked={allChecked}
                onChange={() => setChecked(toggleIds(checked, threadMessageIds))} />
              {tr("Select loaded")}
            </label>
            {checked.size > 0 && <Button variant="outline" size="sm" className="gap-2" disabled={busy || checked.size > 100}
              onClick={() => void mailAction([...checked])}>
              {trash ? <RotateCcw aria-hidden="true" className="size-4" /> : <Trash2 aria-hidden="true" className="size-4" />}
              {trash ? tr("Restore") : tr("Trash")} {checked.size} {tr("selected")}
            </Button>}
            {checked.size > 100 && <p role="status" className="w-full text-xs text-muted-foreground">{tr("Select up to 100 messages per action.")}</p>}
          </div>}
          <div className="min-h-0 overflow-y-auto">
            {list.isPending && <p role="status" className="p-4 text-sm text-muted-foreground">{tr("Loading conversations…")}</p>}
            {list.isError && <p role="alert" className="p-4 text-sm text-destructive">{tr("Could not load conversations. Use Refresh to try again.")}</p>}
            {list.isSuccess && !threads.length && <MailEmpty>{search ? tr("No conversations match your search.") : tr("No conversations in this folder.")}</MailEmpty>}
            <ul className="divide-y">
              {threads.map((entry) => {
                const ids = entry.message_ids ?? [];
                return <li key={entry.id} className={cn("flex min-w-0 items-start gap-2 px-3 hover:bg-muted/50", selected === entry.id && "bg-muted")}>
                  <input type="checkbox" className="mt-4 size-4 shrink-0 accent-primary" aria-label={"Select conversation: " + (entry.subject || "(No subject)")}
                    disabled={!ids.length || busy} checked={ids.length > 0 && ids.every((id) => checked.has(id))}
                    onChange={() => setChecked((current) => toggleIds(current, ids))} />
                  <button type="button" aria-current={selected === entry.id ? "true" : undefined}
                    className="min-w-0 flex-1 space-y-1 p-2.5 text-start text-sm focus-visible:outline focus-visible:outline-ring"
                    onClick={() => setSelected(entry.id)}>
                    <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <bdi className="truncate">{entry.customer_name || entry.email || (entry.status === "held" ? "Unverified sender" : "Email")}</bdi>
                      <span className="shrink-0"><MailTime value={entry.updated_at} compact /></span>
                    </span>
                    <bdi className={cn("block truncate", entry.unread ? "font-bold" : "font-medium")}>{entry.subject || "(No subject)"}</bdi>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {entry.unread && <span className="flex items-center gap-1 text-xs font-medium text-primary"><span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{tr("Unread")}</span>}
                      {entry.order_number && <span className="text-xs text-muted-foreground"><bdi>#{entry.order_number}</bdi></span>}
                      {entry.status !== "received" && entry.status !== "sent" && <MailStatus status={entry.status} />}
                    </span>
                  </button>
                </li>;
              })}
            </ul>
            {list.hasNextPage && <Button variant="ghost" className="m-2" disabled={list.isFetching}
              onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? tr("Loading…") : tr("Load more")}</Button>}
          </div>
        </section>
        {selected ? <MailThread key={selected} detail={detail} held={held} loading={open.isPending} error={open.isError} trash={trash}
          sendEnabled={enabled && !open.isError} busy={busy} selected={checked}
          onBack={() => { setSelected(null); window.requestAnimationFrame(() => searchInput.current?.focus()); }}
          onSelect={(id) => setChecked((current) => toggleIds(current, [id]))} onApply={(ids) => void mailAction(ids)}
          onReply={() => {
            if (!thread || !detail) return;
            setComposer({ id: crypto.randomUUID(), payload: { mode: "reply", threadId: thread.id, to: "", subject: thread.subject, body: "" } });
          }}
          onForward={(message) => setComposer(forwardSeed(thread?.subject || message.subject, message, detail?.email ?? ""))} />
          : <div className="hidden place-items-center bg-muted/15 lg:grid"><MailEmpty>{tr("Select a conversation to read its messages.")}</MailEmpty></div>}
      </div>}
    </div>
    {!!thread?.unread && readError === JSON.stringify([selected, thread.last_id]) && <p role="status" className="text-sm text-muted-foreground">{tr("Could not mark this conversation as read. Refresh to retry.")}</p>}
    {composer && <MailComposer key={composer.id} seed={composer} enabled={enabled} onClose={() => setComposer(null)} notify={setNotice} />}
  </div>;
}

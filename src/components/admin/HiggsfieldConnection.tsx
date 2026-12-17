import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import { connectionKey, getHiggsfieldConnection, higgsfield, type HiggsfieldConnectionState } from "@/lib/higgsfieldLanding";

export function HiggsfieldConnection() {
  const { lang } = useI18n();
  const text = (en: string, ar: string) => lang === "ar" ? ar : en;
  const location = useLocation();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const callbackHandled = useRef(false);
  const [callbackFailed, setCallbackFailed] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const connection = useQuery({ queryKey: connectionKey, queryFn: getHiggsfieldConnection, retry: false });
  const connect = useMutation({
    mutationFn: () => higgsfield<{ url: string }>({ action: "connect" }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const disconnect = useMutation({
    mutationFn: () => higgsfield<HiggsfieldConnectionState>({ action: "disconnect" }),
    onSuccess: (result) => { cache.setQueryData(connectionKey, result); },
  });

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const code = query.get("code");
    const state = query.get("state");
    if (callbackHandled.current || !(code || query.has("error") || state)) return;
    callbackHandled.current = true;
    for (const key of ["code", "state", "error", "error_description", "error_uri", "iss"]) query.delete(key);
    navigate({ pathname: location.pathname, search: query.toString() }, { replace: true });
    if (!code || !state) {
      setCallbackFailed(true);
      return;
    }
    setFinishing(true);
    void higgsfield<HiggsfieldConnectionState>({ action: "finish", code, state })
      .then(async (result) => {
        await cache.cancelQueries({ queryKey: connectionKey });
        cache.setQueryData(connectionKey, result);
      })
      .catch(() => setCallbackFailed(true))
      .finally(() => setFinishing(false));
  }, [cache, location.pathname, location.search, navigate]);

  const busy = finishing || connect.isPending || disconnect.isPending || connection.isPending;
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-semibold">Higgsfield</h2>
      <p role="status">
        {busy ? text("Checking connection…", "جارٍ التحقق من الاتصال…") : connection.isError
          ? text("Connection status unavailable.", "تعذّر عرض حالة الاتصال.")
          : connection.data?.connected ? text("CureMed account connected.", "حساب كيورمد متصل.")
          : text("Connect an account to generate landing page images.", "اربط حسابًا لتوليد صور صفحة الهبوط.")}
      </p>
      {(callbackFailed || connect.isError || disconnect.isError) && (
        <p role="alert" className="text-destructive">{text("The connection could not be updated.", "تعذّر تحديث الاتصال.")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy} onClick={() => connect.mutate()}>
          {connection.data?.connected ? text("Reconnect", "إعادة الاتصال") : text("Connect Higgsfield", "ربط Higgsfield")}
        </Button>
        {connection.data?.connected && <Button type="button" variant="outline" disabled={busy} onClick={() => disconnect.mutate()}>
          {text("Disconnect", "قطع الاتصال")}
        </Button>}
        {connection.isError && <Button type="button" variant="outline" onClick={() => void connection.refetch()}>
          {text("Refresh", "تحديث")}
        </Button>}
      </div>
    </Card>
  );
}

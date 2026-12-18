import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import { connectionKey, getHiggsfieldConnection, higgsfield } from "@/lib/higgsfieldLanding";

export function HiggsfieldConnection() {
  const { lang } = useI18n();
  const text = (en: string, ar: string) => lang === "ar" ? ar : en;
  const location = useLocation();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const callbackHandled = useRef(false);
  const [callbackError, setCallbackError] = useState<string>();
  const [finishing, setFinishing] = useState(false);
  const connection = useQuery({ queryKey: connectionKey, queryFn: getHiggsfieldConnection, retry: false });
  const updateConnection = (action: "connect" | "disconnect") => {
    if (!connection.data) throw new Error("connection_changed");
    setCallbackError(undefined);
    return {
      action, expectedConnectionId: connection.data.connectionId ?? null, expectedGeneration: connection.data.generation,
    };
  };
  const refreshConnection = () => cache.invalidateQueries({ queryKey: connectionKey });
  const connect = useMutation({
    mutationFn: () => higgsfield<{ url: string }>(updateConnection("connect")),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: refreshConnection,
  });
  const disconnect = useMutation({
    mutationFn: () => higgsfield(updateConnection("disconnect")),
    onSettled: refreshConnection,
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
      setCallbackError("oauth_failed");
      return;
    }
    setFinishing(true);
    void higgsfield({ action: "finish", code, state })
      .catch((error: Error) => setCallbackError(error.message))
      .finally(async () => {
        await cache.cancelQueries({ queryKey: connectionKey });
        await cache.invalidateQueries({ queryKey: connectionKey });
        setFinishing(false);
      });
  }, [cache, location.pathname, location.search, navigate]);

  const busy = finishing || connect.isPending || disconnect.isPending || connection.isPending;
  const updateError = callbackError ?? connect.error?.message ?? disconnect.error?.message;
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-semibold">Higgsfield</h2>
      <p role="status">
        {busy ? text("Checking connection…", "جارٍ التحقق من الاتصال…") : connection.isError
          ? text("Connection status unavailable.", "تعذّر عرض حالة الاتصال.")
          : connection.data?.connected ? text("CureMed account connected.", "حساب كيورمد متصل.")
          : text("Connect an account to generate landing page images.", "اربط حسابًا لتوليد صور صفحة الهبوط.")}
      </p>
      {updateError && (
        <p role="alert" className="text-destructive">
          {updateError === "jobs_require_connection"
            ? text("A generation still needs this account. Reconnect using the original Higgsfield account, then check the job in the draft. Contact support if it stays stuck.",
              "ما زال هناك طلب توليد يعتمد على هذا الحساب. أعد الربط باستخدام حساب Higgsfield الأصلي، ثم تحقّق من الطلب في المسودة. تواصل مع الدعم إذا ظلّ عالقًا.")
            : updateError === "account_identity_unverified"
              ? text("Higgsfield did not provide a verifiable account ID. Reconnect using the original account or contact support.",
                "لم يقدّم Higgsfield معرّف حساب يمكن التحقّق منه. أعد الربط بالحساب الأصلي أو تواصل مع الدعم.")
            : updateError === "refresh_in_progress"
              ? text("The account is refreshing. Check the generation status again shortly and reconnect if needed.",
                "جارٍ تجديد اتصال الحساب. تحقّق من حالة التوليد بعد قليل وأعد الربط عند الحاجة.")
              : updateError === "connection_changed"
                ? text("The connection changed since this page was loaded. Review the current connection before trying again.",
                  "تغيّر الاتصال منذ تحميل هذه الصفحة. راجع الاتصال الحالي قبل المحاولة مجددًا.")
                : text("The connection could not be updated. Start a new connection attempt if the authorization expired.",
                  "تعذّر تحديث الاتصال. ابدأ محاولة ربط جديدة إذا انتهت صلاحية التفويض.")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy || !connection.data || connection.isError} onClick={() => { disconnect.reset(); connect.mutate(); }}>
          {connection.data?.connected ? text("Reconnect", "إعادة الاتصال") : text("Connect Higgsfield", "ربط Higgsfield")}
        </Button>
        {connection.data && <Button type="button" variant="outline" disabled={busy || connection.isError} onClick={() => { connect.reset(); disconnect.mutate(); }}>
          {connection.data.connected ? text("Disconnect", "قطع الاتصال") : text("Cancel pending connections", "إلغاء محاولات الربط المعلّقة")}
        </Button>}
        {connection.isError && <Button type="button" variant="outline" onClick={() => void connection.refetch()}>
          {text("Refresh", "تحديث")}
        </Button>}
      </div>
    </Card>
  );
}

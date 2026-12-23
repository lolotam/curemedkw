// The store's one shipping policy.
//
// The card owns one draft and one Save/Cancel pair, bound to the
// "shipping_policy" key alone: nothing here touches the store hold or any
// other setting.
//
// Three states are kept apart on purpose:
// - an absent row is not an error, it is the default policy;
// - a row whose value is null or unreadable is an error, and it is never
//   overwritten with defaults;
// - a row that reads fine is edited as a draft and saved as complete
//   canonical JSON.
//
// While the save runs, every control is locked, including Cancel and Reload.

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { useShippingPolicyRow, useUpdateSiteSetting } from "@/lib/db";
import {
  DEFAULT_SHIPPING_POLICY,
  SHIPPING_POLICY_KEY,
  canonicalizeShippingPolicy,
  parseThresholdKwdDraft,
  type ShippingPolicy,
  type ShippingPolicyMode,
} from "@/lib/shippingPolicy";
import { SHIPPING_OFFER_QUERY_KEY } from "@/lib/useShippingOffer";
import { useAdminText } from "@/lib/adminText";
import { formatCutoffTime } from "@/components/site/ShippingChoices";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** The site_settings cache key for the policy row, without touching db.ts. */
const POLICY_ROW_QUERY_KEY = ["site_settings", SHIPPING_POLICY_KEY] as const;

const MODES: Array<{ value: ShippingPolicyMode; label: string }> = [
  { value: "free_all", label: "Free for all" },
  { value: "paid", label: "Paid" },
  { value: "free_above_threshold", label: "Free from a minimum" },
];

/** Sunday (0) to Saturday (6), in the order the policy stores them. */
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

function policyKey(policy: ShippingPolicy): string {
  return JSON.stringify(policy);
}

export function ShippingPolicyCard() {
  const tr = useAdminText();
  const row = useShippingPolicyRow();
  const update = useUpdateSiteSetting();
  const queryClient = useQueryClient();

  const [saved, setSaved] = useState<ShippingPolicy | null>(null);
  const [draft, setDraft] = useState<ShippingPolicy | null>(null);
  const [thresholdText, setThresholdText] = useState("");
  const [writeError, setWriteError] = useState<string | null>(null);
  // The last value that was read or written, so a refetch that returns the
  // same policy never overwrites a draft the admin is still editing.
  const syncedRef = useRef<string>("");

  const resolution = row.data;
  const corrupt = resolution ? resolution.ok === false : row.isError === true;
  const loading = row.isPending === true;
  const locked = update.isPending === true;

  // Read the row. An absent row opens the default policy; a broken row opens
  // nothing to edit.
  useEffect(() => {
    if (!resolution || !resolution.ok || !resolution.policy) return;
    let policy: ShippingPolicy;
    try {
      policy = canonicalizeShippingPolicy(resolution.policy);
    } catch {
      return;
    }
    const key = policyKey(policy);
    if (syncedRef.current === key) return;
    syncedRef.current = key;
    setSaved(policy);
    setDraft(policy);
    setThresholdText(policy.freeThresholdKwd > 0 ? policy.freeThresholdKwd.toFixed(3) : "");
  }, [resolution]);

  const thresholdValue = useMemo(
    () => parseThresholdKwdDraft(thresholdText),
    [thresholdText],
  );
  const thresholdMode = draft?.mode === "free_above_threshold";
  const thresholdInvalid = thresholdMode && thresholdValue === null;

  // The policy that would be written. It is null when the draft cannot be
  // expressed as a valid policy.
  const policyToSave = useMemo((): ShippingPolicy | null => {
    if (!draft) return null;
    try {
      if (draft.mode === "free_above_threshold") {
        if (thresholdValue === null) return null;
        return canonicalizeShippingPolicy({ ...draft, freeThresholdKwd: thresholdValue });
      }
      return canonicalizeShippingPolicy(draft);
    } catch {
      return null;
    }
  }, [draft, thresholdValue]);

  const dirty = useMemo(() => {
    if (!draft || !saved) return false;
    if (policyKey(draft) !== policyKey(saved)) return true;
    const current = draft.mode === "free_above_threshold" ? thresholdValue : draft.freeThresholdKwd;
    return current !== saved.freeThresholdKwd;
  }, [draft, saved, thresholdValue]);

  const saveDisabled = locked || loading || corrupt || !dirty || thresholdInvalid || !policyToSave;

  const setMode = (mode: ShippingPolicyMode) => {
    setDraft((current) => (current ? { ...current, mode } : current));
  };
  const setDays = (days: number[]) => {
    setDraft((current) => (current ? { ...current, sameDayDays: [...days].sort((a, b) => a - b) } : current));
  };

  const save = () => {
    if (saveDisabled || !policyToSave) return;
    const canonical = policyToSave;
    setWriteError(null);
    update.mutate(
      { key: SHIPPING_POLICY_KEY, value: canonical },
      {
        onSuccess: () => {
          // The saved value is the canonical one: the draft follows it.
          syncedRef.current = policyKey(canonical);
          setSaved(canonical);
          setDraft(canonical);
          setThresholdText(canonical.freeThresholdKwd > 0 ? canonical.freeThresholdKwd.toFixed(3) : "");
          // The storefront offer and the stored row are read again.
          queryClient.invalidateQueries({ queryKey: POLICY_ROW_QUERY_KEY });
          queryClient.invalidateQueries({ queryKey: SHIPPING_OFFER_QUERY_KEY });
          toast.success(tr("Shipping policy saved"));
        },
        onError: (error) => {
          const message = error instanceof Error ? error.message : "unknown_error";
          setWriteError(message);
          toast.error(tr("Could not save the shipping policy"));
        },
      },
    );
  };

  const cancel = () => {
    if (!saved) return;
    setDraft(saved);
    setThresholdText(saved.freeThresholdKwd > 0 ? saved.freeThresholdKwd.toFixed(3) : "");
    setWriteError(null);
  };

  return (
    <Card className="p-5 mb-6 border-brand/30 bg-brand-soft/40">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">{tr("Shipping fees")}</h2>
          <p className="text-xs text-muted-foreground mt-1">{tr("How delivery is priced for this store.")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" onClick={cancel} disabled={locked || !dirty}>
            {tr("Cancel")}
          </Button>
          <Button type="button" onClick={save} disabled={saveDisabled} className="bg-brand hover:bg-brand/90 text-white">
            {locked ? <Loader2 aria-hidden className="h-4 w-4 animate-spin mr-2" /> : <Save aria-hidden className="h-4 w-4 mr-2" />}
            {tr("Save")}
          </Button>
        </div>
      </div>

      {corrupt && (
        <div role="alert" className="mt-4 rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
          <p>{tr("The shipping policy could not be read. Reload before saving it.")}</p>
          <Button
            type="button"
            variant="outline"
            className="mt-2"
            disabled={locked}
            onClick={() => {
              void row.refetch();
            }}
          >
            <RefreshCw aria-hidden className="h-4 w-4 mr-2" />
            {tr("Reload")}
          </Button>
        </div>
      )}

      {writeError && (
        <p role="alert" className="mt-3 text-xs text-destructive">{writeError}</p>
      )}

      {!corrupt && (
        <div className="mt-4 space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{tr("Shipping mode")}</legend>
            <RadioGroup
              value={draft?.mode ?? DEFAULT_SHIPPING_POLICY.mode}
              onValueChange={(value) => setMode(value as ShippingPolicyMode)}
              disabled={locked || loading || !draft}
            >
              {MODES.map((mode) => (
                <div key={mode.value} className="flex items-center gap-2">
                  <RadioGroupItem value={mode.value} id={"shipping-mode-" + mode.value} />
                  <Label htmlFor={"shipping-mode-" + mode.value}>{tr(mode.label)}</Label>
                </div>
              ))}
            </RadioGroup>
          </fieldset>

          {thresholdMode && (
            <div className="space-y-1">
              <Label htmlFor="shipping-threshold">{tr("Minimum basket for free delivery (KD, after discount)")}</Label>
              <Input
                id="shipping-threshold"
                inputMode="decimal"
                dir="ltr"
                className="max-w-[12rem]"
                value={thresholdText}
                disabled={locked || loading}
                onChange={(event) => setThresholdText(event.target.value)}
                aria-invalid={thresholdInvalid || undefined}
              />
              <p className="text-xs text-muted-foreground">{tr("The amount is counted after the coupon discount.")}</p>
              {thresholdInvalid && (
                <p role="alert" className="text-xs text-destructive">{tr("Enter a minimum with up to three decimals, for example 20.000.")}</p>
              )}
            </div>
          )}

          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold">{tr("Same Day delivery")}</legend>
            <div className="flex items-center gap-2">
              <Switch
                id="shipping-same-day"
                checked={draft?.sameDayEnabled ?? false}
                disabled={locked || loading || draft?.mode === "free_all" || !draft}
                onCheckedChange={(checked) =>
                  setDraft((current) => (current ? { ...current, sameDayEnabled: checked === true } : current))
                }
              />
              <Label htmlFor="shipping-same-day">{tr("Enable Same Day")}</Label>
            </div>

            <div className="space-y-1">
              <Label htmlFor="shipping-cutoff">{tr("Cutoff (Kuwait time)")}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="shipping-cutoff"
                  type="time"
                  dir="ltr"
                  className="max-w-[10rem]"
                  value={draft?.sameDayCutoffTime ?? "13:00"}
                  disabled={locked || loading || draft?.mode === "free_all" || !draft}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, sameDayCutoffTime: event.target.value } : current,
                    )
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {tr("Local time")}: {formatCutoffTime(draft?.sameDayCutoffTime ?? "13:00", "en")}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-sm font-semibold">{tr("Days Same Day runs")}</span>
              <div className="flex flex-wrap gap-3">
                {WEEKDAYS.map((day, index) => {
                  const checked = draft?.sameDayDays.includes(index) ?? false;
                  return (
                    <span key={day} className="flex items-center gap-1.5">
                      <input
                        id={"shipping-day-" + index}
                        type="checkbox"
                        checked={checked}
                        disabled={locked || loading || draft?.mode === "free_all" || !draft}
                        onChange={(event) => {
                          const days = new Set(draft?.sameDayDays ?? []);
                          if (event.target.checked) days.add(index);
                          else days.delete(index);
                          setDays([...days]);
                        }}
                      />
                      <Label htmlFor={"shipping-day-" + index}>{tr(day)}</Label>
                    </span>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">{tr("Leave every day unchecked to never offer Same Day.")}</p>
              <p className="text-xs text-muted-foreground">{tr("A closing time of 00:00 means Same Day is never available.")}</p>
            </div>

            <p className={cn("text-xs text-muted-foreground")}>
              {tr("Next Day delivery: KD 1.250")} · {tr("Same Day delivery: KD 1.500")}
            </p>
          </fieldset>
        </div>
      )}
    </Card>
  );
}

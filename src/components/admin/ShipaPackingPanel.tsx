import { useAdminText } from "@/lib/adminText";
import { useI18n } from "@/lib/i18n";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { PackageCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Order } from "@/lib/db";
import {
  canReviewPacking,
  createPacking,
  getPackingReceipt,
  packingReasonLabels,
  previewPacking,
  readPacking,
  setPackingReceipt,
  subscribePackingReceipts,
  type PackingPreview,
  type PackingReceipt,
} from "./ShipaPackingApi";

const parcelFields = {
  weightKg: "Weight (kg)",
  lengthCm: "Length (cm)",
  widthCm: "Width (cm)",
  heightCm: "Height (cm)",
} as const;
type ParcelField = keyof typeof parcelFields;

const pricingReasons = new Set<PackingPreview["reasons"][number]>([
  "catalog_price_mismatch", "coupon_requires_review", "discount_mismatch",
]);

const receiptMessages: Record<PackingReceipt["status"], string> = {
  created: "Sandbox shipment created.",
  not_started: "Shipa recorded a shipment, but this request did not start dispatch. Check its saved status.",
  uncertain: "Booking could not be confirmed. Reconcile the shipment before attempting another booking.",
};
const stateLabels = {
  queued: "Queued",
  submitting: "Submitting",
  created: "Created",
  rejected: "Rejected",
  needs_review: "Needs review",
  unknown: "Unknown",
};

/**
 * The confirmed delivery speed of a frozen order.
 *
 * A distant area is labelled as standard delivery: the rate is the ordinary
 * one there, only the time differs. A legacy order has no confirmed speed
 * and shows no delivery at all.
 */
function deliverySpeedLabel(
  speed: string,
  snapshot: Record<string, unknown> | null,
  t: (key: string) => string,
): string {
  if (snapshot?.far === true) return t("shipping.choices.standard");
  return speed === "same_day" ? t("shipping.choices.sameDay") : t("shipping.choices.nextDay");
}

export function ShipaPackingPanel({ order, initiallyOpen }: { order: Order; initiallyOpen: boolean }) {
  const tr = useAdminText();
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const [fields, setFields] = useState({ weightKg: "", lengthCm: "", widthCm: "", heightCm: "" });
  const [preview, setPreview] = useState<{ result: PackingPreview; updatedAt: string } | null>(null);
  const [reason, setReason] = useState("");
  const [packed, setPacked] = useState(false);
  const [acknowledgePricing, setAcknowledgePricing] = useState(false);
  const receipt = useSyncExternalStore(subscribePackingReceipts, () => getPackingReceipt(order.id), () => null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"preview" | "create" | "read" | null>(null);
  const requestInFlight = useRef(false);

  const parcel = {
    count: 1 as const,
    weightKg: Number(fields.weightKg),
    dimensionsCm: {
      lengthCm: Number(fields.lengthCm), widthCm: Number(fields.widthCm), heightCm: Number(fields.heightCm),
    },
  };
  const validParcel = [parcel.weightKg, ...Object.values(parcel.dimensionsCm)]
    .every((value) => Number.isFinite(value) && value > 0);
  const eligible = canReviewPacking(order);
  const currentPreview = preview?.updatedAt === order.updatedAt ? preview?.result : undefined;
  const destination = currentPreview?.destination;
  const reviewable = !!destination && (currentPreview?.reasons.every((item) => pricingReasons.has(item)) ?? false);
  const ready = eligible && validParcel && currentPreview && reviewable &&
    packed && acknowledgePricing && reason.trim() !== "";

  function resetReview() {
    setPreview(null);
    setPacked(false);
    setAcknowledgePricing(false);
    setStatus("");
  }

  async function review() {
    if (requestInFlight.current || !eligible || !validParcel || getPackingReceipt(order.id)) return;
    requestInFlight.current = true;
    setBusy("preview");
    resetReview();
    try {
      const result = await previewPacking(order.id, parcel);
      if (result) setPreview({ result, updatedAt: order.updatedAt });
      else setStatus("Shipa could not review the parcel. Check the sandbox settings and try the review again.");
    } finally {
      requestInFlight.current = false;
      setBusy(null);
    }
  }

  async function book() {
    if (requestInFlight.current || !ready || !currentPreview) return;
    if (getPackingReceipt(order.id)) return;
    requestInFlight.current = true;
    setBusy("create");
    setStatus("");
    // A lost acknowledgement can follow a committed booking. Lock before sending.
    setPackingReceipt(order.id, { status: "uncertain" });
    try {
      const result = await createPacking(order.id, parcel, currentPreview, {
        reviewReason: reason.trim(), acknowledgePricing, packedConfirmed: true,
      });
      resetReview();
      if ("refusal" in result) {
        setPackingReceipt(order.id, null);
        setStatus(result.refusal);
      } else {
        setPackingReceipt(order.id, result.receipt);
      }
    } finally {
      requestInFlight.current = false;
      setBusy(null);
    }
  }

  async function checkStatus() {
    if (requestInFlight.current || !receipt) return;
    requestInFlight.current = true;
    setBusy("read");
    try {
      const result = await readPacking(order.id, receipt.shipmentId);
      // A local receipt alone cannot establish whether another request dispatched.
      // The manual booking RPC rechecks all durable submission markers.
      if (receipt.status === "not_started" && result?.attemptCount === 0 &&
        (result.state === "queued" || result.state === "needs_review")) {
        resetReview();
        setOpen(true);
        setPackingReceipt(order.id, null);
        setStatus("Dispatch did not start. Review the parcel again before booking.");
      } else if (result?.state === "created" && result.shipaRef) {
        const created = { ...receipt, status: "created" as const, reference: result.shipaRef };
        setPackingReceipt(order.id, created);
        setStatus("");
      } else {
        setStatus(result
          ? `Saved shipment state: ${stateLabels[result.state]}.`
          : "Shipa could not confirm the saved shipment state.");
      }
    } finally {
      requestInFlight.current = false;
      setBusy(null);
    }
  }

  if (!eligible && !receipt) return null;
  if (!open && !receipt) {
    return (
      <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
        <PackageCheck className="mr-2 h-4 w-4" aria-hidden="true" />
        {tr("Ready for Pickup")}
      </Button>
    );
  }

  return (
    <section className="min-w-0 space-y-4 rounded-xl border border-border p-4" aria-labelledby={id}>
      <div className="space-y-1">
        <h3 id={id} className="font-semibold">{tr("Ready for Pickup")}</h3>
        <p className="text-sm text-muted-foreground">{tr("Shipa sandbox · One parcel")}</p>
      </div>

      {receipt ? (
        <div className="space-y-3 text-sm">
          <p role="status">{busy === "create" ? tr("Creating sandbox shipment...") : receiptMessages[receipt.status]}</p>
          {receipt.reference && <p className="break-all">{tr("Shipa reference:")} {receipt.reference}</p>}
          {busy !== "create" && receipt.status !== "created" && (
            <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={!!busy} onClick={checkStatus}>
              {busy === "read" ? tr("Checking shipment…") : tr("Check shipment status")}
            </Button>
          )}
          {busy !== "create" && receipt.status === "uncertain" && !receipt.shipmentId && (
            <p className="text-muted-foreground">{tr("Find this order by order number in Shipa sandbox operations to reconcile it.")}</p>
          )}
        </div>
      ) : (
        <>
          <p className="break-words text-sm">
            <span className="font-medium">{tr("Order destination")}</span>{" "}
            {[order.customerName, order.customerPhone, ...new Set([order.governorate, order.city, order.area]),
              order.block && `Block ${order.block}`, order.street && `Street ${order.street}`,
              order.building && `Building ${order.building}`, order.addressLine].filter(Boolean).join(", ")}
          </p>
          {order.deliverySpeed && (
            <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-sm">
              <p className="font-medium">{t("shipping.checkout.speed")}</p>
              <p>{deliverySpeedLabel(order.deliverySpeed, order.shippingPolicySnapshot, t)}</p>
              <p>
                {t("shipping.checkout.fee")}: {order.deliveryFee > 0 ? `KD ${order.deliveryFee.toFixed(3)}` : t("shipping.offer.free")}
              </p>
              {order.shippingPolicySnapshot?.far === true && (
                <p className="text-muted-foreground">{t("shipping.choices.far")}</p>
              )}
            </div>
          )}
          <fieldset disabled={!!busy} className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-4">
            <legend className="mb-2 text-sm font-medium">{tr("Packed parcel measurements")}</legend>
            {(Object.keys(parcelFields) as ParcelField[]).map((field) => (
              <div key={field} className="min-w-0 space-y-1.5">
                <Label htmlFor={`${id}-${field}`}>{parcelFields[field]}</Label>
                <Input id={`${id}-${field}`} type="number" step="any" min="0" inputMode="decimal"
                  value={fields[field]} onChange={(event) => {
                    setFields({ ...fields, [field]: event.target.value });
                    resetReview();
                  }} />
              </div>
            ))}
          </fieldset>
          <Button type="button" variant="outline" className="w-full sm:w-auto"
            disabled={!!busy || !validParcel || !eligible} onClick={review}>
            {busy === "preview" ? tr("Reviewing parcel…") : tr("Review parcel")}
          </Button>

          {currentPreview && (
            <div className="space-y-3 border-t border-border pt-4 text-sm">
              {currentPreview.accepted ? <p role="status">{tr("Shipa reviewed the parcel and destination.")}</p> : (
                <ul className="list-disc space-y-1 pl-5" aria-label={tr("Shipa review findings")}>
                  {currentPreview.reasons.map((item) => <li key={item}>{packingReasonLabels[item]}</li>)}
                </ul>
              )}
              {destination && (
                <div>
                  <p className="font-medium">{tr("Shipa preview destination")}</p>
                  <p dir="auto" className="break-words">{destination.city}</p>
                  <p dir="auto" className="break-words">{destination.address}</p>
                </div>
              )}
              {reviewable && (
                <fieldset disabled={!!busy} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-reason`}>{tr("Review reason")}</Label>
                    <Textarea id={`${id}-reason`} rows={2} maxLength={1000} value={reason}
                      onChange={(event) => setReason(event.target.value)} />
                  </div>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={acknowledgePricing}
                      onChange={(event) => setAcknowledgePricing(event.target.checked)} />
                    {tr("I reviewed the paid pricing, discounts and totals.")}
                  </label>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={packed}
                      onChange={(event) => setPacked(event.target.checked)} />
                    {tr("I checked the destination and confirm the parcel is packed for pickup.")}
                  </label>
                  <Button type="button" className="w-full sm:w-auto" disabled={!!busy || !ready} onClick={book}>
                    {busy === "create" ? tr("Creating sandbox shipment…") : tr("Create sandbox shipment")}
                  </Button>
                </fieldset>
              )}
            </div>
          )}
        </>
      )}
      {status && <p role="status" className="text-sm">{tr(status)}</p>}
    </section>
  );
}

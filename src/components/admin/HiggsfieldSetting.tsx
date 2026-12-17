import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { soulStyleId, type Field } from "@/lib/higgsfieldLanding";

export function HiggsfieldSetting({ field, value, onChange }: {
  field: Field; value: unknown; onChange: (value: unknown) => void;
}) {
  const id = useId();
  const { lang } = useI18n();
  const text = (en: string, ar: string) => lang === "ar" ? ar : en;
  const required = field.required === "required" && !field.nullable;
  const clearValue = field.nullable ? null : undefined;
  const options = field.options?.length ? field.options : field.type === "bool" ? [true, false] : [];
  const selectClass = "w-full rounded-md border border-input bg-background p-2";
  let control;

  if (options.length && field.type !== "object_array") {
    const multiple = field.type === "string_array";
    const selected = options.findIndex((option) => option === value);
    control = (
      <select id={id} className={selectClass} required={required} multiple={multiple}
        value={multiple ? options.flatMap((option, index) => Array.isArray(value) && value.includes(option) ? [String(index)] : []) : value === null ? "null" : selected < 0 ? "" : String(selected)}
        onChange={(event) => {
          const key = event.currentTarget.value;
          onChange(multiple ? [...event.currentTarget.selectedOptions].map((option) => options[Number(option.value)])
            : key === "null" ? null : key ? options[Number(key)] : undefined);
        }}>
        {!multiple && <option value="">{text("Choose a value", "اختر قيمة")}</option>}
        {!multiple && field.nullable && <option value="null">{text("None", "بلا قيمة")}</option>}
        {options.map((option, index) => <option key={index} value={index}>
          {typeof option === "boolean" ? option ? text("Yes", "نعم") : text("No", "لا") : String(option)}
        </option>)}
      </select>
    );
  } else if (field.type === "string_array" || field.type === "object_array") {
    const areaValue = typeof value === "string" ? value : value == null ? "" : JSON.stringify(value, null, 2);
    control = <Textarea id={id} required={required} rows={3} dir="ltr" value={areaValue}
      onChange={(event) => onChange(event.currentTarget.value || clearValue)}
      placeholder={field.type === "string_array" ? '["…"]' : '[{"…": "…"}]'} />;
  } else {
    control = <Input id={id} required={required} type={field.type === "number" ? "number" : "text"}
      step={field.type === "number" ? "any" : undefined}
      min={field.type === "number" ? field.min : undefined} max={field.type === "number" ? field.max : undefined}
      minLength={field.type === "string" ? field.min : undefined} maxLength={field.type === "string" ? field.max : undefined}
      pattern={field.format === "soul_style_id" ? soulStyleId.source : undefined}
      value={value == null || Number.isNaN(value) ? "" : String(value)}
      onChange={(event) => {
        const input = event.currentTarget;
        if (input.value === "" && !input.validity.badInput) onChange(clearValue);
        else onChange(field.type === "number" ? input.valueAsNumber : input.value);
      }} />;
  }

  return <div className="min-w-0 space-y-1">
    <label className="block break-words text-sm font-medium" htmlFor={id}>{field.name}</label>
    {control}
    {field.nullable && options.length > 0 && field.type === "string_array" && (
      <button type="button" className="text-sm underline" disabled={value === null} onClick={() => onChange(null)}>
        {text("Set no value", "استخدم قيمة فارغة")}
      </button>
    )}
    {field.description && <p className="break-words text-xs text-muted-foreground">{field.description}</p>}
  </div>;
}

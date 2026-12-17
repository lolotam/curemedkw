import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/theme";
import { useI18n } from "@/lib/i18n";
import { useAdminText } from "@/lib/adminText";

export function AdminPreferences() {
  const { lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const tr = useAdminText();
  const arabic = lang === "ar";
  const dark = theme === "dark";
  const languageLabel = arabic ? "Switch to English" : "التبديل إلى العربية";
  const themeLabel = tr(dark ? "Switch to light mode" : "Switch to dark mode");
  const Icon = dark ? Sun : Moon;
  const control = "grid h-9 w-9 place-items-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="inline-flex shrink-0 items-center rounded-lg border border-border bg-background text-foreground">
      <button type="button" className={control} onClick={() => setLang(arabic ? "en" : "ar")}
        title={languageLabel} aria-label={languageLabel} lang={arabic ? "en" : "ar"}>
        <span className="text-sm font-semibold">{arabic ? "EN" : "ع"}</span>
      </button>
      <span aria-hidden className="h-4 w-px bg-border" />
      <button type="button" className={control} onClick={toggle} title={themeLabel} aria-label={themeLabel}>
        <Icon aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}

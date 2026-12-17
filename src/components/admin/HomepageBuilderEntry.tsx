import { ArrowUpRight, LayoutTemplate } from "lucide-react";
import { Link } from "react-router-dom";
import { HOME_EDITOR_PATH } from "@/lib/landingBuilder";
import { useI18n } from "@/lib/i18n";

export function HomepageBuilderEntry() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  return (
    <Link to={HOME_EDITOR_PATH} className="mb-6 flex items-center gap-3 rounded-xl border border-brand/30 bg-brand/10 p-4 text-start hover:bg-brand/15">
      <LayoutTemplate aria-hidden="true" size={22} className="shrink-0 text-brand" />
      <span className="flex-1">
        <strong className="block">{ar ? "محرّر صفحة كيورميد الرئيسية" : "CureMed homepage editor"}</strong>
        <span className="text-sm text-muted-foreground">{ar ? "عدّل الأقسام والترويسة والتذييل، وعاين المسودة باللغتين." : "Edit sections, header and footer, and preview the draft in both languages."}</span>
      </span>
      <ArrowUpRight aria-hidden="true" size={19} className="shrink-0 text-brand" />
    </Link>
  );
}

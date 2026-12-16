// Only the small formatting vocabulary exposed in MailEditor is interpreted.
// Escape source fragments exactly once. Never accept arbitrary HTML from a client.
const marks = /\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\+\+([^+\n]+)\+\+/g;

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function inline(text: string): string {
  let start = 0;
  const parts: string[] = [];
  for (const match of text.matchAll(marks)) {
    const [raw, label, link, bold, italic, underline] = match;
    parts.push(escapeText(text.slice(start, match.index)));
    if (link && URL.canParse(link) && ["http:", "https:"].includes(new URL(link).protocol)) {
      parts.push('<a href="' + escapeText(new URL(link).href) + '">' + escapeText(label) + "</a>");
    } else if (bold) parts.push("<strong>" + escapeText(bold) + "</strong>");
    else if (italic) parts.push("<em>" + escapeText(italic) + "</em>");
    else if (underline) parts.push("<u>" + escapeText(underline) + "</u>");
    else parts.push(escapeText(raw));
    start = match.index + raw.length;
  }
  return parts.join("") + escapeText(text.slice(start));
}

export function formatOrderMail(text: string): string {
  const html = ['<div dir="auto" style="white-space:pre-wrap">'];
  let list = "";
  for (const line of text.split(/\r?\n/)) {
    const bullet = /^(-|\d+\.) (.*)$/.exec(line);
    const group = bullet ? (bullet[1] === "-" ? "ul" : "ol") : "";
    if (group !== list) {
      if (list) html.push("</" + list + ">");
      if (group) html.push("<" + group + ">");
      list = group;
    }
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (bullet) html.push("<li>" + inline(bullet[2]) + "</li>");
    else if (heading) {
      const tag = "h" + (heading[1].length + 1);
      html.push("<" + tag + ">" + inline(heading[2]) + "</" + tag + ">");
    } else if (line.startsWith("> ")) html.push("<blockquote>" + inline(line.slice(2)) + "</blockquote>");
    else html.push(inline(line) + "<br>");
  }
  if (list) html.push("</" + list + ">");
  return html.join("") + "</div>";
}

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MailEditor, MailPreview } from "./MailEditor";
import { attachmentError } from "./attachments";

vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: {} }));

it("previews the supported formatting, escaping HTML and leaving unsafe links as text", () => {
  const { container } = render(<MailPreview body={`# Heading
**bold** *italic* ++underlined++
- One
- Two
1. Ordered
> Quote
[Safe](https://example.test/)
[Unsafe](javascript:alert)
<img src="https://example.test/pixel">`} />);
  expect(screen.getByRole("heading", { name: "Heading" })).toBeInTheDocument();
  expect(screen.getByText("bold").tagName).toBe("STRONG");
  expect(screen.getByText("italic").tagName).toBe("EM");
  expect(screen.getByText("underlined").tagName).toBe("U");
  expect(screen.getAllByRole("list")).toHaveLength(2);
  expect(screen.getByText("Quote").tagName).toBe("BLOCKQUOTE");
  expect(screen.getByRole("link", { name: "Safe" })).toHaveAttribute("href", "https://example.test/");
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(container.querySelector("img")).toBeNull();
  expect(container).toHaveTextContent("[Unsafe](javascript:alert)");
});

it("formats selected text as Markdown without interpreting raw HTML", () => {
  const onChange = vi.fn();
  render(<MailEditor value="Hello world" onChange={onChange} disabled={false} label="Message" />);
  const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;
  textarea.setSelectionRange(6, 11);
  fireEvent.click(screen.getByRole("button", { name: "Bold" }));
  expect(onChange).toHaveBeenCalledWith("Hello **world**");
});

it("checks the aggregate file size and mirrors the supported extension allowlist", () => {
  expect(attachmentError([{ name: "voice.m4a", size: 4_000_000 }, { name: "clip.mov", size: 6_000_000 }])).toBe("");
  expect(attachmentError([{ name: "a.pdf", size: 9_000_000 }, { name: "b.png", size: 1_000_001 }])).toMatch(/10 MB/);
  expect(attachmentError([{ name: "script.html", size: 100 }])).toMatch(/unsupported/);
  expect(attachmentError(Array.from({ length: 11 }, () => ({ name: "a.pdf", size: 1 })))).toMatch(/up to 10/);
});

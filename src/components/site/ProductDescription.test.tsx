import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ProductDescription } from "./ProductDescription";

it("renders product copy as headings, paragraphs and native lists without a second page title", () => {
  const text = "# Heel Balm\r\n## الوصف\r\n**العناية** اليومية\r\n\r\n- أ\r\n- ب\r\n---\r\n### Steps\r\n1. First\r\n2. Second";
  const { container } = render(<ProductDescription text={text} />);
  expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  expect(screen.getByRole("heading", { name: "الوصف" })).toBeInTheDocument();
  expect(container.querySelector("strong")).toHaveTextContent("العناية");
  expect(container.querySelectorAll("ul li")).toHaveLength(2);
  expect(container.querySelectorAll("ol li")).toHaveLength(2);
  expect(container.textContent).not.toMatch(/##|\*\*|---/);
});

it("preserves literal HTML as text and skips empty descriptions", () => {
  const { container, rerender } = render(<ProductDescription text={'<img src="photo"> &nbsp; *test*'} />);
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toContain('<img src="photo">');
  expect(container.querySelector("em")).toHaveTextContent("test");
  rerender(<ProductDescription text="  " />);
  expect(container).toBeEmptyDOMElement();
});

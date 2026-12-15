// @vitest-environment jsdom

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MerchantLogo } from "./merchant-logo";

describe("MerchantLogo", () => {
  it("shows Plaid's logo, hidden from screen readers since the name is beside it", () => {
    const { container } = render(
      <MerchantLogo name="Green Grocer" logoUrl="https://logos.example/grocer.png" />
    );
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("https://logos.example/grocer.png");
    expect(image.getAttribute("alt")).toBe("");
  });

  it("shows the name's first letter when there is no logo", () => {
    const { container } = render(<MerchantLogo name="  green grocer" logoUrl={null} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("G");
  });

  it("falls back to the letter when the logo does not load", () => {
    const { container } = render(
      <MerchantLogo name="Green Grocer" logoUrl="https://logos.example/missing.png" />
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("G");
  });
});

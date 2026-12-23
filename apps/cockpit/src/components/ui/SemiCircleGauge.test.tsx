import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SemiCircleGauge } from "./SemiCircleGauge";

describe("SemiCircleGauge", () => {
  afterEach(cleanup);

  it("renders a meter with accessible range, value, label, and sublabel", () => {
    render(
      <SemiCircleGauge
        label="Processor"
        value={42.4}
        displayValue="42%"
        sublabel="8 cores"
        icon={<span data-testid="gauge-icon" />}
      />
    );

    const meter = screen.getByRole("meter", { name: "Processor" });
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(meter).toHaveAttribute("aria-valuenow", "42");
    expect(meter).not.toHaveAttribute("data-high", "true");
    expect(meter).not.toHaveAttribute("data-unavailable", "true");
    expect(screen.getByText("Processor")).toBeInTheDocument();
    expect(screen.getByText("42%")).toBeInTheDocument();
    expect(screen.getByText("8 cores")).toBeInTheDocument();
    expect(screen.getByTestId("gauge-icon")).toBeInTheDocument();
  });

  it("clamps out-of-range values to 0..100", () => {
    const { rerender } = render(
      <SemiCircleGauge label="Memory" value={145} displayValue="100%" />
    );
    expect(screen.getByRole("meter", { name: "Memory" })).toHaveAttribute("aria-valuenow", "100");

    rerender(<SemiCircleGauge label="Memory" value={-12} displayValue="0%" />);
    expect(screen.getByRole("meter", { name: "Memory" })).toHaveAttribute("aria-valuenow", "0");
  });

  it("marks high utilization with data-high when value is 90 or above", () => {
    const { rerender } = render(
      <SemiCircleGauge label="Processor" value={89} displayValue="89%" />
    );
    expect(screen.getByRole("meter", { name: "Processor" })).not.toHaveAttribute("data-high", "true");

    rerender(<SemiCircleGauge label="Processor" value={90} displayValue="90%" />);
    expect(screen.getByRole("meter", { name: "Processor" })).toHaveAttribute("data-high", "true");
  });

  it("marks unavailable gauges with data-unavailable and renders N/A", () => {
    render(
      <SemiCircleGauge
        label="Graphics"
        value={null}
        displayValue="0%"
        unavailable
      />
    );

    const meter = screen.getByRole("meter", { name: "Graphics" });
    expect(meter).toHaveAttribute("data-unavailable", "true");
    expect(meter).not.toHaveAttribute("aria-valuenow");
    expect(meter).toHaveAttribute("aria-valuetext", "Not available");
    expect(meter).not.toHaveAttribute("data-high", "true");
    expect(screen.getByText("N/A")).toBeInTheDocument();
  });
});

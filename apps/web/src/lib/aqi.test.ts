import { describe, expect, it } from "vitest";
import { categoryFor, categoryColor, SCALE_LABEL, POLLUTANT_ORDER } from "./aqi";

describe("categoryFor", () => {
  it("maps US categories at boundaries", () => {
    expect(categoryFor(12, "us")?.label).toBe("Good");
    expect(categoryFor(51, "us")?.label).toBe("Moderate");
    expect(categoryFor(120, "us")?.label).toBe("Unhealthy for sensitive groups");
    expect(categoryFor(160, "us")?.label).toBe("Unhealthy");
    expect(categoryFor(250, "us")?.label).toBe("Very unhealthy");
    expect(categoryFor(350, "us")?.label).toBe("Hazardous");
  });

  it("maps Indian NAQI categories", () => {
    expect(categoryFor(30, "in")?.label).toBe("Good");
    expect(categoryFor(80, "in")?.label).toBe("Satisfactory");
    expect(categoryFor(150, "in")?.label).toBe("Moderate");
    expect(categoryFor(250, "in")?.label).toBe("Poor");
    expect(categoryFor(350, "in")?.label).toBe("Very poor");
    expect(categoryFor(450, "in")?.label).toBe("Severe");
  });

  it("returns null for missing values and keeps hex colors", () => {
    expect(categoryFor(null, "us")).toBeNull();
    expect(categoryFor(undefined, "us")).toBeNull();
    expect(categoryFor(60, "us")?.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });
});

describe("categoryColor", () => {
  it("falls back to a neutral color", () => {
    expect(categoryColor(null, "us")).toBe("#8899AA");
    expect(categoryColor(10, "us")).toBe("#00E400");
  });
});

describe("constants", () => {
  it("labels both scales and orders pollutants", () => {
    expect(SCALE_LABEL.us).toBe("US AQI");
    expect(SCALE_LABEL.in).toBe("Indian NAQI");
    expect(POLLUTANT_ORDER).toEqual(["pm25", "pm10", "no2", "o3", "so2", "co"]);
  });
});

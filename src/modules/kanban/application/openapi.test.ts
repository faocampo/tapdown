import { describe, expect, it } from "vitest";
import { curveOpenApiDocument } from "./openapi";

describe("Kanban OpenAPI contract", () => {
  it("publishes the Zod transition and forecast fields", () => {
    const document = curveOpenApiDocument();
    const transition = document.components.schemas.TransitionIssueInput as { properties?: Record<string, unknown>; required?: string[] };
    const forecast = document.components.schemas.ForecastInput as { properties?: Record<string, unknown> };
    expect(transition.required).toEqual(expect.arrayContaining(["toStateId", "expectedVersion"]));
    expect(transition.properties).toHaveProperty("override");
    expect(forecast.properties).toEqual(expect.objectContaining({ mode: expect.any(Object), simulations: expect.any(Object), seed: expect.any(Object) }));
  });
});

import { describe, expect, it } from "vitest";
import { tailorCvUrl } from "./tailor-cv";

const id = "0b6f3c1e-8a4d-4f1b-9c2e-3d5a7b9c1e2f";

describe("tailorCvUrl", () => {
  it("points at the generator's import page", () => {
    expect(tailorCvUrl("http://127.0.0.1:3029", id)).toBe(
      `http://127.0.0.1:3029/jobs/import?id=${id}`,
    );
    expect(tailorCvUrl("http://127.0.0.1:3029/", id)).toBe(
      `http://127.0.0.1:3029/jobs/import?id=${id}`,
    );
    expect(tailorCvUrl("https://cv.example/app/", id)).toBe(
      `https://cv.example/app/jobs/import?id=${id}`,
    );
  });

  it("is off when unset or not an http(s) URL", () => {
    expect(tailorCvUrl(undefined, id)).toBeNull();
    expect(tailorCvUrl("", id)).toBeNull();
    expect(tailorCvUrl("javascript:alert(1)", id)).toBeNull();
    expect(tailorCvUrl("not a url", id)).toBeNull();
  });
});

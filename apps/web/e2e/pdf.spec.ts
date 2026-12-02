import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

// A PDF attached in the chat: the web app extracts and stores it, the mock model ingests its
// text (`<attached-pdf>` block) and saves an assessment; the file opens from the chat and the job.

const fixture = (name: string) => resolve(import.meta.dirname, "../../../fixtures/pdf", name);
const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true });

async function attachAndSend(page: Page, file: string, text: string) {
  await page.locator('input[type="file"]').setInputFiles(fixture(file));
  await expect(visible(page, "form").getByText(file)).toBeVisible();
  const input = page.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await input.fill(text);
  await input.press("Enter");
}

test("an attached PDF listing is saved as a pdf source and its file kept", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  await attachAndSend(page, "listing.pdf", "Is this one worth it?");

  const user = visible(page, '[data-role="user"]').last();
  await expect(user).toContainText("listing.pdf");
  await expect(user).toContainText("Is this one worth it?");
  await expect(user).not.toContainText("Northwind Robotics");
  const card = visible(page, '[aria-label="Saved assessment"]').last();
  await expect(card).toContainText("Saved · v1");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  const jobPath = await card.getByRole("link", { name: "Open job" }).getAttribute("href");

  // History from the agent shows the chip again (not the PDF text), linked to the stored file.
  await page.reload();
  const chip = visible(page, '[data-role="user"]').last().getByRole("link", {
    name: "Open listing.pdf",
  });
  const href = await chip.getAttribute("href");
  expect(href).toMatch(/^\/api\/uploads\/[0-9a-f-]{36}$/);
  await expect(visible(page, '[data-role="user"]').last()).not.toContainText("Northwind Robotics");
  const file = await request.get(href ?? "");
  expect(file.headers()["content-type"]).toBe("application/pdf");
  expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");

  await page.goto(jobPath ?? "/jobs");
  const sources = page.getByRole("region", { name: "Sources" });
  await expect(sources).toContainText("Attached PDF");
  await expect(sources.getByRole("link", { name: "Open PDF" })).toHaveAttribute("href", href ?? "");
});

test("a PDF without a text layer is refused and stays in the composer", async ({ page }) => {
  await page.goto("/");
  await attachAndSend(page, "scanned.pdf", "Check this one");

  await expect(visible(page, "form").getByRole("alert")).toContainText("no selectable text");
  await expect(
    page.getByRole("textbox", { name: "Message" }).filter({ visible: true }),
  ).toHaveValue("Check this one");
  await expect(visible(page, '[data-role="user"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();

  await visible(page, "form").getByRole("button", { name: "Remove scanned.pdf" }).click();
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
});

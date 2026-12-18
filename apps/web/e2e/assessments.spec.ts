import { expect, type Page, test } from "@playwright/test";

// Brief steps 1–2 with the mock model: paste → assessment saved automatically as the job's
// current version (no approval); a re-assessment becomes v2 and v1 stays as history.

const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true });

/** Sends a message and waits until the reply has finished streaming. */
async function send(page: Page, text: string) {
  const input = page.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await input.fill(text);
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(input).toHaveValue("");
}

test("assessments save without approval and keep earlier versions", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);

  const listing = "Listing: Staff Data Engineer at Globex Analytics, remote within the EU.";
  await send(page, listing);
  const card = visible(page, '[aria-label="Saved assessment"]').last();
  await expect(card).toContainText("Saved · v1");
  await expect(card).not.toContainText("approved");
  const jobPath = await card.getByRole("link", { name: "Open job" }).getAttribute("href");
  expect(jobPath).toMatch(/^\/jobs\//);

  // The same listing again re-assesses the same job.
  await send(page, listing);
  await expect(visible(page, '[data-role="assistant"]').last()).toContainText(
    "Mock reply: save_job_draft v2",
  );

  await page.goto("/jobs?tab=active");
  const row = page
    .getByRole("table", { name: "Jobs" })
    .getByRole("row")
    .filter({ has: page.locator(`a[href="${jobPath}"]`) });
  await expect(row).toContainText("Mock headline: listing read, pay unknown");
  await expect(row).toContainText("Investigate further");
  await expect(row).not.toContainText("approv");

  await row.getByRole("link").click();
  await expect(page.getByLabel("Current assessment")).toContainText("Assessment v2");
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  // Past versions stay hidden until asked for.
  const history = page.getByLabel("Version history");
  await expect(history).toContainText("1 earlier");
  // Other specs share the database and may change the profile: match any version.
  await expect(history).not.toContainText(/profile v\d+/);
  await history.getByRole("button", { name: /Version history/ }).click();
  await expect(history).toContainText("v1");
  await expect(history).toContainText(/profile v\d+/);
  await expect(page.getByLabel("Sources")).toContainText("Pasted text");
});

test("shows the listing's salary in the chat, the job list and the job page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);

  await send(page, "Listing: Backend Engineer at Initech Payments. Salary EUR 70,000 – 80,000.");
  const salary = "Salary: EUR 70,000 – 80,000";
  const card = visible(page, '[aria-label="Saved assessment"]').last();
  await expect(card).toContainText(salary);
  const jobPath = await card.getByRole("link", { name: "Open job" }).getAttribute("href");

  await page.goto("/jobs?tab=active");
  const row = page
    .getByRole("table", { name: "Jobs" })
    .getByRole("row")
    .filter({ has: page.locator(`a[href="${jobPath}"]`) });
  // The listing facts' pay chip (mock extractor), compact.
  const chips = row.getByRole("list", { name: "At a glance" });
  await expect(chips).toContainText("€70k – 80k");

  await row.getByRole("link", { name: "Backend Engineer" }).click();
  const glance = page.getByRole("region", { name: "At a glance (job)" });
  await expect(glance).toContainText("€70k – 80k");
  await glance.getByRole("button", { name: "From the listing" }).click();
  await expect(glance).toContainText("EUR 70,000 – 80,000");
});

test("shows work mode and pay chips for a remote listing", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  await send(
    page,
    "Listing: Chip Check Developer at Quiverfield.\nFully remote, work from anywhere in the world.\nPay: USD 150,000 – 180,000 a year. We write TypeScript.",
  );
  const card = visible(page, '[aria-label="Saved assessment"]').last();
  const jobPath = await card.getByRole("link", { name: "Open job" }).getAttribute("href");
  await page.goto(jobPath ?? "/jobs");
  const glance = page.getByRole("region", { name: "At a glance (job)" });
  await expect(glance).toContainText("Remote · anywhere");
  await expect(glance).toContainText("$150k – 180k");
  await expect(glance).toContainText("TypeScript");
});

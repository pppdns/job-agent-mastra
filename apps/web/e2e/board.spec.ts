import { expect, type Page, test } from "@playwright/test";

// The pipeline board: a job moves between columns through its status menu, interview rounds
// are tracked on the card, and the job page holds a note edited only through Edit → Save. Jobs
// with an action label sit in the "Needs action" lane, in their status column.

const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true });

/** One status column of a board lane ("Other jobs" by default). */
const cell = (page: Page, status: string, lane = "Other jobs") =>
  page
    .getByRole("region", { name: lane, exact: true })
    .getByRole("region", { name: status, exact: true })
    .filter({ visible: true });

/** Saves a listing through the mock copilot and shortlists it from the jobs list. */
async function shortlistListing(page: Page, listing: string, company: string) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  const input = page.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await input.fill(listing);
  await input.press("Enter");
  await expect(visible(page, '[data-role="assistant"]').last()).toContainText(
    "Mock reply: save_job_draft v1",
  );
  await page.goto(`/jobs?tab=active&q=${encodeURIComponent(company)}`);
  const row = page.getByRole("table", { name: "Jobs" }).getByRole("row").filter({
    hasText: company,
  });
  await row.getByRole("button", { name: /^Status of / }).click();
  await page.getByRole("menuitemradio", { name: "Shortlisted" }).click();
  await expect(row.getByRole("button", { name: /^Status of / })).toHaveText("Shortlisted");
}

test("the sidebar's Jobs item opens the board", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Jobs", exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/jobs\/board$/);
  await expect(
    page.getByRole("navigation", { name: "Jobs view" }).getByRole("link", { name: "Board" }),
  ).toHaveAttribute("aria-current", "page");
});

test("track interview rounds on the board and keep a note on the job", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  const input = page.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await input.fill("Listing: Routing Engineer at Orbit Freight, Lisbon office.");
  await input.press("Enter");
  await expect(visible(page, '[data-role="assistant"]').last()).toContainText(
    "Mock reply: save_job_draft v1",
  );

  // New jobs stay off the board; shortlisting puts the job in its first column.
  await page.goto("/jobs/board");
  const column = (name: string) => cell(page, name);
  // Cards only: the sidebar's chat list has an "Orbit Freight" item too.
  const card = page
    .locator("section[data-lane] li")
    .filter({ hasText: "Orbit Freight", visible: true });
  await expect(card).toHaveCount(0);
  await page.goto("/jobs?tab=active&q=Orbit+Freight");
  const row = page.getByRole("table", { name: "Jobs" }).getByRole("row").filter({
    hasText: "Orbit Freight",
  });
  await row.getByRole("button", { name: /^Status of / }).click();
  await page.getByRole("menuitemradio", { name: "Shortlisted" }).click();
  await expect(row.getByRole("button", { name: /^Status of / })).toHaveText("Shortlisted");
  await page
    .getByRole("navigation", { name: "Jobs view" })
    .getByRole("link", { name: "Board" })
    .click();
  await expect(
    column("Shortlisted").getByRole("listitem").filter({ hasText: "Orbit Freight" }),
  ).toBeVisible();
  await expect(card).toContainText("today");

  // Decided to apply: the card moves to its own column.
  await card.getByRole("button", { name: /^Status of / }).click();
  await page.getByRole("menuitemradio", { name: "To apply" }).click();
  await expect(
    column("To apply").getByRole("listitem").filter({ hasText: "Orbit Freight" }),
  ).toBeVisible();
  await expect(card).toContainText("Marked to apply");

  // Interviewing starts at round 1; set the total, then mark a round done.
  await card.getByRole("button", { name: /^Status of / }).click();
  await page.getByRole("menuitemradio", { name: "Interviewing" }).click();
  await expect(
    column("Interviewing").getByRole("listitem").filter({ hasText: "Orbit Freight" }),
  ).toBeVisible();
  const rounds = card.getByRole("button", { name: /^Interview rounds of / });
  await expect(rounds).toContainText("Round 1");
  await rounds.click();
  await page.getByRole("menuitem", { name: /Total rounds/ }).click();
  await page.getByRole("menuitemradio", { name: "4", exact: true }).click();
  await expect(rounds).toContainText("Round 1/4");
  await rounds.click();
  await page.getByRole("menuitem", { name: "Round 1 done" }).click();
  await expect(rounds).toContainText("Round 2/4");
  await expect(card.getByRole("img", { name: "Round 2 of 4" })).toBeVisible();

  // The note: Cancel with changes asks first; Save persists it, shown as Markdown.
  await card.getByRole("link").click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("region", { name: "Progress" }).filter({ visible: true }),
  ).toContainText("Moved to round 2 today");
  await page.getByRole("button", { name: "Add a note" }).filter({ visible: true }).click();
  const note = page.getByRole("textbox", { name: "Note" }).filter({ visible: true });
  await note.fill("Round 1: recruiter call. Round 2: system design on Friday.");
  await page.getByRole("button", { name: "Cancel" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(note).toHaveCount(0);
  await page.getByRole("button", { name: "Add a note" }).filter({ visible: true }).click();
  await note.fill("**Round 2**: system design on Friday.\nPrep: https://example.com/prep");
  await page.getByRole("button", { name: "Save" }).filter({ visible: true }).click();
  await expect(note).toHaveCount(0);
  await page.reload();
  const notes = page.getByRole("region", { name: "Notes" }).filter({ visible: true });
  await expect(notes).toContainText("Round 2: system design on Friday.");
  await expect(notes.locator('[data-streamdown="strong"]')).toHaveText("Round 2");
  await expect(notes.getByRole("link", { name: "https://example.com/prep" })).toHaveAttribute(
    "href",
    "https://example.com/prep",
  );
  await expect(notes.locator("br")).toHaveCount(1); // a newline stays a line break
  await expect(notes.getByRole("button", { name: "Edit" })).toBeVisible();
});

test("reorder cards within a column by their handle, and keep the order", async ({ page }) => {
  test.setTimeout(60_000);
  const companies = ["Quartzline Ferries", "Brambleworth Mills"];
  for (const company of companies) {
    await page.goto("/");
    await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
    const input = page.getByRole("textbox", { name: "Message" }).filter({ visible: true });
    await input.fill(`Listing: Dock Scheduler at ${company}, Porto office.`);
    await input.press("Enter");
    await expect(visible(page, '[data-role="assistant"]').last()).toContainText(
      "Mock reply: save_job_draft v1",
    );
    await page.goto(`/jobs?tab=active&q=${encodeURIComponent(company)}`);
    const row = page.getByRole("table", { name: "Jobs" }).getByRole("row").filter({
      hasText: company,
    });
    await row.getByRole("button", { name: /^Status of / }).click();
    await page.getByRole("menuitemradio", { name: "Shortlisted" }).click();
    await expect(row.getByRole("button", { name: /^Status of / })).toHaveText("Shortlisted");
  }

  // Shortlisted later sorts higher; other specs' cards may share the column.
  await page.goto("/jobs/board");
  const column = cell(page, "Shortlisted");
  const order = async () =>
    (await column.getByRole("listitem").allTextContents()).flatMap((text) =>
      companies.filter((c) => text.includes(c)),
    );
  await expect.poll(order).toEqual([companies[1], companies[0]]);

  // Keyboard: Space picks the card up, an arrow moves it, Space drops it.
  const handle = column
    .getByRole("listitem")
    .filter({ hasText: companies[0] })
    .getByRole("button", {
      name: "Reorder Dock Scheduler",
    });
  // The server-rendered cards show before hydration attaches the drag listeners, and each key
  // needs the previous one handled: wait for dnd-kit's live announcement after every press.
  const announced = (text: RegExp) => expect(page.getByText(text)).toBeAttached({ timeout: 1_000 });
  await expect(async () => {
    await handle.focus();
    await page.keyboard.press("Space");
    await announced(/is over position 2 of 2\.$/);
  }).toPass();
  await page.keyboard.press("ArrowUp");
  await announced(/is over position 1 of 2\.$/);
  await page.keyboard.press("Space");
  await expect.poll(order).toEqual(companies);

  // The new order shows at once; reload only once it is saved, or the reload aborts the save.
  await expect(column.getByRole("list").first()).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect.poll(order).toEqual(companies);
});

test("an action label moves the card into the Needs action lane, in its column", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await shortlistListing(
    page,
    "Listing: Yard Planner at Tidewell Cargo, Gdansk office.",
    "Tidewell Cargo",
  );
  await page.goto("/jobs/board");
  const card = (status: string, lane?: string) =>
    cell(page, status, lane).getByRole("listitem").filter({ hasText: "Tidewell Cargo" });
  await expect(card("Shortlisted")).toBeVisible();

  // Add a label marked as an action from the card's menu.
  await card("Shortlisted")
    .getByRole("button", { name: /^Status of / })
    .click();
  await page.getByRole("menuitem", { name: "Labels…" }).click();
  await page.getByRole("textbox", { name: "New label" }).fill("Ask for referral");
  await page.getByRole("button", { name: "Needs action", exact: true }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.press("Escape");
  const moved = card("Shortlisted", "Needs action");
  await expect(moved).toBeVisible();
  await expect(card("Shortlisted")).toHaveCount(0);
  await expect(
    moved.getByRole("list", { name: "Your labels" }).getByRole("listitem"),
  ).toHaveAttribute("data-action", "true");

  // Done: unmark it and the card goes back to the default lane.
  await moved.getByRole("button", { name: /^Status of / }).click();
  await page.getByRole("menuitem", { name: "Labels…" }).click();
  await page.getByRole("button", { name: "Needs action: Ask for referral" }).click();
  await page.keyboard.press("Escape");
  await expect(card("Shortlisted")).toBeVisible();
  await expect(card("Shortlisted", "Needs action")).toHaveCount(0);
});

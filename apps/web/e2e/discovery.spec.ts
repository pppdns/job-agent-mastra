import { expect, test } from "@playwright/test";

// Discovery on the fixture sources (fixtures/sources): a manual run stores screened jobs from
// every board with a fixture (cross-board duplicates merged), shows per-source results and what the screen
// dropped; loosening the settings re-screens and lets a dropped posting through; then the inbox
// tools: bulk Seen (out of New, into the Seen tab), Keep anyway, the company page and bulk dismiss.

test("run discovery, see screened jobs, loosen the screen", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/discovery");
  await page.getByRole("button", { name: "Run now" }).click();
  const runs = page.getByRole("table", { name: "Discovery runs" });
  const lastRun = page.getByRole("region", { name: "Last run" });
  await expect(lastRun).toContainText("Completed", { timeout: 30_000 });
  await expect(runs).toContainText("Himalayas");
  await expect(runs).toContainText("1 merged");
  // Mock triage scores every new job; the best get a full (mock) assessment; no email in e2e.
  await expect(runs).toContainText("We Work Remotely");
  await expect(runs).toContainText("YC Work at a Startup");
  await expect(runs).toContainText("7 triaged");
  await expect(runs).toContainText("7 assessed");
  await expect(runs).toContainText("no email: email not configured");
  // Nothing left to triage; "Assess more matches" runs the funnel without fetching.
  await expect(page.getByRole("button", { name: /Triage next batch · 0 waiting/ })).toBeDisabled();
  await page.getByRole("button", { name: /Assess more matches/ }).click();
  await expect(lastRun).toContainText("Assess only", { timeout: 30_000 });
  await expect(lastRun).toContainText("Completed");
  await expect(lastRun).toContainText("0 new jobs");

  const screened = page.getByRole("region", { name: "Screened out" });
  await expect(screened).toContainText("Software Engineering Intern");
  await expect(screened).toContainText('title contains "intern"');
  await expect(screened).toContainText("remote only from India, Philippines");
  await expect(screened).toContainText("remote only from Latin America");
  await expect(screened).toContainText("not remote, in San Francisco, CA, US");

  // One job for the posting found on both boards, with both source badges.
  await page.goto("/jobs?q=Quillfeather");
  const table = page.getByRole("table", { name: "Jobs" });
  const row = table.getByRole("row").filter({ hasText: "Quillfeather Health" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Himalayas");
  await expect(row).toContainText("LinkedIn");
  await expect(row).toContainText("We Work Remotely");
  await expect(row).toContainText("New");

  // New matches count on the Jobs nav item while they're New; opening one doesn't change that.
  const badge = page.getByLabel(/^\d+ new match/).filter({ visible: true });
  await expect(badge).toHaveText("7");
  await row.getByRole("link").first().click();
  await expect(page.getByText("Triage 88")).toBeVisible();
  // The listing link is a prominent button, even for a discovered job without a canonical URL.
  await expect(
    page
      .getByRole("list", { name: "Original listing" })
      .filter({ visible: true })
      .getByRole("link"),
  ).not.toHaveCount(0);
  await page.goto("/jobs?q=Pebblework");
  await expect(page.getByText(/No new jobs match/)).toBeVisible();
  await expect(badge).toHaveText("7");

  // A second run while nothing is new: everything is "seen before", no new jobs.
  await page.goto("/discovery");
  await page.getByRole("button", { name: "Run now" }).click();
  await expect(runs.getByRole("row")).toHaveCount(4, { timeout: 30_000 });
  await expect(runs.getByRole("row").nth(1)).toContainText("seen before");

  // Dropping "intern" from the excludes re-screens at once and lets the intern posting in.
  await page.goto("/settings/search");
  const excludes = page.locator('textarea[name="titleExclude"]');
  const kept = (await excludes.inputValue())
    .split("\n")
    .filter((l) => l !== "intern")
    .join("\n");
  await excludes.fill(kept);
  await page.getByRole("button", { name: "Save and re-screen" }).click();
  await expect(
    page.getByRole("form", { name: "Search settings" }).getByRole("status"),
  ).toContainText("1 new job let through");
  await page.goto("/jobs?q=Pebblework");
  const intern = page.getByRole("table", { name: "Jobs" }).getByRole("row").filter({
    hasText: "Software Engineering Intern",
  });
  // Let through by the settings change: triaged on the next run.
  await expect(intern).toContainText("Triage pending");

  // Inbox tools: bulk Seen, keeping a dropped posting, the company page, bulk dismiss.
  const bar = page.getByRole("toolbar", { name: "Selected jobs" });
  // A click before hydration checks the box without React seeing it: retry until the bar shows.
  const selectAll = async (n: number) =>
    expect(async () => {
      await page.getByRole("checkbox", { name: "Select all jobs on this page" }).check();
      await expect(bar).toContainText(`${n} selected`, { timeout: 1_000 });
    }).toPass();
  await page.goto("/jobs?q=Quillfeather");
  await selectAll(1);
  await bar.getByRole("button", { name: "Seen", exact: true }).click();
  await expect(page.getByText(/No new jobs match/)).toBeVisible();
  await expect(badge).toHaveText("6");
  await page.goto("/jobs?tab=seen&q=Quillfeather");
  await expect(
    page.getByRole("table", { name: "Jobs" }).getByRole("row").filter({ hasText: "Quillfeather" }),
  ).toHaveCount(1);
  // On the Seen tab the bar offers no "Seen": those jobs are seen already.
  await selectAll(1);
  await expect(bar.getByRole("button", { name: "Shortlist" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Seen", exact: true })).toHaveCount(0);

  await page.goto("/jobs?tab=screened");
  const dropped = page.getByRole("region", { name: "Dropped by the screen" });
  const executive = dropped.getByRole("listitem").filter({ hasText: "Account Executive" });
  await expect(executive).toContainText('title contains "account executive"');
  await executive.getByRole("button", { name: "Keep anyway" }).click();
  await expect(executive).toHaveCount(0);

  await page.goto("/jobs?q=Tidewater");
  const tidewater = page.getByRole("table", { name: "Jobs" });
  await expect(tidewater.getByRole("row")).toHaveCount(3); // header + both roles
  await tidewater.getByRole("link", { name: "+1 more role here" }).first().click();
  await expect(page.getByRole("heading", { name: "Tidewater Robotics" })).toBeVisible();
  // Job rows (each row also holds chip lists): the ones linking to a job.
  await expect(
    page
      .getByRole("region", { name: "Roles" })
      .getByRole("listitem")
      .filter({ has: page.locator('a[href^="/jobs/"]') }),
  ).toHaveCount(2);

  await page.goto("/jobs?q=Tidewater");
  await selectAll(2);
  await bar.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText(/No new jobs match/)).toBeVisible();
  await page.goto("/jobs?q=Tidewater&tab=archived");
  await expect(page.getByRole("table", { name: "Jobs" }).getByRole("row")).toHaveCount(3);
});

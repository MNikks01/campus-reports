import { expect, test } from "@playwright/test";

// Needs the stack running with WEB_API_KEY set and the demo campus database connected for that key (see CI).
test("asks a question, saves the answer as a report and finds it in history", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Never shown: first_name (students)")).toBeVisible();
  await page.getByRole("button", { name: "How many students by major?" }).click();
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const answer = page.getByRole("region", { name: "Answer" });
  await expect(answer.getByRole("heading", { name: "Students by major" })).toBeVisible();
  await expect(answer.getByRole("img", { name: "Students by major, as a bar chart" })).toBeVisible();
  await expect(answer.getByRole("cell", { name: "Business" })).toBeVisible();

  const title = `Majors ${Date.now()}`;
  await page.getByLabel("Report title").fill(title);
  await page.getByRole("button", { name: "Save as report" }).click();
  await expect(page).toHaveURL(/\/reports\/\d+$/);
  await expect(page.getByText("Saved report, run just now")).toBeVisible();

  await page.goto("/reports");
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await page.goto("/history");
  await expect(page.getByRole("cell", { name: "How many students by major?" }).first()).toBeVisible();
});

test("says plainly when a question cannot be answered", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Ask about your students, courses and enrollments").fill("What is the weather?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  // Next.js adds its own role="alert" route announcer, so pick ours by its text.
  await expect(page.getByRole("alert").filter({ hasText: "I could not match that to the data" })).toBeVisible();
});

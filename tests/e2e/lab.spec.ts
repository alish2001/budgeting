import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
});

const headline = (page: Page) => page.locator("main .display-number .sr-only");
const figure = (page: Page, label: string) =>
  page.locator("dl > div").filter({ hasText: label }).locator("dd");

const leftOver = (page: Page) => page.getByRole("region", { name: "Your month" });

/** The plan keeps $3,000 a month. No inflation, so the sums are easy to follow. */
async function openLab(page: Page) {
  await page.keyboard.press("3");
  await page.getByRole("button", { name: /what this assumes/i }).click();
  await page.getByLabel("Yearly inflation").fill("0");
  await page.getByLabel("Yearly inflation").blur();
  await page.keyboard.press("4");
  await expect(page).toHaveURL(/view=lab/);
}

/** Buying starts right away. The rest are offered once there's something in Lab. */
async function add(page: Page, name: RegExp) {
  const more = page.getByRole("button", { name: "Try something else" });
  if (!(await more.isVisible())) await addFirst(page);
  await more.click();
  await page.getByRole("menuitem", { name }).click();
}

/** Something that changes next to nothing. */
async function addFirst(page: Page) {
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Gum");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await flow(page).getByRole("button", { name: /^pay in full/i }).click();
  await finish(page);
  await page.getByRole("checkbox", { name: "Include Gum" }).uncheck();
}

const flow = (page: Page) => page.getByRole("dialog");
const next = (page: Page) => flow(page).getByRole("button", { name: "Next", exact: true }).click();

/** From the date to the card, taking what's suggested. */
async function finish(page: Page) {
  await flow(page).getByRole("button", { name: "See what happens" }).click();
  await flow(page).getByRole("button", { name: "Save to Lab" }).click();
  await expect(flow(page)).toHaveCount(0);
}

test("ideas go by, but the first question starts empty", async ({ page }) => {
  await openLab(page);
  await expect(page.getByText("What if I bought a car?")).toBeAttached();
  await expect(page.getByText("What if I bought 100 goats?")).toBeAttached({ timeout: 6_000 });
  await page.getByRole("button", { name: "Simulate it" }).click();
  await expect(flow(page).getByRole("heading", { name: "What do you want to buy?" })).toBeVisible();
  await expect(flow(page).getByLabel("Name")).toBeFocused();
  await expect(flow(page).getByLabel("Name")).toHaveValue("");
  await expect(flow(page).getByRole("button", { name: "Next" })).toBeDisabled();
});

test("going back and straight on again keeps the field ready to type in", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Sofa");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByLabel("Amount")).toBeFocused();
  // Both in one go, while the amount is still on its way out
  await flow(page).evaluate((panel) => {
    const press = (name: string) =>
      Array.from(panel.querySelectorAll("button"))
        .find((button) => (button.ariaLabel ?? button.textContent) === name)
        ?.click();
    press("Back");
    press("Next");
  });
  await expect(flow(page).getByLabel("Amount")).toBeFocused();
});

test("naming a home or a car asks what they need", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("A truck");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByRole("heading", { name: "How much for the truck?" })).toBeVisible();
  await expect(flow(page).getByLabel("Amount")).toHaveValue("");
  await flow(page).getByRole("button", { name: "Back" }).click();
  await flow(page).getByLabel("Name").fill("Lake house");
  await next(page);
  await page.keyboard.type("500000");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByRole("heading", { name: "Your mortgage payment" })).toBeVisible();
  await expect(flow(page).getByText("$100,000 (20%)")).toBeVisible();
  await next(page);
  await next(page);
  await finish(page);
  await expect(page.getByRole("button", { name: /edit lake house/i })).toBeFocused();
});

test("a car turned into a home before its price has left asks for a home’s down payment", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("A truck");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByRole("heading", { name: "How much for the truck?" })).toBeVisible();
  // In the page, so nothing waits for the screens to finish moving
  await flow(page).evaluate(async (dialog) => {
    dialog.querySelector<HTMLElement>("[aria-label=Back]")!.click();
    const name = dialog.querySelector<HTMLInputElement>('[data-step="name"] input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Lake house");
    name.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve));
    [...dialog.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Next")!.click();
  });
  await expect(flow(page).getByLabel("Amount")).toBeFocused();
  await page.keyboard.type("500000");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByText("$100,000 (20%)")).toBeVisible();
});

test("try a purchase, finance it, and find it after a reload", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  const accent = () => flow(page).evaluate((panel) => panel.style.getPropertyValue("--lab-color"));
  const first = await accent();
  await page.keyboard.type("Eight");
  const second = await accent();
  await page.keyboard.type(" Sleep");
  expect(new Set([first, second, await accent()]).size).toBeGreaterThan(1);
  await page.keyboard.press("Enter");
  await expect(flow(page).getByLabel("Amount")).toBeFocused();
  await page.keyboard.type("48000");
  await page.keyboard.press("Backspace");
  await expect(flow(page).getByLabel("Amount")).toHaveValue("4,800");
  await page.keyboard.press("Enter");
  await flow(page).getByRole("button", { name: /^pay in full/i }).click();
  await finish(page);
  const row = page.getByRole("button", { name: /edit eight sleep/i });
  await expect(row).toBeFocused();

  await page.getByLabel("Yearly return").fill("0");
  await expect(headline(page)).toHaveText("$4,800");
  await expect(page.getByText("About 2 months of what you have left over")).toBeVisible();

  await row.click();
  await page.getByLabel("Price", { exact: true }).fill("4000+800");
  await page.getByRole("radio", { name: "Finance it" }).click();
  await page.getByLabel("Interest rate").fill("0");
  await expect(figure(page, "Loan payment")).toContainText("$400/mo");
  await expect(leftOver(page)).toContainText("$2,600");
  await page.getByRole("button", { name: "Done" }).click();

  await expect(row).toBeFocused();
  await expect(row).toHaveAccessibleName(/\$400\/mo/);
  await page.reload();
  await expect(row).toBeVisible();
  await expect(headline(page)).toHaveText("$4,800");
});

test("the chart reads out both sides, and zooms in on what sets them apart", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Couch");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3500");
  await page.keyboard.press("Enter");
  await flow(page).getByRole("button", { name: /^pay in full/i }).click();
  await finish(page);
  await page.getByLabel("Yearly return").fill("0");

  const chart = page.getByRole("slider", { name: "Net worth with and without it" });
  const amounts = chart.locator('[data-axis="money"]');
  await expect(figure(page, "Difference")).toHaveText("−$3,500");
  await expect(amounts.first()).toHaveText("$0");
  await expect(amounts.last()).toHaveText(/^\$\d+K$/);

  // Today, nothing has been bought yet
  await chart.focus();
  await page.keyboard.press("Home");
  await expect(figure(page, "Difference")).toHaveText("$0");
  await expect(figure(page, "With it")).toHaveText((await figure(page, "Without it").textContent())!);
  await page.keyboard.press("End");
  await expect(chart).toHaveAttribute("aria-valuetext", /−\$3,500 difference/);

  await page.getByRole("radio", { name: "Difference" }).click();
  await expect(amounts.first()).toHaveText("−$4K");
  await expect(amounts.last()).toHaveText("$0");
  await expect(figure(page, "Difference")).toHaveText("−$3,500");
});

test("any month can be picked, kept, and changed later", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Couch");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3500");
  await page.keyboard.press("Enter");
  await flow(page).getByRole("button", { name: /^pay in full/i }).click();

  const later = new Date().getFullYear() + 2;
  const year = flow(page).getByLabel("Year", { exact: true });
  const month = flow(page).getByLabel("Month", { exact: true });
  await flow(page).getByRole("button", { name: "3 months" }).click();
  await year.selectOption(String(later));
  await month.selectOption("08");
  // None of the quick picks fits
  await expect(flow(page).getByRole("button", { pressed: true })).toHaveCount(0);
  await flow(page).getByRole("button", { name: "A month later" }).click();
  await expect(month).toHaveValue("09");
  await flow(page).getByRole("button", { name: "See what happens" }).click();
  await flow(page).getByRole("button", { name: "Save to Lab" }).click();

  const row = page.getByRole("button", { name: /edit couch/i });
  await expect(row).toHaveAccessibleName(new RegExp(`Sep ${later}`));
  await page.reload();
  await row.click();
  await expect(page.getByLabel("When", { exact: true })).toHaveValue("09");
  await page.getByLabel("When, year").selectOption(String(later + 1));
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row).toHaveAccessibleName(new RegExp(`Sep ${later + 1}`));
});

test("financing is weighed against saving up for it", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Sofa");
  await page.keyboard.press("Enter");
  await page.keyboard.type("8000");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByRole("button", { name: /^or save up for 3 months/i })).toBeVisible();
  await flow(page).getByRole("button", { name: /^finance it/i }).click();
  await next(page);
  await flow(page).getByRole("button", { name: "See what happens" }).click();
  // 12 payments of $703.33 at 10%
  await expect(flow(page).getByText("$440 more than buying outright")).toBeVisible();
  await expect(flow(page).getByRole("radio", { name: /finance it.*\$8,440.*\$2,297 left over/i })).toBeChecked();
  await flow(page).getByRole("radio", { name: /save up for 3 months.*\$8,000/i }).click();
  await expect(flow(page).getByText("$440 less than financing it")).toBeVisible();
  // Setting aside less keeps some of it for you, and takes longer
  const share = page.getByRole("slider", { name: /leftover money/i });
  await share.focus();
  for (let press = 0; press < 10; press++) await page.keyboard.press("ArrowLeft");
  await expect(flow(page).getByRole("radio", { name: /save up for 6 months/i })).toBeChecked();
  await expect(flow(page).getByText("3 months longer than putting it all in")).toBeVisible();
  await expect(flow(page).getByText("$1,500 still yours")).toBeVisible();
  await flow(page).getByRole("button", { name: "Save to Lab" }).click();
  await expect(headline(page)).toHaveText("$8,000");
  await expect(page.getByText(/behind/i)).toHaveCount(0);
  // Still a choice after it's saved
  await expect(page.getByRole("radio", { name: /save up for 6 months/i })).toBeChecked();
  await page.getByRole("radio", { name: /finance it/i }).click();
  await expect(headline(page)).toHaveText("$8,440");
  await page.getByRole("radio", { name: /save up for 6 months/i }).click();
  await expect(headline(page)).toHaveText("$8,000");
});

test("opportunity cost shows what the money could have earned", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Laptop");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByRole("heading", { name: "How much for the Laptop?" })).toBeVisible();
  await page.keyboard.type("10000");
  await page.keyboard.press("Enter");
  await flow(page).getByRole("button", { name: /^pay in full/i }).click();
  await finish(page);
  await page.getByLabel("Yearly return").fill("5");
  // 119 months of growth at 5% a year on $10,000
  await page.getByText("If you invested it instead").click();
  await expect(page.getByTestId("opportunity-cost")).toContainText("$6,402");
});

test("a raise goes through tax, and can be edited, switched off, removed and undone", async ({ page }) => {
  await openLab(page);
  await add(page, /change in pay/i);
  // $5,000 of take-home is all the plan says, so the salary is worked back from it
  await expect(flow(page).getByText(/^Now about \$\d\d,\d00 a year before tax, going by your take-home$/)).toBeVisible();
  await expect(flow(page).getByLabel("New salary", { exact: true }).and(page.locator("input"))).toHaveValue("");
  await flow(page).getByRole("radio", { name: "Raise in %" }).click();
  await flow(page).getByRole("textbox", { name: "Raise in percent" }).fill("10");
  await expect(flow(page).getByText(/a year, from \$\d\d,\d00 before tax/)).toBeVisible();
  await page.keyboard.press("Enter");
  await flow(page).getByRole("button", { name: "See what happens" }).click();
  await expect(flow(page).getByText("More in your pocket each month")).toBeVisible();
  await flow(page).getByRole("button", { name: "Save to Lab" }).click();
  await expect(flow(page)).toHaveCount(0);

  const row = page.getByRole("button", { name: /^edit raise: /i });
  await row.click();
  await page.getByLabel("New salary a year").fill("40000");
  await expect(page.getByRole("group", { name: "Edit Pay cut" })).toBeVisible();
  await expect(page.getByText("Less in your pocket each month").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();
  // The editor eases shut. Opened again before then, there are briefly two.
  await expect(page.getByRole("group", { name: /^edit/i })).toHaveCount(0);
  await page.getByText("Raise: what tax leaves").click();
  await expect(page.getByText("Tax, CPP and EI")).toBeVisible();

  await page.getByRole("checkbox", { name: "Include Raise" }).uncheck();
  await expect(headline(page)).toHaveText("$3,000");
  await page.getByRole("checkbox", { name: "Include Raise" }).check();

  await row.click();
  await page.getByRole("button", { name: "Remove Raise" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();

  await page.keyboard.press("1");
  await expect(headline(page)).toHaveText("$2,000");
});

test("a refresher on top of the stock a salary comes with", async ({ page }) => {
  await page.getByRole("button", { name: "Add a salary before tax" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Salary before tax").fill("120k");
  await dialog.getByLabel("Province or territory").selectOption("ON");
  await dialog.getByRole("button", { name: /^Company stock/ }).click();
  await dialog.getByRole("button", { name: "Add a grant" }).click();
  await dialog.getByLabel("Company or ticker").fill("SHOP");
  // Started, so it has to say how many before it can be saved
  await expect(dialog.getByRole("button", { name: "Add to plan" })).toBeDisabled();
  await dialog.getByLabel("Shares in all").fill("1600");
  await dialog.getByLabel("Share price today").fill("100");
  await expect(dialog).toContainText(/Next: 400 shares in \w+ \d{4}, about \$[\d,]+ after tax/);
  await expect(dialog.getByLabel("Your pay")).toContainText("Stock, after tax");
  await dialog.getByRole("button", { name: "Add to plan" }).click();
  await expect(page.getByLabel("Income", { exact: true })).toContainText("$120,000 a year, plus stock");

  // It's still there after a reload
  await page.waitForTimeout(400);
  await page.reload();
  await page.getByRole("button", { name: /^Edit Salary: / }).click();
  await dialog.getByRole("button", { name: /^SHOP, 1,600 shares/ }).click();
  await expect(dialog.getByLabel("Vests over")).toHaveValue("48");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toHaveCount(0);

  // Lab knows the company, the price and the schedule, so it only asks how many
  await openLab(page);
  await add(page, /more stock that vests/i);
  await expect(flow(page).getByRole("heading", { name: "How many shares would you get?" })).toBeVisible();
  await flow(page).getByRole("radio", { name: "What it’s worth" }).click();
  await flow(page).getByLabel("Worth").fill("40000");
  await expect(flow(page)).toContainText("About 400 shares at $100 each");
  await flow(page).getByRole("button", { name: "Next", exact: true }).click();
  await expect(flow(page).getByRole("heading", { name: "How would they vest?" })).toBeVisible();
  await flow(page).getByRole("button", { name: "No cliff" }).click();
  await flow(page).getByRole("button", { name: "Next", exact: true }).click();
  await flow(page).getByRole("button", { name: "See what happens" }).click();
  await expect(flow(page)).toContainText("$40,000 before it, vesting until");
  await flow(page).getByRole("button", { name: "Save to Lab" }).click();
  await expect(flow(page)).toHaveCount(0);

  await expect(page.getByRole("button", { name: /^Edit SHOP refresher: 400 shares over 4 years/ })).toBeVisible();
  await page.getByText("SHOP refresher: what tax leaves").click();
  await expect(page.getByText(/Taxed as pay in the year each part vests, after the stock you already get/)).toBeVisible();
});

test("company stock that reaches a price, sold after tax", async ({ page }) => {
  await openLab(page);
  await add(page, /company stock/i);
  await page.keyboard.type("Acme");
  await page.keyboard.press("Enter");
  await expect(flow(page).getByRole("button", { name: "Next" })).toBeDisabled();
  await page.keyboard.type("1000");
  await flow(page).getByRole("radio", { name: "Options" }).click();
  await next(page);
  await expect(flow(page).getByRole("heading", { name: "What’s the exercise price?" })).toBeVisible();
  await page.keyboard.type("10");
  await page.keyboard.press("Enter");
  await page.keyboard.type("60");
  await expect(flow(page).getByText("$50,000 before tax")).toBeVisible();
  await page.keyboard.press("Enter");
  await finish(page);
  await expect(page.getByText("You’d have after tax").first()).toBeVisible();
  await expect(page.getByText(/^Sold for \$60,000, with about \$[\d,]+ in tax$/)).toBeVisible();
  const row = page.getByRole("button", { name: /^edit acme at \$60: 1,000 options/i });
  await row.click();
  await page.getByRole("radio", { name: "RSUs" }).click();
  await expect(page.getByLabel("Exercise price")).toHaveCount(0);
  await page.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: /^edit acme at \$60: 1,000 RSUs/i })).toBeVisible();
});

test("a raise on the start screen starts with its own question", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Next idea" }).click();
  await page.getByRole("button", { name: "Next idea" }).click();
  await expect(page.getByText("What if I got a raise?")).toBeAttached();
  await page.getByRole("button", { name: "Simulate it" }).click();
  await expect(flow(page).getByRole("heading", { name: "What would you make?" })).toBeVisible();
});

test("a home shows its mortgage, year by year", async ({ page }) => {
  await openLab(page);
  await add(page, /buy a home/i);
  await page.keyboard.type("700000");
  await next(page);
  await flow(page).getByRole("button", { name: "20 yr" }).click();
  await next(page);
  // The plan's own rent is what buying would save
  await expect(flow(page).getByText("$2,000", { exact: true })).toBeVisible();
  await next(page);
  await finish(page);
  await page.getByRole("button", { name: /edit new home/i }).click();
  await expect(page.getByLabel("Rent saved a month")).toHaveValue("$2,000");
  await expect(page.getByLabel("Amortization")).toHaveValue("240");
  await page.getByText("New home: payoff schedule").click();
  await expect(page.getByRole("row")).toHaveCount(21);
  await expect(page.getByRole("row").last()).toContainText("$0");
});

test("cancelling something new leaves nothing behind", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("Daycare");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Simulate it" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Simulate it" })).toBeVisible();
});

test("a backup brings its scenarios back", async ({ page }) => {
  await openLab(page);
  await page.getByRole("button", { name: "Simulate it" }).click();
  await page.keyboard.type("New car");
  await page.keyboard.press("Enter");
  await page.keyboard.type("35000");
  await next(page);
  await flow(page).getByRole("button", { name: /finance it/i }).click();
  await next(page);
  await finish(page);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /download backup/i }).click();
  const file = await (await download).path();

  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /clear plan/i }).click();
  await expect(page.getByRole("button", { name: /edit new car/i })).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /import/i }).click();
  await page.getByLabel("Backup file").setInputFiles(file);
  await expect(page.getByRole("button", { name: /edit new car/i })).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("every question and the card fit on the screen", async ({ page }) => {
    const expectNoOverflow = async () => {
      const overflow = await page.evaluate(
        (width) => document.documentElement.scrollWidth - width,
        page.viewportSize()!.width,
      );
      expect(overflow).toBe(0);
    };
    const tapNext = async (name = "Next") => {
      const button = flow(page).getByRole("button", { name, exact: true });
      await expect(button).toBeInViewport({ ratio: 1 });
      await button.tap();
    };
    await page.getByRole("navigation").getByRole("radio", { name: "Lab" }).tap();
    await expectNoOverflow();
    await page.getByRole("button", { name: "Simulate it" }).tap();
    // Focused by the same tap, which is what lets a phone open its keyboard
    await expect(flow(page).getByLabel("Name")).toBeFocused();
    await page.keyboard.type("New home");
    await tapNext();
    await expect(flow(page).getByLabel("Amount")).toBeFocused();
    await expect(flow(page).getByLabel("Amount")).toHaveAttribute("inputmode", "decimal");
    await page.keyboard.type("8500000");
    await page.keyboard.press("Backspace");
    await expect(flow(page).getByLabel("Amount")).toHaveValue("850,000");
    await tapNext();
    await expect(flow(page).getByText("$170,000 (20%)")).toBeVisible();
    await tapNext();
    await tapNext();
    await tapNext("See what happens");
    await tapNext("Save to Lab");
    await expect(page.getByRole("button", { name: /edit new home/i })).toBeInViewport();
    await expectNoOverflow();
  });
});

// The page area Safari leaves on an iPhone Duo, and on what's close to it in size
for (const [name, width, height] of [
  ["unfolded Duo", 951, 585],
  ["unfolded Duo with a sidebar", 868, 585],
  ["unfolded Duo, upright", 669, 865],
  ["folded Duo", 466, 560],
  ["iPad mini", 744, 1040],
  ["iPad mini, sideways", 1133, 660],
  ["phone", 390, 700],
  ["phone, sideways", 844, 390],
] as const) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test("two clear paths, and no step cut off", async ({ page }) => {
      const expectToFit = async (step: string) => {
        const section = flow(page).locator(`section[data-step="${step}"]`);
        await expect(section).toBeVisible();
        // Polled, as switching between the ways to buy animates
        await expect
          .poll(() => section.evaluate((el) => el.scrollHeight - el.clientHeight))
          .toBeLessThanOrEqual(1);
      };
      const next = (label = "Next") => flow(page).getByRole("button", { name: label, exact: true }).tap();

      await page.getByRole("radio", { name: "Lab" }).filter({ visible: true }).tap();
      const start = page.getByRole("button", { name: "Simulate it" });
      await expect(start).toBeInViewport({ ratio: 1 });
      await start.tap();
      await page.keyboard.type("Eight Sleep");
      await next();
      await page.keyboard.type("7000");
      await expectToFit("amount");
      await next();

      await expectToFit("pay");
      const paths = (await flow(page).locator("[data-paths]").boundingBox())!;
      expect(paths.height).toBeGreaterThan(110);
      expect(paths.width / paths.height).toBeLessThan(5);
      await flow(page).getByRole("button", { name: /finance it/i }).tap();
      await expectToFit("loan");
      await next();
      await expectToFit("when");
      await next("See what happens");
      await expectToFit("result");
      await flow(page).getByRole("radio", { name: /save up/i }).tap();
      await expect(flow(page).getByRole("slider")).toBeVisible();
      await expectToFit("result");
    });

    test("no step of company stock or a raise is cut off", async ({ page }) => {
      const expectToFit = async (step: string) => {
        const section = flow(page).locator(`section[data-step="${step}"]`);
        await expect(section).toBeVisible();
        await expect
          .poll(() => section.evaluate((el) => el.scrollHeight - el.clientHeight))
          .toBeLessThanOrEqual(1);
        await expect(section.locator("section")).toHaveCount(0);
      };
      const next = (label = "Next") => flow(page).getByRole("button", { name: label, exact: true }).tap();
      await page.getByRole("radio", { name: "Lab" }).filter({ visible: true }).tap();
      await add(page, /company stock/i);
      await page.keyboard.type("Acme");
      await next();
      await page.keyboard.type("1200");
      await expectToFit("count");
      await next();
      await page.keyboard.type("4.50");
      await expectToFit("cost");
      await next();
      await page.keyboard.type("75");
      await expectToFit("amount");
      await next();
      await next("See what happens");
      await expectToFit("result");
      await next("Save to Lab");
      await expect(flow(page)).toHaveCount(0);

      await add(page, /change in pay/i);
      await page.keyboard.type("150000");
      await expectToFit("amount");
      await next();
      await next("See what happens");
      await expectToFit("result");
      await next("Save to Lab");
      await expect(flow(page)).toHaveCount(0);

      await add(page, /more stock that vests/i);
      await page.keyboard.type("Acme");
      await next();
      await page.keyboard.type("1600");
      await expectToFit("count");
      await next();
      await flow(page).getByRole("radio", { name: "US dollars" }).tap();
      await flow(page).getByLabel("Amount").fill("120.5");
      await expectToFit("amount");
      await next();
      await expectToFit("vesting");
      await next();
      await next("See what happens");
      await expectToFit("result");
    });
  });
}

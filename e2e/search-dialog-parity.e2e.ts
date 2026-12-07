import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./app";

test.use({ deviceScaleFactor: 2, colorScheme: "dark" });

test("Open issue matches live dialog geometry and keeps preview navigation usable", async ({ page, app }) => {
  await app.seed({ bulk: 30 });
  await app.changeInJira({ key: "TEST-5", description: "" });
  await expect(page.getByRole("grid").first()).toBeVisible();
  await page.keyboard.press("o");
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Open issue", exact: true });
  const input = dialog.getByRole("textbox");
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("placeholder", "Open issue…");
  await expect(dialog.locator(".menu-input-chip")).toHaveCount(0);

  const directory = process.env.SEARCH_PARITY_CAPTURE ?? test.info().outputPath("dialog");
  await mkdir(directory, { recursive: true });
  const capture = async (state: string) => {
    await dialog.screenshot({ path: join(directory, `${test.info().project.name}-${state}.png`), scale: "css", animations: "disabled" });
  };
  await capture("open");
  const frame = await dialog.boundingBox();
  expect(frame?.width).toBe(720);
  expect(frame?.y).toBe(117);
  expect((await input.boundingBox())?.height).toBe(40);
  await input.fill("Browser fixture 5");
  const result = dialog.getByRole("menuitem", { name: /^TEST-5 Browser fixture 5/ });
  await expect(result).toBeVisible();
  await capture("typed");
  await input.press("ArrowLeft");
  await expect(dialog.getByRole("button", { name: /Quick look/ })).toHaveCount(0);
  await input.press("ArrowRight");
  await expect(dialog.getByRole("button", { name: /Quick look/ })).toBeVisible();
  await input.press("ArrowRight");
  const peek = dialog.getByRole("complementary", { name: "Quick look" });
  await expect(peek).toContainText("Browser fixture 5");
  await expect.poll(async () => (await dialog.boundingBox())?.height).toBe(450);
  await capture("quick-look");
  const geometry = await dialog.evaluate((node) => {
    const read = (element: Element | null) => element?.getBoundingClientRect().toJSON();
    return { frame: read(node), input: read(node.querySelector("input")), peek: read(node.querySelector("aside")), dpr: devicePixelRatio };
  });
  await writeFile(join(directory, `${test.info().project.name}-geometry.json`), JSON.stringify(geometry, null, 2));
  expect(geometry.input).toMatchObject({ x: 366.5, y: 123.5, width: 708, height: 40 });
  expect(geometry.peek).toMatchObject({ x: 665.5, y: 163.5, width: 415, height: 369 });
  await input.press("ArrowLeft");
  await expect(peek).toHaveCount(0);
  await input.press("ArrowRight");
  await expect(peek).toBeVisible();
  await input.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("o");
  await page.keyboard.press("i");
  await input.fill("Browser fixture 5");
  await input.press("Enter");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 5");
});

test("Quick look can expand for a long description without moving the search or footer out of reach", async ({ page, app }) => {
  await app.seed();
  await app.changeInJira({ key: "TEST-5", description: "A synthetic paragraph for preview height. ".repeat(300) });
  await expect(page.getByRole("grid").first()).toBeVisible();
  await page.keyboard.press("o");
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Open issue", exact: true });
  const input = dialog.getByRole("textbox");
  await input.fill("fixture 5");
  await expect(dialog.getByRole("menuitem", { name: /^TEST-5 Browser fixture 5/ })).toBeVisible();
  await input.press("ArrowRight");
  await expect(dialog.getByRole("complementary", { name: "Quick look" })).toContainText("A synthetic paragraph");
  await expect.poll(async () => (await dialog.boundingBox())?.height).toBe(600);
  await expect(input).toBeInViewport();
  await expect(dialog.getByRole("button", { name: /More actions/ })).toBeInViewport();
});


test("Open issue collapses to its input and announces an empty result", async ({ page, app }) => {
  await app.seed();
  await expect(page.getByRole("grid").first()).toBeVisible();
  await page.keyboard.press("o");
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Open issue", exact: true });
  const input = dialog.getByRole("textbox");
  await input.fill("no-such-synthetic-issue");
  await expect(dialog.getByRole("status")).toHaveText("No results found");
  await expect(dialog.getByRole("menuitem")).toHaveCount(0);
  await expect.poll(async () => (await dialog.boundingBox())?.height).toBe(52);
  expect(await input.boundingBox()).toMatchObject({ x: 366.5, y: 123.5, width: 707, height: 40 });
  const directory = process.env.SEARCH_PARITY_CAPTURE;
  if (directory) await dialog.screenshot({ path: join(directory, `${test.info().project.name}-empty.png`), scale: "css" });
  await input.fill("Browser fixture 5");
  await expect(dialog.getByRole("menuitem", { name: /^TEST-5 Browser fixture 5/ })).toBeVisible();
  await input.press("Enter");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 5");
});


test("Quick look fades and slides while the frame animates empty-result height", async ({ page, app }) => {
  await app.seed();
  await expect(page.getByRole("grid").first()).toBeVisible();
  await page.keyboard.press("o");
  await page.keyboard.press("i");
  const dialog = page.getByRole("dialog", { name: "Open issue", exact: true });
  const input = dialog.getByRole("textbox");
  await input.fill("Browser fixture 5");
  await expect(dialog.getByRole("menuitem", { name: /^TEST-5 Browser fixture 5/ })).toBeVisible();
  await input.evaluate((node) => {
    node.ownerDocument.addEventListener("keydown", () => {
      const start = performance.now();
      const samples: { t: number; opacity: number; x: number }[] = [];
      const sample = () => {
        const pane = node.closest(".palette")?.querySelector("aside");
        if (!pane?.firstElementChild) return;
        const opacity = Number(getComputedStyle(pane.firstElementChild).opacity);
        const x = new DOMMatrixReadOnly(getComputedStyle(pane).transform).m41;
        samples.push({ t: performance.now() - start, opacity, x });
        if (
          (opacity > 0 && opacity < 1 && x > 0 && x < 5) ||
          (samples.length === 1 && samples[0]!.t > 120 && getComputedStyle(pane).animationName !== "none")
        ) node.setAttribute("data-preview-intermediate", "true");
        if ((opacity === 1 && x === 0) || performance.now() - start >= 1000) {
          node.setAttribute("data-preview-settled", String(opacity === 1 && x === 0));
          node.setAttribute("data-preview-samples", JSON.stringify(samples));
        } else {
          requestAnimationFrame(sample);
        }
      };
      requestAnimationFrame(sample);
    }, { once: true, capture: true });
  });
  await input.press("ArrowRight");
  await expect(input).toHaveAttribute("data-preview-intermediate", "true");
  await expect(input).toHaveAttribute("data-preview-settled", "true");
  await input.press("ArrowLeft");
  await input.evaluate((node) => {
    node.ownerDocument.addEventListener("input", () => {
      const start = performance.now();
      const samples: number[] = [];
      const sample = () => {
        const height = node.closest("[data-surface]")!.getBoundingClientRect().height;
        samples.push(height);
        if (height > 52 && height < samples[0]!) node.setAttribute("data-height-intermediate", "true");
        if (height === 52 || performance.now() - start >= 1500) {
          node.setAttribute("data-height-settled", String(height === 52));
          node.setAttribute("data-height-samples", JSON.stringify(samples));
        } else {
          requestAnimationFrame(sample);
        }
      };
      requestAnimationFrame(sample);
    }, { once: true, capture: true });
  });
  await input.fill("no-such-synthetic-issue");
  await expect(input).toHaveAttribute("data-height-intermediate", "true");
  await expect(input).toHaveAttribute("data-height-settled", "true");
  const directory = process.env.SEARCH_PARITY_CAPTURE;
  if (directory) await writeFile(join(directory, `${test.info().project.name}-transitions.json`), JSON.stringify({
    preview: await input.getAttribute("data-preview-samples"),
    heights: await input.getAttribute("data-height-samples"),
  }, null, 2));
  await input.evaluate((node) => {
    const frame = node.closest("[data-surface]")!;
    node.ownerDocument.addEventListener("keydown", () => {
      const start = performance.now();
      const sample = () => {
        const opacity = Number(getComputedStyle(frame).opacity);
        if (frame.isConnected && opacity > 0 && opacity < 1) document.documentElement.setAttribute("data-exit-intermediate", "true");
        if (performance.now() - start < 250) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }, { once: true, capture: true });
  });
  await input.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-exit-intermediate", "true");
  await expect(dialog).toHaveCount(0);
});

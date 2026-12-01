import { expect, test } from "@playwright/test";

type DemoWindow = Window & {
  unfolDemo: {
    runtime: { mount(target: string, spec: unknown): unknown };
    spec: Record<string, unknown>;
  };
  __unfolTitle?: Element | null;
};

test("rejects an unsupported version and preserves the first mount", async ({ page }) => {
  await page.goto("/tests/composition.html");

  const title = page.locator("#orders h1");
  await expect(title).toHaveText("My orders");
  const spec = await page.evaluate(() => {
    const win = window as unknown as DemoWindow;
    win.__unfolTitle = document.querySelector("#orders h1");
    return win.unfolDemo.spec;
  });
  expect(spec).toEqual({
    schemaVersion: "1.0",
    root: { type: "Heading", props: { text: "My orders" } },
  });

  const failure = await page.evaluate(() => {
    const demo = (window as unknown as DemoWindow).unfolDemo;
    try {
      demo.runtime.mount("#orders", { ...demo.spec, schemaVersion: "9.9" });
      return null;
    } catch (error) {
      const mountError = error as {
        name?: string;
        code?: string;
        path?: string;
        reference?: string;
        message?: string;
      };
      return {
        name: mountError.name,
        code: mountError.code,
        path: mountError.path,
        reference: mountError.reference,
        message: mountError.message,
      };
    }
  });

  expect(failure).toMatchObject({
    name: "MountError",
    code: "UNSUPPORTED_SCHEMA_VERSION",
    path: "schemaVersion",
    reference: "9.9",
  });
  expect(failure?.message).toBeTruthy();

  await expect(page.locator("#orders h1")).toHaveCount(1);
  await expect(title).toHaveText("My orders");
  const sameNode = await page.evaluate(() => {
    const win = window as unknown as DemoWindow;
    return win.__unfolTitle === document.querySelector("#orders h1");
  });
  expect(sameNode).toBe(true);
});

import { expect, test } from "@playwright/test";

type TestComponent = {
  acceptsChildren?: boolean;
  mount(): { element: Element; unmount?(): void };
};

type DemoWindow = Window & {
  unfolDemo: {
    createUnfol(registry: { components: Record<string, TestComponent> }): {
      mount(target: string | Element, spec: unknown): { unmount(): void };
    };
  };
};

test("mounts Stack children in declaration order", async ({ page }) => {
  await page.goto("/tests/composition.html");

  const titles = page.locator("#composition h1");
  await expect(titles).toHaveCount(2);
  await expect(titles.nth(0)).toHaveText("Overdue orders");
  await expect(titles.nth(1)).toHaveText("Proposed assignments");
});

test("cleans children before the parent and empties the container", async ({ page }) => {
  await page.goto("/tests/composition.html");

  const result = await page.evaluate(() => {
    const { createUnfol } = (window as unknown as DemoWindow).unfolDemo;
    const calls: string[] = [];
    const cleanable = (name: string, acceptsChildren = false) => ({
      acceptsChildren,
      mount() {
        const element = document.createElement("div");
        element.textContent = name;
        return { element, unmount: () => calls.push(name) };
      },
    });
    const runtime = createUnfol({
      components: {
        Stack: cleanable("Stack", true),
        A: cleanable("A"),
        B: cleanable("B"),
      },
    });
    const container = document.createElement("div");
    document.body.append(container);

    const view = runtime.mount(container, {
      schemaVersion: "1.0",
      root: { type: "Stack", children: [{ type: "A" }, { type: "B" }] },
    });
    view.unmount();

    return { calls, html: container.innerHTML };
  });

  expect(result).toEqual({ calls: ["A", "B", "Stack"], html: "" });
});

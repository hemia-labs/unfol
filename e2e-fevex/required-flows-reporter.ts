import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

export default class RequiredFlowsReporter implements Reporter {
  private readonly missing = new Set(["@create-data-view", "@edit-data-view"]);

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === "passed" && test.expectedStatus === "passed") {
      for (const tag of test.tags) this.missing.delete(tag);
    }
  }

  async onEnd() {
    if (this.missing.size) {
      console.error(`Required Fevex flows did not pass: ${[...this.missing].join(", ")}`);
      return { status: "failed" as const };
    }
  }
}

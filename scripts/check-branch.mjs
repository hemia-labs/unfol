import { execFileSync } from "node:child_process";

// GitHub checks out a temporary merge commit for pull requests.
const branch = process.env.GITHUB_HEAD_REF || execFileSync("git", ["branch", "--show-current"], {
  encoding: "utf8",
}).trim();
const prefixes = ["feature/", "bugfix/", "release/", "hotfix/", "support/"];
const permanent = branch === "main" || branch === "develop";
if (!permanent && !prefixes.some(prefix => branch.startsWith(prefix) && branch.length > prefix.length)) {
  console.error(`Expected a Gitflow branch, got ${JSON.stringify(branch || "(detached HEAD)")}.`);
  console.error(`Use one of ${prefixes.join(", ")} followed by a name, e.g. feature/sdk-29-ai-providers.`);
  process.exitCode = 1;
}

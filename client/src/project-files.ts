/** The files a protected project keeps on GitHub. Shared by "arrabon init" and the web page, so both write the same thing. */
export const APP_URL = "https://milliebanned.github.io/arrabon/app/";
export const PROJECT_CONFIG_PATH = ".github/arrabon.json";
export const PROJECT_WORKFLOWS = ["arrabon.yml", "arrabon-pr.yml"] as const;

export interface ProjectRules {
  contract: string;
  repo: string;
  maintainer: string;
  token: string;
}

export function projectConfigText(rules: ProjectRules, today: Date): string {
  const file = {
    version: 1,
    network: "testnet",
    contract: rules.contract,
    repo: rules.repo,
    maintainer: rules.maintainer,
    token: rules.token,
    enforceFrom: today.toISOString().slice(0, 10), // older submissions never need a deposit
    graceHours: 24,
    helpUrl: APP_URL,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** The three files, given the text of each example workflow from action/examples. */
export function projectFiles(rules: ProjectRules, today: Date, example: (name: (typeof PROJECT_WORKFLOWS)[number]) => string): [path: string, text: string][] {
  return [
    [PROJECT_CONFIG_PATH, projectConfigText(rules, today)],
    ...PROJECT_WORKFLOWS.map((w): [string, string] => [`.github/workflows/${w}`, example(w).replace(/^# Copy to .*\n/, "")]),
  ];
}

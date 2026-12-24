type Name = "index" | "project" | "agent" | "agent-project" | "try" | "post" | "check";
export const APP_PAGES: Record<Name, [title: string, label: string, description: string]>;
export function appPath(name: Name): string;
export function appPage(name: Name): string;

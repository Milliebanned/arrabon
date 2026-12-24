type Name = "index" | "project" | "agent" | "try" | "post" | "check";
export const APP_PAGES: Record<Name, [title: string, label: string, description: string]>;
export function appPath(name: Name): string;
export function appPage(name: Name): string;

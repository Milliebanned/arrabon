/**
 * Each task in the app has its own page. The bot's comments, and links from when it was all one page, name the task after
 * the # or give the project or deposit it is about: say which page that is now, seen from app/.
 */
export function taskPage(search: string, hash: string): string | undefined {
  const q = new URLSearchParams(search);
  const page = q.has("bond") ? "check" : q.has("repo") ? "post" : /^#(project|agent-project|agent|try|post|check)$/.exec(hash)?.[1];
  return page && `${page}/${search}`;
}

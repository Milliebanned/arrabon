/** The app used to be the front page. Links the bot posted back then still point there: say where they go now. */
export function appLink(search: string, hash: string): string | undefined {
  const q = new URLSearchParams(search);
  return q.has("repo") || q.has("bond") || ["#try", "#post", "#check"].includes(hash) ? `app/${search}${hash}` : undefined;
}

const UREDAN_REPOSITORY_ORIGIN_URL = "https://github.com/uredan-app/uredan.git";

export type CodexTaskHandoff = {
  title: string;
  notes?: string | null;
};

export function codexTaskPrompt(task: CodexTaskHandoff): string {
  const title = task.title.replaceAll("\r\n", "\n").trim();
  const notes = task.notes?.replaceAll("\r\n", "\n").trim();
  return ["Work on this Uredan task:", "", title, ...(notes ? ["", notes] : [])].join("\n");
}

export function codexTaskDeepLink(task: CodexTaskHandoff): string {
  const prompt = encodeURIComponent(codexTaskPrompt(task));
  const originUrl = encodeURIComponent(UREDAN_REPOSITORY_ORIGIN_URL);
  return `codex://new?prompt=${prompt}&originUrl=${originUrl}`;
}

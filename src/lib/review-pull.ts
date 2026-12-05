import { ReviewError } from "./review-access";

export type PullState = "open" | "draft" | "closed" | "merged";
export function githubPullState(pr: { merged?: boolean; merged_at?: string | null; state?: string; draft?: boolean }): PullState | undefined {
  if (pr.merged === true || (typeof pr.merged_at === "string" && Number.isFinite(Date.parse(pr.merged_at)))) return "merged";
  if (pr.state === "open") return pr.draft ? "draft" : "open";
  if (pr.state === "closed" && (pr.merged === false || pr.merged_at === null)) return "closed";
}

type PullComment = { id: number; author: string; body: string; createdAt: string };
export type PullPreview = {
  title: string; body: string; author: string; state?: PullState; base: string; head: string;
  additions: number; deletions: number; changedFiles: number; url: string;
  checks: { name: string; status: string }[] | null; moreChecks: boolean;
  comments: PullComment[] | null; moreComments: boolean;
  inlineComments?: (PullComment & { path: string; line: number | null; resolved?: boolean })[] | null;
};
export type ReviewFile = { path: string; previousPath?: string; status: string; additions: number; deletions: number; patch: string | null };
export type CodePreview = { files: ReviewFile[]; limited: boolean; base: string; head: string; url: string };
type ReadGitHub = (path: string) => Promise<any>;
const hash = /^[a-f0-9]{40}$/;

export async function readPullPreview(repo: string, number: number, repositoryId: string, read: ReadGitHub, pr: any, resolvedComments: ReadonlySet<string> = new Set()): Promise<PullPreview> {
  if (pr.number !== number || String(pr.base?.repo?.id) !== repositoryId || !hash.test(pr.head?.sha)) throw new ReviewError(409, "Pull request identity changed.");
  const root = "/repos/" + repo;
  const [checks, comments, inlineComments] = await Promise.all([
    read(root + "/commits/" + pr.head.sha + "/check-runs?per_page=100").catch(() => null),
    read(root + "/issues/" + number + "/comments?per_page=100").catch(() => null),
    read(root + "/pulls/" + number + "/comments?per_page=100").catch(() => null),
  ]);
  const previewComment = (c: any): PullComment => ({
    id: c.id, author: c.user?.login || "GitHub", body: String(c.body || "").slice(0, 8192), createdAt: c.created_at,
  });
  return { title: pr.title, body: pr.body || "", author: pr.user?.login || "GitHub", state: githubPullState(pr),
    base: pr.base.ref, head: pr.head.ref, additions: pr.additions, deletions: pr.deletions, changedFiles: pr.changed_files,
    url: `https://github.com/${repo}/pull/${number}`,
    checks: checks?.check_runs?.map((run: any) => ({ name: run.name, status: run.conclusion || run.status })) ?? null,
    moreChecks: checks?.total_count > 100,
    comments: comments?.map(previewComment) ?? null,
    inlineComments: inlineComments?.map((c: any) => ({
      ...previewComment(c), ...(resolvedComments.has(String(c.in_reply_to_id ?? c.id)) && { resolved: true }), path: c.path, line: c.line ?? c.original_line ?? null,
    })) ?? null,
    moreComments: pr.comments > 100 || pr.review_comments > 100,
  };
}

export async function readReviewedCode(repo: string, base: string, head: string, read: ReadGitHub): Promise<CodePreview> {
  if (!hash.test(base) || !hash.test(head)) throw new ReviewError(409, "This review has no recorded comparison.");
  const comparison = await read(`/repos/${repo}/compare/${base}...${head}?per_page=1`);
  if (!Array.isArray(comparison.files)) throw new ReviewError(502, "GitHub could not return the reviewed files.");
  const files = comparison.files.map((f: any) => ({
    path: f.filename, previousPath: f.previous_filename, status: f.status, additions: f.additions, deletions: f.deletions,
    patch: typeof f.patch === "string" ? f.patch : null,
  }));
  return { files, limited: files.length >= 300, base, head, url: `https://github.com/${repo}/compare/${base}...${head}` };
}

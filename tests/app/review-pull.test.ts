import assert from "node:assert/strict";
import test from "node:test";
import { githubPullState, readPullPreview, readReviewedCode } from "../../src/lib/review-pull";

test("pull preview reports unavailable checks independently and reads the current PR discussion", async () => {
  const pr = { number: 7, title:"Example", body:"Summary", state:"closed", merged:true, base:{repo:{id:17},ref:"main"},head:{sha:"a".repeat(40),ref:"change"} };
  const paths: string[] = [];
  const read = async (path: string) => {
    paths.push(path);
    if (path.includes("check-runs")) throw Error("Permission missing");
    if (path.includes("/pulls/7/comments")) return [{ id:2,user:{login:"bot[bot]"},body:"Line note",path:"app.ts",line:null,original_line:9,created_at:"2026-11-28" }];
    return [{ id:2,user:{login:"reviewer"},body:"Reviewed",created_at:"2026-11-28" }];
  };
  const preview = await readPullPreview("example/repo",7,"17",read,pr);
  assert.equal(preview.state,"merged");
  assert.equal(preview.checks,null);
  assert.equal(preview.comments?.[0].author,"reviewer");
  assert.deepEqual(preview.inlineComments, [{ id:2,author:"bot[bot]",body:"Line note",path:"app.ts",line:9,createdAt:"2026-11-28" }]);
  const partial = await readPullPreview("example/repo",7,"17",async path => {
    if (path.includes("/pulls/7/comments")) throw Error("Unavailable");
    return read(path);
  },pr);
  assert.equal(partial.inlineComments,null);
  assert.deepEqual(partial.comments,preview.comments);
  assert.ok(paths.includes("/repos/example/repo/issues/7/comments?per_page=100"));
  await assert.rejects(readPullPreview("example/repo",8,"17",read,pr), /identity changed/);
  assert.equal(githubPullState({state:"closed"}), undefined);
  assert.equal(githubPullState({state:"closed",merged:false}), "closed");
  assert.equal(githubPullState({state:"open",draft:true}), "draft");
});

test("code compares the recorded revisions and preserves renamed files and missing patches", async () => {
  const base = "a".repeat(40), head = "b".repeat(40);
  const result = await readReviewedCode("example/repo",base,head,async path => {
    assert.equal(path,`/repos/example/repo/compare/${base}...${head}?per_page=1`);
    return { files:[{ filename:"after.bin",previous_filename:"before.bin",status:"renamed",additions:0,deletions:0 }] };
  });
  assert.equal(result.files[0].previousPath,"before.bin");
  assert.equal(result.files[0].patch,null);
  await assert.rejects(readReviewedCode("example/repo","main",head,async()=>{}),/recorded comparison/);
});

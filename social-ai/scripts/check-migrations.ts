// マイグレーションを PGlite で実行し、RLS による組織分離と予約ガードを検証する
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";

const db = new PGlite();
await db.exec(readFileSync("db/local-auth-shim.sql", "utf8"));
for (const f of readdirSync("db/migrations").sort()) await db.exec(readFileSync(`db/migrations/${f}`, "utf8"));

const u1 = "11111111-1111-1111-1111-111111111111", u2 = "22222222-2222-2222-2222-222222222222";
await db.exec(`
  insert into auth.users values ('${u1}','a@x'),('${u2}','b@x');
  insert into public.users(id, display_name) values ('${u1}','A'),('${u2}','B');
  insert into public.organizations(id, slug, name) values
    ('aaaaaaaa-0000-0000-0000-000000000001','org-a','A社'),('aaaaaaaa-0000-0000-0000-000000000002','org-b','B社');
  insert into public.memberships values ('aaaaaaaa-0000-0000-0000-000000000001','${u1}','editor',now()),
                                        ('aaaaaaaa-0000-0000-0000-000000000002','${u2}','owner',now());
  insert into public.content_posts(org_id,title,category,format) values
    ('aaaaaaaa-0000-0000-0000-000000000001','A投稿','philosophy','carousel'),
    ('aaaaaaaa-0000-0000-0000-000000000002','B投稿','philosophy','carousel');
  create role app_user; grant usage on schema public, auth to app_user;
  grant all on all tables in schema public to app_user; grant select on auth.users to app_user;
`);
const results: string[] = [];
const as = async (uid: string, sql: string) => {
  await db.exec(`set request.jwt.claim.sub = '${uid}'; set role app_user;`);
  try { return await db.query(sql); } finally { await db.exec("reset role;"); }
};
const a = await as(u1, "select title from public.content_posts");
results.push(`userA sees: ${a.rows.map((r: any) => r.title).join(",")}`);
if (a.rows.length !== 1) throw new Error("RLS leak");
// editor は承認できない
let blocked = false;
try { await as(u1, `insert into public.content_approvals(org_id,post_id,post_version,action,actor_name) select org_id,id,1,'approved','A' from public.content_posts`); } catch { blocked = true; }
results.push(`editor approve blocked: ${blocked}`); if (!blocked) throw new Error("editor could approve");
// 他組織への書き込み不可
blocked = false;
try { await as(u1, `insert into public.content_ideas(org_id,title,category,format) values ('aaaaaaaa-0000-0000-0000-000000000002','x','x','carousel')`); } catch { blocked = true; }
results.push(`cross-org insert blocked: ${blocked}`); if (!blocked) throw new Error("cross-org write");
// 未承認の予約は不可
blocked = false;
try { await db.exec(`insert into public.publishing_schedules(org_id,post_id,scheduled_at,approved_hash) select org_id,id,now(),'x' from public.content_posts limit 1`); } catch { blocked = true; }
results.push(`unapproved schedule blocked: ${blocked}`); if (!blocked) throw new Error("schedule guard");
// 承認履歴は変更不可
await db.exec(`insert into public.content_approvals(org_id,post_id,post_version,action,actor_name) select org_id,id,1,'requested','A' from public.content_posts limit 1`);
blocked = false;
try { await db.exec(`update public.content_approvals set comment='x'`); } catch { blocked = true; }
results.push(`approval update blocked: ${blocked}`); if (!blocked) throw new Error("append-only");
// 予約済みの投稿は内容を変更できない
await db.exec(`update public.content_posts set status='scheduled' where id=(select id from public.content_posts limit 1)`);
blocked = false;
try { await db.exec(`update public.content_posts set caption='改ざん' where status='scheduled'`); } catch { blocked = true; }
results.push(`scheduled post edit blocked: ${blocked}`); if (!blocked) throw new Error("post lock");
console.log(results.join("\n")); console.log("OK: migration + RLS checks passed");

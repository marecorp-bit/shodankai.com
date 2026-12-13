import Link from "next/link";
import { notFound } from "next/navigation";
import { q, one } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { claudeAvailable } from "@/lib/llm";
import { loadBrand, categoryLabel } from "@/lib/brand";
import { getPost, FORMAT_LABEL, contentHash } from "@/lib/posts";
import { latestChecks } from "@/lib/agents/content";
import { Card, PageHeader, Flash, StatusBadge, fmtDate, Empty } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { SlideEditor } from "@/components/SlideEditor";
import { Checks } from "@/components/Checks";
import { ApprovalForm } from "@/components/ApprovalForm";
import { savePostAction, regenerateAction, rerenderAction, checkAction, requestApprovalAction, applyRevisionAction } from "../../actions";

const REASON: Record<string, string> = { generated: "AI生成", regenerated: "再生成", edited: "手動編集", revised_by_checks: "チェック指摘を反映", revised_by_feedback: "修正指示を反映" };
const ACTION: Record<string, string> = { requested: "承認依頼", approved: "承認", rejected: "却下", revision_requested: "差し戻し" };

export default async function PostDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const ctx = await getCtx();
  const post = await getPost(ctx, id); if (!post) notFound();
  const { brand } = await loadBrand(ctx.orgId);
  const assets = await q<any>("select * from public.content_assets where org_id=$1 and post_id=$2 and is_current and kind='slide' order by position", [ctx.orgId, id]);
  const bg = await one<any>("select * from public.content_assets where org_id=$1 and post_id=$2 and kind='background' order by created_at desc limit 1", [ctx.orgId, id]);
  const checks = await latestChecks(ctx, id, post.version);
  const versions = await q<any>("select id, version, reason, created_at, snapshot from public.content_post_versions where org_id=$1 and post_id=$2 order by version desc", [ctx.orgId, id]);
  const approvals = await q<any>("select * from public.content_approvals where org_id=$1 and post_id=$2 order by created_at desc", [ctx.orgId, id]);
  const lastRevision = approvals.find((a) => a.action === "revision_requested");
  const claude = claudeAvailable();
  const editable = !["scheduled", "published"].includes(post.status);
  const ruleOk = checks.find((c) => c.kind === "rule")?.passed;
  const aiFail = checks.some((c) => c.kind !== "rule" && !c.passed);
  const needsManual = ["fact", "brand"].some((k) => !checks.find((c) => c.kind === k));
  const hashOk = post.content_hash ? post.content_hash === contentHash(post) : null;

  return (
    <>
      <PageHeader title={post.title} sub={`${categoryLabel(brand, post.category)} ・ ${FORMAT_LABEL[post.format] ?? post.format} ・ v${post.version} ・ 更新 ${fmtDate(post.updated_at, true)}`}>
        <StatusBadge status={post.status} />
        {post.generated_mode === "offline" && <span className="badge run-skipped">下書き枠（AI未接続）</span>}
        {post.generated_mode === "manual" && <span className="badge">手動編集</span>}
      </PageHeader>
      <Flash sp={sp} />
      {post.status === "needs_revision" && lastRevision && <div className="flash flash-err"><strong>差し戻しコメント（{lastRevision.actor_name}）:</strong> {lastRevision.comment}
        {claude && <form action={applyRevisionAction} style={{ marginTop: 8 }}><input type="hidden" name="id" value={id} />
          <SubmitButton className="btn btn-sm" pending="反映中…">AIで修正指示を反映して再チェック</SubmitButton></form>}</div>}

      <div className="split">
        <div>
          <Card title="カルーセルプレビュー（1080×1350）" right={<span className="small muted">{assets.length}枚 ・ 文字はプログラム描画</span>}>
            {assets.length ? <div className="carousel">{assets.map((a) => <a key={a.id} href={`/api/render/${a.id}`} target="_blank" rel="noreferrer"><img src={`/api/render/${a.id}`} alt={`スライド${a.position + 1}`} /></a>)}</div>
              : <Empty>画像がありません</Empty>}
            <div className="row" style={{ marginTop: 10, justifyContent: "flex-start" }}>
              {assets.map((a) => <a key={a.id} className="small" style={{ flex: "none" }} href={`/api/render/${a.id}?download`}>PNG{a.position + 1}</a>)}
            </div>
            {editable && <form action={rerenderAction} className="row" style={{ marginTop: 10, justifyContent: "flex-start" }}><input type="hidden" name="id" value={id} />
              {process.env.OPENAI_API_KEY && <label className="checkbox" style={{ flex: "none", margin: 0 }}><input type="checkbox" name="ai_bg" />表紙にAI背景（文字なし）を使う</label>}
              <span style={{ flex: "none" }}><SubmitButton className="btn btn-ghost btn-sm" pending="描画中…">画像を再生成</SubmitButton></span></form>}
            {bg && <p className="small muted">背景画像: {bg.generator} ／ {bg.license}</p>}
          </Card>
          {editable && <Card title="修正">
            <form action={savePostAction}>
              <input type="hidden" name="id" value={id} />
              <label>タイトル</label><input name="title" defaultValue={post.title} />
              <label>フック（1枚目で伝える一文）</label><input name="hook" defaultValue={post.hook ?? ""} />
              <h3>スライド</h3>
              <SlideEditor initial={post.slides} />
              <label>キャプション（{[...post.caption].length}/2200）</label><textarea name="caption" defaultValue={post.caption} style={{ minHeight: 220 }} />
              <label>ハッシュタグ（空白区切り）</label><input name="hashtags" defaultValue={post.hashtags.join(" ")} />
              <label>CTA</label><input name="cta" defaultValue={post.cta ?? ""} />
              <label>ストーリー告知文</label><input name="story_text" defaultValue={post.story_text ?? ""} />
              <div style={{ marginTop: 12 }}><SubmitButton pending="保存・再描画中…">保存（新しい版として保存）</SubmitButton></div>
            </form>
          </Card>}
          {post.reel_script && <Card title={`リール台本（約${post.reel_script.duration_sec}秒）`}>
            <table><thead><tr><th>秒</th><th>映像</th><th>ナレーション</th><th>テロップ</th></tr></thead><tbody>
              {post.reel_script.scenes.map((s, i) => <tr key={i}><td className="small">{s.seconds}</td><td className="small">{s.visual}</td><td className="small">{s.narration}</td><td className="small">{s.telop}</td></tr>)}</tbody></table>
            <p className="small muted">BGM: {post.reel_script.bgm_mood} ／ 動画の生成・編集 API 連携は今後対応</p>
          </Card>}
        </div>

        <div>
          <Card title="Instagram 表示イメージ">
            <div className="phone">
              <div className="phone-head"><div className="av">MARE</div>{brand.brand_name.toLowerCase()}</div>
              {assets[0] && <img src={`/api/render/${assets[0].id}`} alt="" />}
              <div className="phone-cap"><strong>{brand.brand_name.toLowerCase()}</strong> {post.caption}{"\n\n"}<span className="tags">{post.hashtags.join(" ")}</span></div>
            </div>
          </Card>
          <Card title="品質チェック" right={editable ? <form action={checkAction}><input type="hidden" name="id" value={id} /><SubmitButton className="btn btn-ghost btn-sm" pending="チェック中…">チェックを実行</SubmitButton></form> : null}>
            <Checks checks={checks} claude={claude} />
            {post.status === "draft" && <form action={requestApprovalAction}><input type="hidden" name="id" value={id} />
              <SubmitButton className="btn btn-teal">承認を依頼する</SubmitButton>
              {!ruleOk && <p className="small sev-error" style={{ fontWeight: 400 }}>機械チェックに合格すると承認依頼できます（先にチェックを実行してください）</p>}
              {aiFail && <p className="small sev-error" style={{ fontWeight: 400 }}>AIチェックの不合格項目を修正してください</p>}</form>}
          </Card>
          {post.status === "pending_approval" && <Card title="承認"><ApprovalForm postId={id} needsManual={needsManual} back={`/content/${id}`} /></Card>}
          {post.status === "approved" && <Card title="承認済み">
            <p className="small">内容ハッシュ: <code>{post.content_hash?.slice(0, 16)}…</code> {hashOk ? <span className="badge run-succeeded">承認時と一致</span> : <span className="badge run-failed">不一致</span>}</p>
            <Link href="/publishing" className="btn btn-sm">投稿管理で予約する</Link></Card>}
          {editable && claude && <Card title="再生成">
            <form action={regenerateAction}><input type="hidden" name="id" value={id} />
              <textarea name="instruction" placeholder="指示（例: もっと現場の場面を具体的に。3枚目は箇条書きに）" />
              <div style={{ marginTop: 8 }}><SubmitButton className="btn btn-ghost" pending="再生成中…（文章→画像→チェック）">指示を反映して再生成</SubmitButton></div></form>
          </Card>}
          <Card title="承認履歴">{approvals.length ? <ul className="list-plain small">{approvals.map((a) => <li key={a.id}>{fmtDate(a.created_at, true)} <strong>{ACTION[a.action]}</strong> v{a.post_version}（{a.actor_name}）{a.comment && <div className="muted">{a.comment}</div>}</li>)}</ul> : <Empty>まだありません</Empty>}</Card>
          <Card title="版の履歴">
            <ul className="list-plain small">{versions.map((v) => <li key={v.id}>v{v.version} {REASON[v.reason] ?? v.reason} <span className="muted">{fmtDate(v.created_at, true)}</span>
              <details><summary>内容</summary><div className="pre small" style={{ maxHeight: 200, overflow: "auto" }}>{(v.snapshot.slides ?? []).map((s: any, i: number) => `${i + 1}. ${s.heading}\n${s.body ?? ""}`).join("\n\n")}{"\n\n---\n"}{v.snapshot.caption}</div></details></li>)}</ul>
          </Card>
        </div>
      </div>
    </>
  );
}

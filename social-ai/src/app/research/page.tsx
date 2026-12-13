import { q } from "@/lib/db";
import { getCtx } from "@/lib/context";
import { claudeAvailable } from "@/lib/llm";
import { Card, PageHeader, Flash, Empty } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { runAgentAction } from "../actions";
import { ReportView } from "@/components/ReportView";

export default async function Research({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const reports = await q<any>("select * from public.research_reports where org_id=$1 and kind in ('trend','market') order by created_at desc limit 10", [ctx.orgId]);
  return (
    <>
      <PageHeader title="市場・トレンド調査" sub="中小企業DX・AI・地方創生・補助金などの動向を、出典URL・公開日付きで蓄積します。公開日が不明・古い情報はそのように表示します。" />
      <Flash sp={sp} />
      {!claudeAvailable() && <div className="flash flash-err">Claude API 未接続のため、トレンド調査は実行されません（偽のニュースは生成しません）。</div>}
      <Card title="調査を実行">
        <form action={runAgentAction}><input type="hidden" name="agent" value="trend" /><input type="hidden" name="back" value="/research" />
          <label>重点テーマ（任意）</label><input name="instruction" placeholder="例: 水産加工業の人手不足、HACCP、IT導入補助金" />
          <div style={{ marginTop: 10 }}><SubmitButton className="btn btn-teal" pending="調査中…（数分）">トレンド調査を実行</SubmitButton></div></form>
      </Card>
      <Card title="調査レポート">{reports.length ? reports.map((r) => <ReportView key={r.id} report={r} />) : <Empty>まだ調査結果はありません</Empty>}</Card>
    </>
  );
}

import { SubmitButton } from "./SubmitButton";
import { decideAction } from "@/app/actions";

export function ApprovalForm({ postId, needsManual, back }: { postId: string; needsManual: boolean; back: string }) {
  return (
    <form action={decideAction}>
      <input type="hidden" name="id" value={postId} /><input type="hidden" name="back" value={back} />
      {needsManual && <label className="checkbox" style={{ marginBottom: 8 }}><input type="checkbox" name="manual_confirm" />
        AIによるファクト/ブランドチェックが未実施です。内容の事実関係とブランド適合を人が確認しました</label>}
      <label>コメント・修正指示（差し戻し・却下では必須）</label>
      <textarea name="comment" placeholder="例: 2枚目の例をもっと具体的に。水産加工の出荷作業の場面にしてください" />
      <div className="row" style={{ marginTop: 10, justifyContent: "flex-start" }}>
        <span style={{ flex: "none" }}><SubmitButton name="action" value="approved" className="btn btn-teal">承認する</SubmitButton></span>
        <span style={{ flex: "none" }}><SubmitButton name="action" value="revision_requested" className="btn btn-ghost">差し戻す（修正指示）</SubmitButton></span>
        <span style={{ flex: "none" }}><SubmitButton name="action" value="rejected" className="btn btn-danger" confirm="却下しますか？">却下</SubmitButton></span>
      </div>
    </form>
  );
}

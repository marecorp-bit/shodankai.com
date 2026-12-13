import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { getCtx, integrations } from "@/lib/context";
import { one } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const metadata: Metadata = { title: "MARE Social AI", description: "MARE の Instagram AI 運用システム" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx();
  const counts = await one<{ pending: number; notes: number }>(
    `select (select count(*)::int from public.content_posts where org_id=$1 and status='pending_approval') pending,
            (select count(*)::int from public.notifications where org_id=$1 and read_at is null) notes`, [ctx.orgId]);
  const ints = await integrations();
  const offline = ints.filter((i) => i.phase === 1 && !i.connected);
  return (
    <html lang="ja">
      <body>
        <div className="shell">
          <Nav pending={counts?.pending ?? 0} orgName={ctx.orgName} />
          <main className="main">
            {offline.length > 0 && (
              <div className="conn-banner">
                <strong>未接続の外部サービス:</strong> {offline.map((i) => i.name).join("・")}
                <span className="muted"> — 該当機能は実行されず「未実行」として記録されます。生成物を偽装することはありません。</span>
              </div>
            )}
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}

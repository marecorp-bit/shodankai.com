import { NextResponse, type NextRequest } from "next/server";

// 管理画面の Basic 認証。ADMIN_PASSWORD が設定されていれば必須。
// 本番（Vercel）で未設定の場合は全リクエストを拒否する（秘密情報なしで公開されないように）。
export function proxy(req: NextRequest) {
  // 署名付き画像URL（Instagram が取得）と cron（CRON_SECRET で認証）は各ルートで認証する
  const p = req.nextUrl.pathname;
  if (p.startsWith("/api/public/") || p.startsWith("/api/cron/")) return NextResponse.next();
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) {
    if (process.env.VERCEL) return new NextResponse("ADMIN_PASSWORD が未設定です", { status: 503 });
    return NextResponse.next();
  }
  const user = process.env.ADMIN_USER || "mare";
  const h = req.headers.get("authorization");
  if (h?.startsWith("Basic ")) {
    const [u, p] = atob(h.slice(6)).split(":");
    if (u === user && p === pass) return NextResponse.next();
  }
  return new NextResponse("認証が必要です", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="MARE Social AI", charset="UTF-8"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

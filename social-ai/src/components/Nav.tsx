"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "ダッシュボード", icon: "◧" },
  { href: "/agents", label: "AIエージェント", icon: "◎" },
  { href: "/competitors", label: "競合分析", icon: "◫" },
  { href: "/research", label: "トレンド調査", icon: "◬" },
  { href: "/planning", label: "投稿企画", icon: "▦" },
  { href: "/content", label: "コンテンツ制作", icon: "▣" },
  { href: "/approvals", label: "承認管理", icon: "✓", badge: true },
  { href: "/publishing", label: "投稿管理", icon: "↗" },
  { href: "/instagram", label: "Instagram・自動運用", icon: "◉" },
  { href: "/analytics", label: "分析レポート", icon: "◔" },
  { href: "/brand", label: "ブランド設定", icon: "◇" },
];

export function Nav({ pending, orgName }: { pending: number; orgName: string }) {
  const path = usePathname();
  return (
    <nav className="nav">
      <div className="brand">
        <div className="logo">MARE</div>
        <div className="product">Social AI</div>
      </div>
      <ul>
        {ITEMS.map((i) => {
          const active = i.href === "/" ? path === "/" : path.startsWith(i.href);
          return (
            <li key={i.href}>
              <Link href={i.href} className={active ? "active" : ""}>
                <span className="icon">{i.icon}</span>{i.label}
                {i.badge && pending > 0 && <span className="count">{pending}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="nav-foot">{orgName}<br /><span>地域と未来をつなぐ、価値の接続点</span></div>
    </nav>
  );
}

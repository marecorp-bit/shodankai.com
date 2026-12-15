#!/usr/bin/env node
// 文面ファイルの機械チェック。使い方: node sales/bin/check-email.mjs <email.md>...
// 導入事例は mare-services.md の「現行」事例の引用行から読む（ハードコードしない）。
import { parseEmailFile } from "./approve.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.MARE_DATA_DIR || path.resolve(here, "../../../mare-sales-data");
const svc = fs.readFileSync(path.resolve(here, "../knowledge/mare-services.md"), "utf8");
const cur = svc.slice(svc.indexOf("現行"));
const CASE = cur.split("\n").find((l) => l.startsWith("  > ")).slice(4).trim();
// タナロク売場の初回メールの型（email-template-uriba.md のコードブロック）。【 】を含まない行は本文にそのまま含まれていること。
const tplSrc = fs.readFileSync(path.resolve(here, "../knowledge/email-template-uriba.md"), "utf8");
const TPL_LINES = tplSrc.split("```")[1].split("\n").map((l) => l.trim()).filter((l) => l && !l.includes("【"));
let bad = 0;
for (const f of process.argv.slice(2)) {
  const e = parseEmailFile(f); const raw = fs.readFileSync(f, "utf8");
  const c = JSON.parse(fs.readFileSync(`${DATA}/data/companies/${e.company_id}.json`, "utf8"));
  const form = e.to.startsWith("form:");
  const tanaroku = /タナロク売場/.test(e.body);
  const useTpl = tanaroku && !form && e.type === "initial";
  const missingTpl = useTpl ? TPL_LINES.filter((l) => !e.body.includes(l)) : [];
  if (missingTpl.length) console.error(`[${e.company_id}] 型の文が見つかりません:\n  ` + missingTpl.join("\n  "));
  const r = {
    template: missingTpl.length === 0,
    subject: !useTpl || /^.+様の.+の売場の管理について、情報交換のお願い$/.test(e.subject),
    noBracket: !/[【】]/.test(e.body),
    case: !tanaroku || useTpl || e.body.includes(CASE),
    noHeisha: !e.body.includes("弊社"),
    noOldName: !e.body.includes("売場ノート"),
    noUniqloTieup: !/ユニクロ[^。]*(提携|公認|搭載|と同じ仕組み|推奨値)/.test(e.body),
    // メールは Gmail コネクタが本文の URL・ドメインを Google の転送用 URL に書き換えるため（2026-12-10 確認）、
    // URL は本文に書かず、添付 PDF の最後のページ（デモ・LINE・Web のリンクと QR）へ案内する。フォーム文面は従来どおり URL を書く。
    line: form ? e.body.includes("https://line.me/R/ti/p/@324eahss") : e.body.includes("LINE でのご相談も、同じページから承っております。"),
    demo: useTpl || e.body.includes("「タナロク在庫」") && (form
      ? e.body.includes("https://demo.uriba.tanaroku.com/demo") && e.body.includes("https://demo.tanaroku.com/demo")
      : e.body.includes("資料の最後のページから、タナロク売場・タナロク在庫とも実際の画面を架空のデータでお試しいただけます")),
    noUrlInMail: form || !/https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|jp|net|co\.jp|me)\b/i.test(e.body.replace(/[\w.+-]+@[\w.-]+/g, "")),
    noKK: !/株式会社\s*MARE/.test(e.body), noPH: !/\{\{|【要記入】|TODO|〇〇/.test(e.subject + e.body),
    toOK: form || (c.contact?.emails || []).map((x) => x.toLowerCase()).includes(e.to.toLowerCase()),
    cc: form ? e.cc.length === 0 : e.cc.join() === "k.sunago@withmare.jp",
    att: form ? e.attachments.length === 0 : e.attachments.join() === "tanaroku-uriba",
    attSentence: form || e.body.includes("資料（PDF）を添付"),
    sig: /\nMARE 松山\n/.test(e.body) && !e.body.includes("代表 松山") && (form ? e.body.includes("https://withmare.jp/") : !e.body.includes("withmare.jp/")) && e.body.includes("以後ご連絡はいたしません"),
    selfOK: !/: NG/.test(raw),
  };
  const ok = Object.values(r).every(Boolean); if (!ok) bad++;
  console.log(ok ? "OK " : "NG ", e.company_id, e.to, "|", e.subject, "|", JSON.stringify(r));
}
process.exit(bad ? 1 : 0);

"""連続取り込みテスト用に、氏名・会社・レイアウト・傾き・明るさの異なる名刺画像を N 枚生成する（合成データ）。
使い方: python3 tools/make_many_cards.py <出力ディレクトリ> [枚数=100] [乱数シード=1]
"""
import json, os, random, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

GOTHIC = "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf"
MINCHO = "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"  # 2 種類目の書体（明朝が無いため別のゴシック）
SURNAMES = ["佐藤","鈴木","高橋","田中","伊藤","渡辺","山本","中村","小林","加藤","吉田","山田","佐々木","山口","松本","井上","木村","林","清水","山崎","森","池田","橋本","阿部","石川","前田","藤田","小川","岡田","後藤","長谷川","村上","近藤","石井","斎藤","坂本","遠藤","青木","藤井","西村"]
GIVEN = ["太郎","一郎","健太","翔","大輔","拓也","直樹","誠","浩","隆","花子","美咲","陽子","恵","由美","愛","真由美","智子","さくら","彩","健之介","優子","和也","達也","裕子","亮","千尋","悠斗","結衣","蓮"]
STEMS = ["サンプル","ミライ","アオバ","ひかり","東洋","日本中央","グリーン","テクノ","北斗","大和","ソレイユ","みなと","フジ","さくら","丸星","ネクスト","光陽","双葉","明和","オーシャン"]
TYPES = ["商事","建設","工業","システム","フーズ","不動産","物流","電機","製作所","ホールディングス","コンサルティング","デザイン"]
FORMS = [("株式会社{}", True), ("{}株式会社", True), ("(株){}", True), ("有限会社{}", True), ("合同会社{}", True)]
DEPTS = ["営業部","総務部","経営企画室","開発部","営業本部 第二営業部","人事部","購買部","工事部","マーケティング部","カスタマーサポート課"]
TITLES = ["部長","課長","主任","係長","代表取締役","取締役","マネージャー","担当","室長","代表取締役社長"]
PLACES = [("東京都","千代田区丸の内"),("東京都","港区芝浦"),("大阪府","大阪市北区梅田"),("愛知県","名古屋市中村区名駅"),("福岡県","福岡市博多区博多駅前"),("北海道","札幌市中央区北五条西"),("神奈川県","横浜市西区みなとみらい"),("京都府","京都市下京区四条通"),("宮城県","仙台市青葉区中央"),("広島県","広島市中区紙屋町")]
ROMA = {"佐藤":"sato","鈴木":"suzuki","高橋":"takahashi","田中":"tanaka","伊藤":"ito","渡辺":"watanabe","山本":"yamamoto","中村":"nakamura","小林":"kobayashi","加藤":"kato","吉田":"yoshida","山田":"yamada","佐々木":"sasaki","山口":"yamaguchi","松本":"matsumoto","井上":"inoue","木村":"kimura","林":"hayashi","清水":"shimizu","山崎":"yamazaki","森":"mori","池田":"ikeda","橋本":"hashimoto","阿部":"abe","石川":"ishikawa","前田":"maeda","藤田":"fujita","小川":"ogawa","岡田":"okada","後藤":"goto","長谷川":"hasegawa","村上":"murakami","近藤":"kondo","石井":"ishii","斎藤":"saito","坂本":"sakamoto","遠藤":"endo","青木":"aoki","藤井":"fujii","西村":"nishimura"}
DOMAINS = ["sample","mirai","aoba","hikari","toyo","nc","green","techno","hokuto","yamato","soleil","minato","fuji","sakura","marusei","next","koyo","futaba","meiwa","ocean"]

def font(size, mincho=False):
    return ImageFont.truetype(MINCHO if mincho else GOTHIC, size)

def make(rng, i):
    sur, giv = rng.choice(SURNAMES), rng.choice(GIVEN)
    si = rng.randrange(len(STEMS)); stem = STEMS[si] + rng.choice(TYPES)
    form, _ = rng.choice(FORMS); company = form.format(stem)
    dept, title = rng.choice(DEPTS), rng.choice(TITLES)
    pref, city = rng.choice(PLACES)
    postal = f"{rng.randint(100,999)}-{rng.randint(0,9999):04d}"
    addr = f"{pref}{city}{rng.randint(1,9)}-{rng.randint(1,30)}-{rng.randint(1,20)}"
    area = rng.choice(["03","06","052","092","011","045","075","022","082"])
    rest = 8 if len(area) == 2 else 7
    num = str(rng.randint(10**(rest-1), 10**rest - 1))
    tel = f"{area}-{num[:rest-4]}-{num[rest-4:]}"
    fax = f"{area}-{num[:rest-4]}-{int(num[rest-4:])+1:04d}"[:len(tel)]
    mob = f"0{rng.choice([7,8,9])}0-{rng.randint(1000,9999)}-{rng.randint(1000,9999)}"
    email = f"{ROMA[sur]}{rng.choice(['', '.'+str(rng.randint(1,99))])}@{DOMAINS[si]}{rng.choice(['.co.jp','.jp','.com'])}"
    has_mobile, has_fax = rng.random() < 0.6, rng.random() < 0.5
    W, H = 910, 550
    img = Image.new("RGB", (W, H), rng.choice([(255,255,255),(250,248,240),(245,247,250)]))
    d = ImageDraw.Draw(img)
    ink = rng.choice([(20,20,30),(28,51,97),(40,40,40)])
    mincho = rng.random() < 0.3
    name_size = rng.randint(48, 66)
    small = rng.randint(17, 21)
    layout = rng.choice(["left", "center", "logo"])
    x0 = 50 if layout != "center" else 0
    def text(x, y, s, size, center=False):
        f = font(size, mincho)
        if center:
            w = d.textlength(s, font=f); x = (W - w) / 2
        d.text((x, y), s, font=f, fill=ink)
    c = layout == "center"
    if layout == "logo":
        d.ellipse([W-150, 30, W-50, 130], outline=ink, width=5)
        d.rectangle([0, H-18, W, H], fill=ink)
    text(x0, 40, company, rng.randint(26, 34), c)
    text(x0, 150, f"{dept}　{title}", 22, c)
    text(x0, 185, f"{sur}　{giv}", name_size, c)
    lines = [f"〒{postal} {addr}", f"TEL {tel}" + (f"  FAX {fax}" if has_fax else "")]
    if has_mobile: lines.append(f"携帯 {mob}")
    lines.append(f"E-mail: {email}")
    y = H - 40 - len(lines) * (small + 9)
    for ln in lines:
        text(x0, y, ln, small, c); y += small + 9
    # 撮影条件
    scale = rng.uniform(1.1, 1.4)
    card = img.resize((int(W*scale), int(H*scale)))
    bg = tuple(rng.randint(40, 110) for _ in range(3))
    angle = rng.uniform(-14, 14)
    card = card.rotate(angle, expand=True, fillcolor=bg, resample=Image.BICUBIC)
    canvas = Image.new("RGB", (1500, 2000), bg)
    canvas.paste(card, ((1500-card.width)//2 + rng.randint(-60, 60), (2000-card.height)//2 + rng.randint(-200, 200)))
    canvas = canvas.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.2)))
    canvas = ImageEnhance.Brightness(canvas).enhance(rng.uniform(0.5, 1.1))
    ans = {"name": f"{sur} {giv}", "company": company, "phones": [tel], "mobiles": [mob] if has_mobile else [], "faxes": [fax] if has_fax else [], "emails": [email],
           "postalCode": postal, "department": dept, "title": title, "angle": round(angle, 1)}
    return canvas, ans

if __name__ == "__main__":
    out = sys.argv[1]; n = int(sys.argv[2]) if len(sys.argv) > 2 else 100; seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    os.makedirs(out, exist_ok=True)
    rng = random.Random(seed)
    answers = {}
    for i in range(n):
        img, ans = make(rng, i)
        name = f"card{i:03d}.jpg"
        img.save(os.path.join(out, name), quality=88)
        answers[name] = ans
    json.dump(answers, open(os.path.join(out, "answers.json"), "w"), ensure_ascii=False, indent=1)
    print("generated", n)

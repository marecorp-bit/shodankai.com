"""テスト用の名刺画像を生成する（合成データ）。
使い方: python3 tools/make_cards.py <出力ディレクトリ>
各カードの正解データ（answers.json）も出力する。
"""
import json, sys, os, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

FONT = "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf"
MINCHO = "/usr/share/fonts/opentype/ipafont-mincho/ipam.ttf"
W, H = 910, 550  # 91x55mm を 10px/mm で

def font(size, mincho=False):
    path = MINCHO if mincho and os.path.exists(MINCHO) else FONT
    return ImageFont.truetype(path, size)

CARDS = [
    {"id": "standard", "lines": [
        ("株式会社サンプル商事", 40, 40, 34),
        ("営業本部 第一営業部 課長", 40, 150, 24),
        ("山田 太郎", 40, 190, 64),
        ("やまだ たろう", 44, 270, 20),
        ("〒100-0005 東京都千代田区丸の内1-2-3", 40, 380, 20),
        ("丸の内サンプルビル 12F", 40, 408, 20),
        ("TEL 03-1234-5678  FAX 03-1234-5679", 40, 440, 20),
        ("携帯 090-1111-2222", 40, 468, 20),
        ("E-mail: t.yamada@sample.co.jp", 40, 496, 20)],
     "answer": {"name": "山田 太郎", "company": "株式会社サンプル商事", "phones": ["03-1234-5678"], "mobiles": ["090-1111-2222"], "emails": ["t.yamada@sample.co.jp"]}},
    {"id": "english", "lines": [
        ("ABCテクノロジー株式会社", 40, 40, 32),
        ("ABC Technology Co., Ltd.", 40, 84, 20),
        ("代表取締役社長", 40, 160, 22),
        ("鈴木 一郎", 40, 195, 60),
        ("Ichiro Suzuki", 40, 270, 22),
        ("大阪府大阪市北区梅田2-4-9", 40, 410, 20),
        ("Tel: 06-1234-5678", 40, 440, 20),
        ("ichiro@abc-tech.com", 40, 470, 20)],
     "answer": {"name": "鈴木 一郎", "company": "ABCテクノロジー株式会社", "phones": ["06-1234-5678"], "emails": ["ichiro@abc-tech.com"]}},
    {"id": "multi", "lines": [
        ("(株)ミライ建設", 40, 40, 34),
        ("工事部 主任", 40, 150, 22),
        ("佐藤 花子", 40, 185, 60),
        ("TEL 045-123-4567 / 直通 045-123-4500", 40, 400, 19),
        ("FAX 045-123-4568", 40, 428, 19),
        ("携帯 080-3333-4444", 40, 456, 19),
        ("sato@mirai-kensetsu.jp / hanako@mirai.jp", 40, 484, 19)],
     "answer": {"name": "佐藤 花子", "company": "(株)ミライ建設", "phones": ["045-123-4567", "045-123-4500"], "mobiles": ["080-3333-4444"], "emails": ["sato@mirai-kensetsu.jp", "hanako@mirai.jp"]}},
    {"id": "small", "lines": [
        ("一般社団法人日本中小製造業デジタル化推進協議会", 30, 30, 22),
        ("事務局長", 30, 160, 16),
        ("髙橋 健之介", 30, 185, 44),
        ("〒530-0001 大阪府大阪市北区梅田3-1-1", 30, 430, 14),
        ("TEL 06-5555-6666", 30, 455, 14),
        ("takahashi@jmd.or.jp", 30, 480, 14)],
     "answer": {"name": "髙橋 健之介", "company": "一般社団法人日本中小製造業デジタル化推進協議会", "phones": ["06-5555-6666"], "emails": ["takahashi@jmd.or.jp"]}},
]

def render(card, vertical=False):
    img = Image.new("RGB", (W, H), "white")
    d = ImageDraw.Draw(img)
    for text, x, y, size in card["lines"]:
        d.text((x, y), text, font=font(size), fill=(20, 20, 30))
    d.rectangle([W - 140, 30, W - 40, 90], outline=(28, 51, 97), width=4)  # ロゴ風の装飾
    return img

def vertical_card():
    img = Image.new("RGB", (H, W), "white")  # 縦型
    d = ImageDraw.Draw(img)
    def vtext(x, y, text, size):
        for i, ch in enumerate(text):
            d.text((x, y + i * (size + 4)), ch, font=font(size, True), fill=(20, 20, 30))
    vtext(460, 60, "株式会社和風堂", 30)
    vtext(300, 140, "田中誠", 64)
    vtext(200, 160, "営業部長", 22)
    vtext(80, 120, "電話〇三-一二三四-五六七八", 18)
    return img, {"name": "田中誠", "company": "株式会社和風堂"}

def place(card_img, bg=(70, 72, 78), angle=0, dark=1.0, out=(1500, 2000)):
    canvas = Image.new("RGB", out, bg)
    c = card_img.rotate(angle, expand=True, fillcolor=bg, resample=Image.BICUBIC)
    cx = (out[0] - c.width) // 2; cy = (out[1] - c.height) // 2
    canvas.paste(c, (cx, cy))
    canvas = canvas.filter(ImageFilter.GaussianBlur(0.8))
    if dark != 1.0: canvas = ImageEnhance.Brightness(canvas).enhance(dark)
    return canvas

if __name__ == "__main__":
    outdir = sys.argv[1]; os.makedirs(outdir, exist_ok=True)
    answers = {}
    for c in CARDS:
        img = render(c)
        place(img.resize((W * 13 // 10, H * 13 // 10))).save(f"{outdir}/{c['id']}.jpg", quality=90)
        answers[c["id"]] = c["answer"]
    std = render(CARDS[0]).resize((W * 13 // 10, H * 13 // 10))
    place(std, angle=12).save(f"{outdir}/tilted.jpg", quality=90); answers["tilted"] = CARDS[0]["answer"]
    place(std, dark=0.45).save(f"{outdir}/dark.jpg", quality=90); answers["dark"] = CARDS[0]["answer"]
    v, a = vertical_card()
    place(v.resize((v.width * 13 // 10, v.height * 13 // 10))).save(f"{outdir}/vertical.jpg", quality=90); answers["vertical"] = a
    render(CARDS[0]).save(f"{outdir}/flat_standard.png")
    json.dump(answers, open(f"{outdir}/answers.json", "w"), ensure_ascii=False, indent=1)
    print("ok", len(answers))

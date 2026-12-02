import XCTest
@testable import MeishiCore

/// 行データの簡易生成。y は上端、h は文字の高さ（正規化座標）。
func L(_ text: String, _ y: Double, _ h: Double = 0.05, x: Double = 0.08, w: Double = 0.6, conf: Float = 1.0) -> OCRLine {
    OCRLine(text: text, confidence: conf, box: OCRRect(x: x, y: y, width: w, height: h))
}

/// 注意: 以下は Vision が返すと想定した「合成データ」であり、実際の名刺での実測値ではない。
/// 実機での精度測定はアプリ内の「精度レポート」で行う（docs/TEST_PLAN.md）。
final class CardParserTests: XCTestCase {
    let parser = CardParser()
    let evaluator = ScanEvaluator()

    func testStandardJapaneseHorizontal() {
        let lines = [
            L("株式会社サンプル商事", 0.06, 0.05),
            L("営業本部 第一営業部 課長", 0.25, 0.04),
            L("山田 太郎", 0.33, 0.11),
            L("やまだ たろう", 0.46, 0.03),
            L("〒100-0005 東京都千代田区丸の内1-2-3", 0.65, 0.035),
            L("丸の内サンプルビル 12F", 0.70, 0.035),
            L("TEL 03-1234-5678 FAX 03-1234-5679", 0.76, 0.035),
            L("携帯 090-1111-2222", 0.81, 0.035),
            L("E-mail: t.yamada@sample.co.jp", 0.86, 0.035),
            L("https://www.sample.co.jp", 0.91, 0.035),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.company, "株式会社サンプル商事")
        XCTAssertEqual(c.name, "山田 太郎")
        XCTAssertEqual(c.nameKana, "やまだ たろう")
        XCTAssertEqual(c.department, "営業本部 第一営業部")
        XCTAssertEqual(c.title, "課長")
        XCTAssertEqual(c.postalCode, "100-0005")
        XCTAssertEqual(c.address, "東京都千代田区丸の内1-2-3 丸の内サンプルビル 12F")
        XCTAssertEqual(c.phones, ["03-1234-5678"])
        XCTAssertEqual(c.faxes, ["03-1234-5679"])
        XCTAssertEqual(c.mobiles, ["090-1111-2222"])
        XCTAssertEqual(c.emails, ["t.yamada@sample.co.jp"])
        XCTAssertEqual(c.websites, ["https://www.sample.co.jp"])
        XCTAssertEqual(evaluator.evaluate(variant: "t", lines: lines).report.verdict, .autoRegister)
    }

    func testEnglishBilingualCard() {
        let lines = [
            L("ABCテクノロジー株式会社", 0.05, 0.05),
            L("ABC Technology Co., Ltd.", 0.11, 0.03),
            L("代表取締役社長", 0.25, 0.035),
            L("President & CEO", 0.30, 0.03),
            L("鈴木 一郎", 0.36, 0.10),
            L("Ichiro Suzuki", 0.48, 0.035),
            L("大阪府大阪市北区梅田2-4-9", 0.70, 0.03),
            L("Tel: +81-6-1234-5678", 0.78, 0.03),
            L("Mobile: +81-80-9876-5432", 0.83, 0.03),
            L("ichiro@abc-tech.com", 0.88, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.company, "ABCテクノロジー株式会社")
        XCTAssertEqual(c.name, "鈴木 一郎")
        XCTAssertEqual(c.title, "代表取締役社長")
        XCTAssertEqual(c.phones, ["+81-6-1234-5678"])
        XCTAssertEqual(c.mobiles, ["+81-80-9876-5432"])
        XCTAssertEqual(c.emails, ["ichiro@abc-tech.com"])
        XCTAssertTrue(c.others.contains("ABC Technology Co., Ltd."))
        XCTAssertTrue(c.others.contains("Ichiro Suzuki"))
        XCTAssertTrue(QualityChecker.isValidPhone(c.phones[0]))
        XCTAssertTrue(QualityChecker.isValidPhone(c.mobiles[0]))
    }

    func testMultiplePhonesAndEmails() {
        let lines = [
            L("(株)ミライ建設", 0.05, 0.05),
            L("工事部 主任", 0.2, 0.035),
            L("佐藤 花子", 0.27, 0.1),
            L("本社 TEL 045-123-4567 / 直通 045-123-4500", 0.7, 0.03),
            L("FAX 045-123-4568", 0.75, 0.03),
            L("090-3333-4444", 0.8, 0.03),
            L("sato@mirai-kensetsu.jp / hanako.sato@gmail.com", 0.85, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.company, "(株)ミライ建設")
        XCTAssertEqual(c.name, "佐藤 花子")
        XCTAssertEqual(c.department, "工事部")
        XCTAssertEqual(c.title, "主任")
        XCTAssertEqual(c.phones, ["045-123-4567", "045-123-4500"])
        XCTAssertEqual(c.faxes, ["045-123-4568"])
        XCTAssertEqual(c.mobiles, ["090-3333-4444"])
        XCTAssertEqual(c.emails, ["sato@mirai-kensetsu.jp", "hanako.sato@gmail.com"])
    }

    func testFullWidthAndLongCompanyName() {
        let lines = [
            L("一般社団法人日本中小製造業デジタル化推進協議会", 0.05, 0.035, w: 0.9),
            L("事務局長", 0.25, 0.035),
            L("髙橋 健之介", 0.3, 0.09),
            L("ＴＥＬ：０３－５５５５－６６６６", 0.8, 0.03),
            L("ｔａｋａｈａｓｈｉ＠ｊｍｄ．ｏｒ．ｊｐ", 0.85, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.company, "一般社団法人日本中小製造業デジタル化推進協議会")
        XCTAssertEqual(c.name, "髙橋 健之介")
        XCTAssertEqual(c.title, "事務局長")
        XCTAssertEqual(c.phones, ["03-5555-6666"])
        XCTAssertEqual(c.emails, ["takahashi@jmd.or.jp"])
    }

    func testNameWithTitleOnSameLine() {
        let lines = [
            L("株式会社グリーンフーズ", 0.05, 0.05),
            L("商品開発部 部長 田中 誠", 0.3, 0.07),
            L("tanaka@greenfoods.co.jp", 0.85, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.name, "田中 誠")
        XCTAssertEqual(c.department, "商品開発部")
        XCTAssertEqual(c.title, "部長")
    }

    func testSurnameEndingWithBuIsNotDepartment() {
        let lines = [
            L("有限会社ほしの", 0.05, 0.05),
            L("阿部 真一", 0.3, 0.1),
            L("営業担当", 0.45, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.name, "阿部 真一")
        XCTAssertEqual(c.title, "営業担当")
    }

    func testPostalOnSeparateLineFromAddress() {
        let lines = [
            L("株式会社テスト", 0.05, 0.05),
            L("伊藤 美咲", 0.3, 0.1),
            L("〒530-0001", 0.65, 0.03),
            L("大阪市北区梅田3-1-1 グランフロント 8階", 0.70, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.postalCode, "530-0001")
        XCTAssertEqual(c.address, "大阪市北区梅田3-1-1 グランフロント 8階")
    }

    func testCompanyWithDepartmentOnSameLine() {
        let lines = [
            L("株式会社ABC 東京支店", 0.05, 0.05),
            L("中村 翔", 0.3, 0.1),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.company, "株式会社ABC")
        XCTAssertEqual(c.department, "東京支店")
    }

    func testMissingCompanyGoesToReview() {
        let lines = [
            L("フリーランス デザイナー", 0.2, 0.035),
            L("小林 さくら", 0.3, 0.1),
            L("sakura@example.com", 0.8, 0.03),
        ]
        let a = evaluator.evaluate(variant: "t", lines: lines)
        XCTAssertEqual(a.card.name, "小林 さくら")
        XCTAssertEqual(a.card.company, "")
        XCTAssertEqual(a.report.verdict, .needsReview)
    }

    func testMissingPhoneStillAutoRegisters() {
        let lines = [
            L("株式会社サンプル", 0.05, 0.05),
            L("加藤 大輔", 0.3, 0.1),
        ]
        XCTAssertEqual(evaluator.evaluate(variant: "t", lines: lines).report.verdict, .autoRegister)
    }

    func testLowConfidenceNameNeedsReview() {
        let lines = [
            L("株式会社サンプル", 0.05, 0.05),
            L("加藤 大輔", 0.3, 0.1, conf: 0.1),
        ]
        let r = evaluator.evaluate(variant: "t", lines: lines).report
        XCTAssertEqual(r.verdict, .needsReview)
        XCTAssertTrue(r.errors.contains { $0.field == .name })
    }

    func testEmptyOCRFails() {
        XCTAssertEqual(evaluator.evaluate(variant: "t", lines: []).report.verdict, .failed)
        XCTAssertEqual(evaluator.evaluate(variant: "t", lines: [L("ロゴ", 0.1)]).report.verdict, .failed)
    }

    func testInvalidPhoneIsWarningNotBlocking() {
        let lines = [
            L("株式会社サンプル", 0.05, 0.05),
            L("加藤 大輔", 0.3, 0.1),
            L("TEL 03-1234-567", 0.8, 0.03),
        ]
        let r = evaluator.evaluate(variant: "t", lines: lines).report
        XCTAssertEqual(r.verdict, .autoRegister)
        XCTAssertTrue(r.warnings.contains { $0.field == .phone })
    }

    func testOCRMisreadPostalMark() {
        let lines = [
            L("株式会社サンプル", 0.05, 0.05),
            L("加藤 大輔", 0.3, 0.1),
            L("T060-0001 北海道札幌市中央区北1条西2丁目", 0.8, 0.03),
        ]
        let c = parser.parse(lines)
        XCTAssertEqual(c.postalCode, "060-0001")
        XCTAssertTrue(c.address.hasPrefix("北海道札幌市"))
    }

    func testBestAttemptSelection() {
        let bad = evaluator.evaluate(variant: "a", lines: [L("株式会社サンプル", 0.05), L("加藤 大輔", 0.3, 0.1, conf: 0.1)])
        let good = evaluator.evaluate(variant: "b", lines: [L("株式会社サンプル", 0.05), L("加藤 大輔", 0.3, 0.1)])
        XCTAssertEqual(ScanEvaluator.best(of: [bad, good])?.variant, "b")
    }

    func testCrossCheckFlagsDisagreement() {
        let a = evaluator.evaluate(variant: "a", lines: [L("株式会社サンプル", 0.05), L("加藤 大輔", 0.3, 0.1)])
        let b = evaluator.evaluate(variant: "b", lines: [L("株式会社サンプル", 0.05), L("木村 拓也", 0.3, 0.1)])
        let r = ScanEvaluator.crossCheck(a, against: [b])
        XCTAssertEqual(r.report.verdict, .needsReview)
    }

    func testBackSideMerge() {
        var front = parser.parse([L("株式会社サンプル", 0.05), L("加藤 大輔", 0.3, 0.1)])
        let back = parser.parse([L("Sample Inc.", 0.05), L("Daisuke Kato", 0.3, 0.1), L("kato@sample.jp", 0.8, 0.03), L("TEL 03-1111-2222", 0.85, 0.03)])
        front.merge(back)
        XCTAssertEqual(front.name, "加藤 大輔")
        XCTAssertEqual(front.emails, ["kato@sample.jp"])
        XCTAssertEqual(front.phones, ["03-1111-2222"])
        XCTAssertTrue(front.others.contains("Daisuke Kato"))
    }

    func testFreeDialAndIPPhone() {
        XCTAssertTrue(QualityChecker.isValidPhone("0120-123-456"))
        XCTAssertTrue(QualityChecker.isValidPhone("050-1234-5678"))
        XCTAssertFalse(QualityChecker.isValidPhone("090-1234-567"))
        XCTAssertTrue(QualityChecker.isValidPhone("(03)1234-5678"))
    }
}

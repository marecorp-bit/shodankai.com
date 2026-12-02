import XCTest
@testable import MeishiCore

final class KanaTests: XCTestCase {
    func testSections() {
        XCTAssertEqual(Kana.section(forReading: "やまだ"), "や")
        XCTAssertEqual(Kana.section(forReading: "ヤマダ"), "や")
        XCTAssertEqual(Kana.section(forReading: "がとう"), "か")
        XCTAssertEqual(Kana.section(forReading: "ぱく"), "は")
        XCTAssertEqual(Kana.section(forReading: "わたなべ"), "わ")
        XCTAssertEqual(Kana.section(forReading: ""), "他")
        XCTAssertEqual(Kana.section(forReading: "Smith"), "他")
    }

    func testSortKeyOrdersUnknownLast() {
        let keys = [Kana.sortKey(reading: "", fallback: "山田"), Kana.sortKey(reading: "あべ", fallback: "阿部"), Kana.sortKey(reading: "わだ", fallback: "和田")]
        XCTAssertEqual(keys.sorted(), [keys[1], keys[2], keys[0]])
    }

    func testConversion() {
        XCTAssertEqual(Kana.toHiragana("ヤマダ タロウ"), "やまだ たろう")
        XCTAssertEqual(Kana.toKatakana("やまだ"), "ヤマダ")
        XCTAssertTrue(Kana.isKanaOnly("ヤマダ タロウ"))
        XCTAssertFalse(Kana.isKanaOnly("山田"))
    }
}

final class CompanyMatcherTests: XCTestCase {
    func testVariants() {
        XCTAssertEqual(CompanyMatcher.exactKey("(株)ABC"), CompanyMatcher.exactKey("株式会社ＡＢＣ"))
        XCTAssertNotEqual(CompanyMatcher.exactKey("株式会社ABC"), CompanyMatcher.exactKey("ABC株式会社"))
        XCTAssertEqual(CompanyMatcher.looseKey("株式会社ABC"), CompanyMatcher.looseKey("ABC株式会社"))
        XCTAssertEqual(CompanyMatcher.looseKey("㈱ABC"), CompanyMatcher.looseKey("ABC Co., Ltd."))
    }

    func testGroups() {
        let a = UUID(), b = UUID(), c = UUID(), d = UUID()
        let groups = CompanyMatcher.findVariantGroups([(a, "株式会社ABC"), (b, "ABC株式会社"), (c, "(株)ABC"), (d, "株式会社XYZ")])
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(Set(groups[0].ids), [a, b, c].reduce(into: Set<UUID>()) { $0.insert($1) })
    }

    func testSimilarNameOCRError() {
        let a = UUID(), b = UUID()
        let groups = CompanyMatcher.findVariantGroups([(a, "株式会社サンプル商事"), (b, "株式会社サンブル商事")])
        XCTAssertEqual(groups.count, 1)
    }
}

final class DuplicateTests: XCTestCase {
    func fp(_ name: String, _ company: String, phones: [String] = [], mobiles: [String] = [], emails: [String] = []) -> ContactFingerprint {
        ContactFingerprint(id: UUID(), name: name, company: company, phones: phones, mobiles: mobiles, emails: emails)
    }

    func testSamePerson() {
        let existing = fp("山田 太郎", "株式会社ABC", emails: ["t@abc.jp"])
        let m = DuplicateDetector.findMatches(for: fp("山田太郎", "(株)ABC"), in: [existing])
        XCTAssertEqual(m.count, 1)
        XCTAssertFalse(m[0].possibleJobChange)
    }

    func testJobChange() {
        let existing = fp("山田 太郎", "株式会社ABC", mobiles: ["090-1111-2222"])
        let m = DuplicateDetector.findMatches(for: fp("山田 太郎", "株式会社XYZ", mobiles: ["09011112222"]), in: [existing])
        XCTAssertEqual(m.count, 1)
        XCTAssertTrue(m[0].possibleJobChange)
    }

    func testColleagueSharingMainLineIsNotDuplicate() {
        let existing = fp("山田 太郎", "株式会社ABC", phones: ["03-1234-5678"])
        let m = DuplicateDetector.findMatches(for: fp("佐藤 次郎", "株式会社ABC", phones: ["03-1234-5678"]), in: [existing])
        XCTAssertTrue(m.isEmpty)
    }
}

final class ExportTests: XCTestCase {
    func sample() -> ExportContact {
        var c = ExportContact()
        c.name = "山田 太郎"; c.nameKana = "やまだ たろう"; c.company = "株式会社ABC"
        c.department = "営業部"; c.title = "課長"; c.phones = ["03-1234-5678"]; c.mobiles = ["090-1111-2222"]
        c.emails = ["t@abc.jp"]; c.address = "東京都千代田区1-1"; c.postalCode = "100-0001"
        c.memo = "展示会で交換, 要フォロー"
        return c
    }

    func testCSV() {
        let data = CSVExporter.export([sample()])
        XCTAssertEqual(Array(data.prefix(3)), [0xEF, 0xBB, 0xBF])
        let text = String(data: data.dropFirst(3), encoding: .utf8)!
        XCTAssertTrue(text.contains("\"展示会で交換, 要フォロー\""))
        XCTAssertTrue(text.hasPrefix("氏名,ふりがな,会社名"))
    }

    func testVCard() {
        let v = VCardExporter.vcard(for: sample())
        XCTAssertTrue(v.contains("N:山田;太郎;;;"))
        XCTAssertTrue(v.contains("X-PHONETIC-LAST-NAME:ヤマダ"))
        XCTAssertTrue(v.contains("ORG:株式会社ABC;営業部"))
        XCTAssertTrue(v.contains("TEL;TYPE=CELL,VOICE:090-1111-2222"))
        XCTAssertTrue(v.contains("NOTE:展示会で交換\\, 要フォロー"))
    }
}

final class ArchiveTests: XCTestCase {
    func testRoundTripInSmallPieces() throws {
        var out = Data()
        let w = try BackupArchive.Writer { out.append($0) }
        let img = Data((0..<100_000).map { UInt8($0 % 251) })
        try w.add(path: "db.json", data: Data("{\"a\":1}".utf8))
        try w.add(path: "images/x.jpg", data: img)
        try w.finish()

        let r = BackupArchive.Reader()
        var entries: [(path: String, data: Data)] = []
        var i = 0
        while i < out.count {
            let end = min(i + 777, out.count)
            entries += try r.feed(out.subdata(in: i..<end))
            i = end
        }
        try r.close()
        XCTAssertEqual(entries.map(\.path), ["db.json", "images/x.jpg"])
        XCTAssertEqual(entries[1].data, img)
    }

    func testRejectsPathTraversal() throws {
        var out = Data()
        let w = try BackupArchive.Writer { out.append($0) }
        try w.add(path: "../evil", data: Data([1]))
        XCTAssertThrowsError(try BackupArchive.Reader().feed(out))
    }

    func testDeframer() {
        let frames = [Data([1, 2, 3]), Data(), Data(repeating: 9, count: 5000)]
        let joined = frames.map(ChunkFramer.frame).reduce(Data(), +)
        let d = ChunkFramer.Deframer()
        var got: [Data] = []
        var i = 0
        while i < joined.count { let e = min(i + 100, joined.count); got += d.feed(joined.subdata(in: i..<e)); i = e }
        XCTAssertEqual(got, frames)
        XCTAssertFalse(d.hasRemainder)
    }
}

final class AutoCaptureTests: XCTestCase {
    let quad = Quad(topLeft: .init(x: 0.1, y: 0.3), topRight: .init(x: 0.9, y: 0.3),
                    bottomRight: .init(x: 0.9, y: 0.7), bottomLeft: .init(x: 0.1, y: 0.7))

    func frame(_ t: Double, quad q: Quad? = nil, hash: UInt64 = 0xFFFF, brightness: Double = 0.5, sharp: Double = 1) -> FrameObservation {
        FrameObservation(quad: q, brightness: brightness, sharpness: sharp, isAdjustingFocus: false, hash: hash, timestamp: t)
    }

    func testCapturesAfterStableThenRequiresRemoval() {
        var e = AutoCaptureEngine()
        var captured: [Double] = []
        var t = 0.0
        // 2 秒間同じ名刺をかざし続ける → 撮影は 1 回だけ
        while t < 2.0 {
            if e.process(frame(t, quad: quad)) == .capture { captured.append(t); e.didCapture(at: t, hash: 0xFFFF) }
            t += 0.1
        }
        XCTAssertEqual(captured.count, 1)
        // 名刺を外す
        while t < 2.6 { _ = e.process(frame(t)); t += 0.1 }
        // 次の名刺（別のハッシュ）
        var second = false
        while t < 4.0 {
            if e.process(frame(t, quad: quad, hash: 0xF0F0_F0F0_0000_0000)) == .capture { second = true; break }
            t += 0.1
        }
        XCTAssertTrue(second)
    }

    func testSameCardReinsertedIsSkipped() {
        var e = AutoCaptureEngine()
        var t = 0.0
        while t < 1.5 { if e.process(frame(t, quad: quad)) == .capture { e.didCapture(at: t, hash: 0xFFFF) }; t += 0.1 }
        while t < 2.2 { _ = e.process(frame(t)); t += 0.1 }
        var again = false
        while t < 4.0 { if e.process(frame(t, quad: quad, hash: 0xFFFE)) == .capture { again = true }; t += 0.1 }
        XCTAssertFalse(again)
    }

    func testDarkFrameWaits() {
        var e = AutoCaptureEngine()
        var decisions: [AutoCaptureEngine.Decision] = []
        for i in 0..<20 { decisions.append(e.process(frame(Double(i) * 0.1, quad: quad, brightness: 0.05))) }
        XCTAssertFalse(decisions.contains(.capture))
        XCTAssertEqual(decisions.last, .wait(.tooDark))
    }

    func testPaused() {
        var e = AutoCaptureEngine()
        e.isPaused = true
        for i in 0..<20 { XCTAssertNotEqual(e.process(frame(Double(i) * 0.1, quad: quad)), .capture) }
    }
}

final class AccuracyTests: XCTestCase {
    func testStats() {
        var s = AccuracyStats()
        var ocr = ParsedCard(); ocr.name = "山田 太郎"; ocr.company = "株式会社ABC"; ocr.emails = ["a@b.jp"]
        var fixed = ocr; fixed.company = "株式会社ABD"
        s.add(ocr: ocr, confirmed: fixed)
        XCTAssertEqual(s.name.rate, 1)
        XCTAssertEqual(s.company.rate, 0)
        XCTAssertEqual(s.email.rate, 1)
    }
}

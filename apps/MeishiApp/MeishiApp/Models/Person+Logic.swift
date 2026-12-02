import Foundation
import SwiftData
import MeishiCore

extension Person {
    /// 現在の値を ParsedCard として取り出す。
    var asParsedCard: ParsedCard {
        var c = ParsedCard()
        c.name = name; c.nameKana = nameKana; c.company = companyName; c.companyKana = companyKana
        c.department = department; c.title = title; c.postalCode = postalCode; c.address = address
        c.phones = phones; c.mobiles = mobiles; c.faxes = faxes; c.emails = emails; c.websites = websites
        c.others = otherInfo
        return c
    }

    /// OCR 抽出結果をそのまま反映する（新規スキャン時）。
    func apply(_ c: ParsedCard) {
        name = c.name; nameKana = c.nameKana; companyName = c.company; companyKana = c.companyKana
        department = c.department; title = c.title; postalCode = c.postalCode; address = c.address
        phones = c.phones; mobiles = c.mobiles; faxes = c.faxes; emails = c.emails; websites = c.websites
        otherInfo = c.others
    }

    var fingerprint: ContactFingerprint {
        ContactFingerprint(id: id, name: name, company: companyName, phones: phones, mobiles: mobiles, emails: emails)
    }

    /// 並び替えキー・五十音インデックス・検索用文字列を更新する。
    func refreshDerived() {
        if nameKana.isEmpty, name.contains(where: { $0.isKanjiChar }) {
            if nameKanaEstimate.isEmpty { nameKanaEstimate = ReadingEstimator.hiragana(for: name) ?? "" }
        } else if !nameKana.isEmpty {
            nameKanaEstimate = ""
        }
        let reading = nameKana.isEmpty ? nameKanaEstimate : nameKana
        sortKey = Kana.sortKey(reading: reading, fallback: name)
        section = Kana.section(forReading: reading.isEmpty ? name : reading)
        let parts: [String] = [name, nameKana, nameKanaEstimate, companyName, company?.name ?? "", companyKana,
                               department, title, postalCode, address, memo, industryName]
            + phones + mobiles + faxes + emails + websites + otherInfo + tags.map(\.name)
        // 電話番号は数字だけでも検索できるように
        let digitForms = (phones + mobiles + faxes).map { $0.filter(\.isNumber) }
        searchText = (parts + digitForms).joined(separator: "\n").lowercased()
    }

    func matches(query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return true }
        // スペース区切りは AND 検索
        return q.split(separator: " ").allSatisfy { term in
            let t = String(term)
            return searchText.contains(t) || searchText.contains(Kana.toHiragana(t))
                || searchText.contains(Kana.toKatakana(t))
        }
    }

    var exportContact: ExportContact {
        var e = ExportContact()
        e.name = name; e.nameKana = nameKana; e.company = displayCompany; e.companyKana = companyKana
        e.department = department; e.title = title; e.industry = industryName
        e.postalCode = postalCode; e.address = address; e.phones = phones; e.mobiles = mobiles
        e.faxes = faxes; e.emails = emails; e.websites = websites; e.tags = tags.map(\.name)
        e.memo = memo; e.others = otherInfo; e.createdAt = createdAt; e.updatedAt = updatedAt
        return e
    }

    /// 項目ごとの差分を修正履歴として記録しながら値を更新する。
    func update(from c: ParsedCard, source: String) {
        func set(_ label: String, _ kp: ReferenceWritableKeyPath<Person, String>, _ v: String) {
            let old = self[keyPath: kp]
            guard old != v else { return }
            history.append(EditRecord(field: label, oldValue: old, newValue: v, source: source))
            self[keyPath: kp] = v
        }
        func setList(_ label: String, _ kp: ReferenceWritableKeyPath<Person, [String]>, _ v: [String]) {
            let old = self[keyPath: kp]
            let cleaned = v.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            guard old != cleaned else { return }
            history.append(EditRecord(field: label, oldValue: old.joined(separator: " / "), newValue: cleaned.joined(separator: " / "), source: source))
            self[keyPath: kp] = cleaned
        }
        set("氏名", \.name, c.name)
        set("ふりがな", \.nameKana, c.nameKana)
        set("会社名", \.companyName, c.company)
        set("会社名ふりがな", \.companyKana, c.companyKana)
        set("部署", \.department, c.department)
        set("役職", \.title, c.title)
        set("郵便番号", \.postalCode, c.postalCode)
        set("住所", \.address, c.address)
        setList("固定電話", \.phones, c.phones)
        setList("携帯電話", \.mobiles, c.mobiles)
        setList("FAX", \.faxes, c.faxes)
        setList("メール", \.emails, c.emails)
        setList("Webサイト", \.websites, c.websites)
        setList("その他", \.otherInfo, c.others)
        updatedAt = Date()
    }
}

extension Character {
    var isKanjiChar: Bool {
        guard let u = unicodeScalars.first?.value else { return false }
        return (0x4E00...0x9FFF).contains(u) || (0x3400...0x4DBF).contains(u) || (0xF900...0xFAFF).contains(u) || u == 0x3005
    }
}

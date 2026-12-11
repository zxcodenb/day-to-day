import CloudKit
import CryptoKit
import Foundation

struct DayTodayCloud {
    private static let recordType = "DayTodayJournalEntry"
    private static let payloadKey = "payload"
    private static let hexDigits = Array("0123456789abcdef".utf8)
    private let container = CKContainer(identifier: "iCloud.com.local.daytoday")
    private let zone = CKRecordZone(zoneName: "DayTodayJournal")

    private struct Entry {
        enum Body {
            case day([String: Any], created: DayTodayTimestamp)
            case tombstone
            case purged
        }

        let date: String
        let modifiedAt: String
        let version: DayTodayTimestamp
        let body: Body

        init(_ json: [String: Any], formatter: ISO8601DateFormatter) throws {
            guard let date = json["date"] as? String, !date.isEmpty,
                  let modifiedAt = json["modifiedAt"] as? String,
                  let version = DayTodayTimestamp(modifiedAt, formatter: formatter) else {
                throw PluginFailure("InvalidCloudRecord", "日记同步记录的日期或时间无效。")
            }
            self.date = date
            self.modifiedAt = modifiedAt
            self.version = version
            if let value = json["day"], !(value is NSNull) {
                guard date != "*", let day = value as? [String: Any],
                      let stamp = day["createdAt"] as? String,
                      let created = DayTodayTimestamp(stamp, formatter: formatter) else {
                    throw PluginFailure("InvalidCloudRecord", "日记同步记录无效。")
                }
                body = .day(day, created: created)
            } else if date != "*", (json["purged"] as? Bool) == true {
                body = .purged
            } else {
                body = .tombstone
            }
        }

        init(purging date: String, at watermark: Entry) {
            self.date = date
            modifiedAt = watermark.modifiedAt
            version = watermark.version
            body = .purged
        }

        var json: [String: Any] {
            var result: [String: Any] = ["date": date, "modifiedAt": modifiedAt]
            switch body {
            case .day(let day, _): result["day"] = day
            case .purged: result["purged"] = true
            case .tombstone: break
            }
            return result
        }

        var isTombstone: Bool {
            if case .tombstone = body { return true }
            return false
        }

        func visible(after watermark: Entry?) -> Bool {
            switch body {
            case .purged: return false
            case .tombstone: return true
            case .day(_, let created):
                guard let watermark else { return true }
                return created > watermark.version && version > watermark.version
            }
        }

        func wins(over other: Entry) -> Bool {
            // An individual deletion is permanent, even against an offline edit
            // with a later timestamp. Purge markers are not individual deletions.
            if isTombstone != other.isTombstone { return isTombstone }
            return version > other.version
        }
    }

    private struct Stored {
        let entry: Entry
        let record: CKRecord
    }

    private struct Snapshot {
        var records: [CKRecord.ID: Stored] = [:]
        var token: CKServerChangeToken?
    }

    private struct Write {
        let record: CKRecord
        let bytes: Int
    }

    func account() async -> String {
        do {
            let status = try await container.accountStatus()
            switch status {
            case .available: return "ready"
            case .noAccount, .restricted, .temporarilyUnavailable: return "unavailable"
            case .couldNotDetermine: return "error"
            @unknown default: return "error"
            }
        } catch {
            return "error"
        }
    }

    func sync(_ input: [[String: Any]]) async throws -> [[String: Any]] {
        guard try await container.accountStatus() == .available else {
            throw PluginFailure("CloudUnavailable", "iCloud 暂时不可用。")
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        var local: [CKRecord.ID: Entry] = [:]
        local.reserveCapacity(input.count)
        for json in input {
            let entry = try Entry(json, formatter: formatter)
            let id = recordID(entry.date)
            if let previous = local[id], !entry.wins(over: previous) { continue }
            local[id] = entry
        }

        let database = container.privateCloudDatabase
        var snapshot = Snapshot()
        do {
            try await readChanges(database, into: &snapshot, formatter: formatter)
        } catch let error as CKError where error.code == .zoneNotFound {
            _ = try await database.save(zone)
            try await readChanges(database, into: &snapshot, formatter: formatter)
        }

        // A save uses the fetched change tag. If another device saves first,
        // refresh from the same change feed and merge its newer value again.
        let watermarkID = recordID("*")
        var rounds = 4
        while true {
            let (merged, writes) = try merge(local, with: snapshot.records, watermarkID: watermarkID)
            if writes.isEmpty { return merged.sorted { $0.date < $1.date }.map(\.json) }
            guard rounds > 0 else { throw PluginFailure("CloudConflict", "iCloud 中的日记仍在修改。请稍后同步。") }
            rounds -= 1
            try await save(writes, to: database)
            do {
                try await readChanges(database, into: &snapshot, formatter: formatter)
            } catch let error as CKError where error.code == .changeTokenExpired {
                snapshot = Snapshot()
                try await readChanges(database, into: &snapshot, formatter: formatter)
            }
        }
    }

    private func recordID(_ date: String) -> CKRecord.ID {
        // A stable ID gives each date a single CAS target without putting the
        // literal journal date in unencrypted CloudKit metadata.
        var hex: [UInt8] = []
        hex.reserveCapacity(64)
        for byte in SHA256.hash(data: Data(date.utf8)) {
            hex.append(Self.hexDigits[Int(byte >> 4)])
            hex.append(Self.hexDigits[Int(byte & 0x0f)])
        }
        return CKRecord.ID(recordName: String(decoding: hex, as: UTF8.self), zoneID: zone.zoneID)
    }

    private func readChanges(_ database: CKDatabase, into snapshot: inout Snapshot, formatter: ISO8601DateFormatter) async throws {
        var more: Bool
        repeat {
            let page = try await database.recordZoneChanges(inZoneWith: zone.zoneID, since: snapshot.token)
            for deletion in page.deletions { snapshot.records.removeValue(forKey: deletion.recordID) }
            for (id, result) in page.modificationResultsByID {
                let record = try result.get().record
                guard record.recordType == Self.recordType else { continue }
                guard let payload = record.encryptedValues[Self.payloadKey] as? Data,
                      let json = try JSONSerialization.jsonObject(with: payload) as? [String: Any] else {
                    throw PluginFailure("InvalidCloudRecord", "无法读取 iCloud 中的加密日记。")
                }
                let entry = try Entry(json, formatter: formatter)
                snapshot.records[id] = Stored(entry: entry, record: record)
            }
            snapshot.token = page.changeToken
            more = page.moreComing
        } while more
    }

    private func merge(_ local: [CKRecord.ID: Entry], with remote: [CKRecord.ID: Stored], watermarkID: CKRecord.ID) throws -> ([Entry], [Write]) {
        var merged: [Entry] = []
        var writes: [Write] = []
        var watermark: Entry?
        if let choice = winner(local[watermarkID], remote[watermarkID]) {
            watermark = choice.entry
            merged.append(choice.entry)
            if choice.upload { writes.append(try write(choice.entry, id: watermarkID, existing: remote[watermarkID])) }
        }

        func mergeDay(_ id: CKRecord.ID, _ local: Entry?, _ stored: Stored?) throws {
            let incoming = local.flatMap { $0.visible(after: watermark) ? $0 : nil }
            let current = stored.flatMap { $0.entry.visible(after: watermark) ? $0 : nil }
            if let choice = winner(incoming, current) {
                merged.append(choice.entry)
                if choice.upload { writes.append(try write(choice.entry, id: id, existing: stored)) }
            } else if let watermark, let stored, case .day = stored.entry.body {
                // CAS away the encrypted content. An ID-only delete could remove
                // a concurrent edit, and a permanent tombstone would prevent a
                // genuinely new day on this date after delete-all.
                let marker = Entry(purging: stored.entry.date, at: watermark)
                writes.append(try write(marker, id: id, existing: stored))
            }
        }

        for (id, entry) in local where id != watermarkID { try mergeDay(id, entry, remote[id]) }
        for (id, stored) in remote where id != watermarkID && local[id] == nil { try mergeDay(id, nil, stored) }
        return (merged, writes)
    }

    private func winner(_ local: Entry?, _ remote: Stored?) -> (entry: Entry, upload: Bool)? {
        if let local, remote.map({ local.wins(over: $0.entry) }) ?? true { return (local, true) }
        if let remote { return (remote.entry, false) }
        return nil
    }

    private func write(_ entry: Entry, id: CKRecord.ID, existing: Stored?) throws -> Write {
        let record = existing?.record ?? CKRecord(recordType: Self.recordType, recordID: id)
        let payload = try JSONSerialization.data(withJSONObject: entry.json)
        record.encryptedValues[Self.payloadKey] = payload as NSData
        return Write(record: record, bytes: payload.count)
    }

    private func save(_ writes: [Write], to database: CKDatabase) async throws {
        var batch: [CKRecord] = []
        var bytes = 0
        for write in writes {
            if !batch.isEmpty && (batch.count == 100 || bytes + write.bytes > 1_000_000) {
                guard try await saveBatch(batch, to: database) else { return }
                batch.removeAll(keepingCapacity: true)
                bytes = 0
            }
            batch.append(write.record)
            bytes += write.bytes
        }
        if !batch.isEmpty { _ = try await saveBatch(batch, to: database) }
    }

    private func saveBatch(_ batch: [CKRecord], to database: CKDatabase) async throws -> Bool {
        do {
            let results = try await database.modifyRecords(saving: batch, deleting: [], savePolicy: .ifServerRecordUnchanged, atomically: false)
            var retry = false
            for result in results.saveResults.values {
                if case .failure(let error) = result {
                    guard isWriteConflict(error) else { throw error }
                    retry = true
                }
            }
            return !retry
        } catch {
            if isWriteConflict(error) { return false }
            throw error
        }
    }

    private func isWriteConflict(_ error: Error) -> Bool {
        guard let error = error as? CKError else { return false }
        switch error.code {
        case .serverRecordChanged, .unknownItem:
            return true
        case .partialFailure:
            guard let errors = error.partialErrorsByItemID, !errors.isEmpty else { return false }
            return errors.values.allSatisfy(isWriteConflict)
        default:
            return false
        }
    }
}

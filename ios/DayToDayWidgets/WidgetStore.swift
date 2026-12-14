import Darwin
import Foundation

struct WidgetItem: Identifiable, Decodable {
    let id: String
    let text: String
    let sticker: String
    let kind: String
    let done: Bool
    let time: String
}

struct WidgetDay: Decodable {
    let date: String
    let feeling: String
    let ending: String
    let items: [WidgetItem]
}

struct WidgetJournal: Decodable {
    private enum Keys: String, CodingKey { case settings, days }

    private struct Settings: Decodable {
        var dayStart: String?
        var skyPalette: String?
        var biometricLock: Bool?
    }

    private struct DayKey: CodingKey {
        let stringValue: String
        let intValue: Int? = nil
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    static let clock = CodingUserInfoKey(rawValue: "journalClock")!
    let day: WidgetDay?
    let cutoff: String
    let skyPalette: String
    let locked: Bool

    init(from decoder: Decoder) throws {
        let root = try decoder.container(keyedBy: Keys.self)
        let settings = try root.decode(Settings.self, forKey: .settings)
        cutoff = settings.dayStart ?? "04:00"
        skyPalette = settings.skyPalette ?? ""
        locked = settings.biometricLock == true
        if locked {
            day = nil
        } else {
            let now = decoder.userInfo[Self.clock] as? Date ?? Date()
            let days = try root.nestedContainer(keyedBy: DayKey.self, forKey: .days)
            day = try days.decodeIfPresent(WidgetDay.self, forKey: DayKey(stringValue: WidgetStore.dayKey(now, cutoff: cutoff)))
        }
    }
}

enum WidgetStore {
    enum StoreError: Error {
        case noSharedContainer, staleDay, unavailableItem, locked
    }

    private static var calendar: Calendar { Calendar(identifier: .gregorian) }

    private static func start(_ cutoff: String) -> (hour: Int, minute: Int) {
        let pieces = cutoff.split(separator: ":", maxSplits: 1)
        guard pieces.count == 2, let h = Int(pieces[0]), let m = Int(pieces[1]),
              (0..<24).contains(h), (0..<60).contains(m) else { return (4, 0) }
        return (h, m)
    }

    static func logicalDay(_ now: Date, cutoff: String) -> Date {
        let cal = calendar
        let base = cal.startOfDay(for: now)
        let threshold = start(cutoff)
        let match = DateComponents(hour: threshold.hour, minute: threshold.minute, second: 0)
        let boundary = cal.nextDate(after: base.addingTimeInterval(-1), matching: match,
                                    matchingPolicy: .nextTime, repeatedTimePolicy: .first) ?? base
        if now < boundary {
            return cal.date(byAdding: .day, value: -1, to: base) ?? now
        }
        return now
    }

    static func dayKey(_ now: Date, cutoff: String) -> String {
        let date = calendar.dateComponents([.year, .month, .day], from: logicalDay(now, cutoff: cutoff))
        return String(format: "%04d-%02d-%02d", date.year ?? 0, date.month ?? 0, date.day ?? 0)
    }

    static func nextBoundary(after now: Date, cutoff: String) -> Date {
        let start = start(cutoff)
        return calendar.nextDate(after: now, matching: DateComponents(hour: start.hour, minute: start.minute, second: 0),
                                 matchingPolicy: .nextTime, repeatedTimePolicy: .first) ?? now.addingTimeInterval(86400)
    }

    private static func journalURL() throws -> URL {
        let group = Bundle.main.object(forInfoDictionaryKey: "DayTodayAppGroup") as? String ?? "group.com.local.daytoday"
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
            throw StoreError.noSharedContainer
        }
        return container.appendingPathComponent("journal.json", isDirectory: false)
    }

    static func read(at now: Date) throws -> WidgetJournal {
        let decoder = JSONDecoder()
        decoder.userInfo[WidgetJournal.clock] = now
        return try decoder.decode(WidgetJournal.self, from: Data(contentsOf: journalURL()))
    }

    // The app and extension share this sibling lock; replace only after the
    // complete new file is written. A repeated intent is idempotent, not a toggle.
    static func finish(date: String, itemID: String, now: Date = Date()) throws {
        let file = try journalURL()
        let fd = open(file.appendingPathExtension("lock").path, O_RDWR | O_CREAT | O_CLOEXEC, mode_t(0o600))
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { close(fd) }
        while flock(fd, LOCK_EX) != 0 {
            if errno != EINTR { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        }
        defer { _ = flock(fd, LOCK_UN) }

        let data = try Data(contentsOf: file)
        let object = try JSONSerialization.jsonObject(with: data)
        guard var root = object as? [String: Any],
              let settings = root["settings"] as? [String: Any] else { throw StoreError.unavailableItem }
        guard settings["biometricLock"] as? Bool != true else { throw StoreError.locked }
        guard date == dayKey(now, cutoff: settings["dayStart"] as? String ?? "04:00") else { throw StoreError.staleDay }
        guard var days = root["days"] as? [String: [String: Any]], var day = days[date],
              var items = day["items"] as? [[String: Any]],
              let index = items.firstIndex(where: { $0["id"] as? String == itemID }) else { throw StoreError.unavailableItem }
        if items[index]["done"] as? Bool == true { return }
        items[index]["done"] = true
        day["items"] = items
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        let previous = (day["updatedAt"] as? String).flatMap { (try? format.parse($0)) ?? (try? Date.ISO8601FormatStyle().parse($0)) }
        day["updatedAt"] = format.format(max(now, previous?.addingTimeInterval(0.001) ?? now))
        days[date] = day
        root["days"] = days
        let replacement = try JSONSerialization.data(withJSONObject: root, options: [.sortedKeys])
        try replacement.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

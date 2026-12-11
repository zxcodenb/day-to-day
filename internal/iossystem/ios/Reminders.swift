import Foundation
import UserNotifications

@MainActor
final class DayTodayReminders {
    private static let prefix = "daytoday."
    private let center = UNUserNotificationCenter.current()
    private var queue: Task<Void, Error>?

    private struct Reminder {
        let body: String
        let itemID: String
        let date: Date
    }

    func requestPermission() async throws -> Bool {
        try await center.requestAuthorization(options: [.alert, .sound])
    }

    func schedule(_ requests: [[String: Any]]) async throws {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        var plan: [String: Reminder] = [:]
        for record in requests {
            guard let id = record["id"] as? String, id.hasPrefix(Self.prefix),
                  let body = record["body"] as? String,
                  let at = record["at"] as? String,
                  let timestamp = DayTodayTimestamp(at, formatter: formatter) else {
                throw PluginFailure("InvalidArguments", "notification request")
            }
            // Calendar triggers have second resolution; never deliver too early.
            let date = timestamp.nanoseconds == 0 ? timestamp.seconds : timestamp.seconds.addingTimeInterval(1)
            plan[id] = Reminder(body: body, itemID: (record["itemId"] as? String) ?? "", date: date)
        }

        // Await the previous whole reconciliation, not just its individual adds.
        let previous = queue
        let task = Task { [plan] in
            _ = await previous?.result
            try await reconcile(plan)
        }
        queue = task
        try await task.value
    }

    private func reconcile(_ plan: [String: Reminder]) async throws {
        let settings = await center.notificationSettings()
        let pending = await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix(Self.prefix) }
        let now = Date()
        let desired: [String: Reminder]
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral:
            desired = plan.filter { $0.value.date > now }
        default:
            desired = [:]
        }
        let stale = pending.compactMap { desired[$0.identifier] == nil ? $0.identifier : nil }
        if !stale.isEmpty { center.removePendingNotificationRequests(withIdentifiers: stale) }
        guard !desired.isEmpty else { return }

        let existing = Dictionary(uniqueKeysWithValues: pending.map { ($0.identifier, $0) })
        let zone = TimeZone.gmt
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        for (id, reminder) in desired {
            if let old = existing[id], old.content.body == reminder.body,
               ((old.content.userInfo["itemId"] as? String) ?? "") == reminder.itemID,
               let trigger = old.trigger as? UNCalendarNotificationTrigger,
               !trigger.repeats, trigger.nextTriggerDate() == reminder.date { continue }

            let content = UNMutableNotificationContent()
            content.title = "Day to Day"
            content.body = reminder.body
            content.sound = .default
            if !reminder.itemID.isEmpty { content.userInfo = ["itemId": reminder.itemID] }
            var components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: reminder.date)
            components.calendar = calendar
            components.timeZone = zone
            let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            // Adding an existing identifier replaces it, even if its body/time changed.
            try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
    }
}

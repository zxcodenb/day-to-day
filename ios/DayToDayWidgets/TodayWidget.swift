import AppIntents
import SwiftUI
import UserNotifications
import WidgetKit

private let widgetKind = "DayToDay.Today"

struct FinishJournalItem: AppIntent {
    static let title: LocalizedStringResource = "标为做完"
    static let openAppWhenRun = false

    @Parameter(title: "日期") var date: String
    @Parameter(title: "事项") var itemID: String

    init() {}
    init(date: String, itemID: String) {
        self.date = date
        self.itemID = itemID
    }

    func perform() async throws -> some IntentResult {
        defer { WidgetCenter.shared.reloadTimelines(ofKind: widgetKind) }
        try WidgetStore.finish(date: date, itemID: itemID)
        let center = UNUserNotificationCenter.current()
        let ids = await center.pendingNotificationRequests().filter {
            $0.identifier.hasPrefix("daytoday.") && $0.content.userInfo["itemId"] as? String == itemID
        }.map(\.identifier)
        if !ids.isEmpty { center.removePendingNotificationRequests(withIdentifiers: ids) }
        return .result()
    }
}

private struct TodayEntry: TimelineEntry {
    let date: Date
    let day: WidgetDay?
    let cutoff: String
    let skyPalette: String
    let locked: Bool

    init(_ date: Date, placeholder: Bool = false) {
        self.date = date
        let journal = placeholder ? nil : try? WidgetStore.read(at: date)
        day = journal?.day
        locked = journal?.locked ?? false
        cutoff = journal?.cutoff ?? "04:00"
        skyPalette = journal?.skyPalette ?? ""
    }
}

private struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry { TodayEntry(.now, placeholder: true) }
    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(TodayEntry(.now))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        let current = TodayEntry(.now)
        let boundary = WidgetStore.nextBoundary(after: current.date, cutoff: current.cutoff)
        completion(Timeline(entries: [current, TodayEntry(boundary)], policy: .atEnd))
    }
}

private struct WeatherLook {
    let title: String
    let image: String
    let left: UInt32
    let right: UInt32

    static func forMood(_ mood: String) -> Self {
        switch mood {
        case "clear": Self(title: "多云", image: "cloud.sun", left: 0x9FD8F5, right: 0xA2E6C6)
        case "cloudy": Self(title: "阴天", image: "cloud", left: 0xC9CBD6, right: 0xBDB0E0)
        case "hazy": Self(title: "雾天", image: "sun.haze", left: 0xD9A6A4, right: 0xE8D3B8)
        case "snowy": Self(title: "雪天", image: "snowflake", left: 0xADC7EC, right: 0xDCE2F7)
        case "rainy": Self(title: "雨天", image: "umbrella", left: 0x56A0A5, right: 0x849BD1)
        case "stormy": Self(title: "雷雨", image: "bolt", left: 0x9694DB, right: 0xBA9EF7)
        default: Self(title: "晴天", image: "sun.max", left: 0xFF9E6E, right: 0xFFC94D)
        }
    }
}

private let paper = color(0xFBF7F0)
private let ink = color(0x1F1B16)
private func color(_ raw: UInt32) -> Color {
    Color(red: Double(raw >> 16 & 255) / 255, green: Double(raw >> 8 & 255) / 255, blue: Double(raw & 255) / 255)
}

private struct SentenceFlow: Layout {
    private let spacing: CGFloat = 3

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 300
        return CGSize(width: width, height: arrange(width, subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let layout = arrange(bounds.width, subviews)
        for (index, part) in layout.parts.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + part.origin.x, y: bounds.minY + part.origin.y),
                                  anchor: .topLeading, proposal: ProposedViewSize(part.size))
        }
    }

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (parts: [CGRect], height: CGFloat) {
        var parts = [CGRect]()
        parts.reserveCapacity(subviews.count)
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0 && x + size.width > width {
                x = 0; y += row + spacing; row = 0
            }
            parts.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + spacing
            row = max(row, size.height)
        }
        return (parts, y + row)
    }
}

private struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TodayEntry
    private var weather: WeatherLook { .forMood(entry.day?.feeling ?? "sunny") }
    private var accessory: Bool { family == .accessoryRectangular || family == .accessoryCircular || family == .accessoryInline }

    var body: some View {
        Group {
            if accessory {
                accessoryView
            } else if entry.locked {
                VStack(alignment: .leading, spacing: 9) {
                    Image(systemName: "lock")
                    Text("日记已锁定").font(.headline)
                    Text("打开 Day to Day 解锁").font(.caption2)
                }
            } else if let day = entry.day, !day.feeling.isEmpty {
                if family == .systemSmall { small(day) } else { medium(day) }
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Image(systemName: "sun.max")
                    Text("今天的心情，怎么样？").font(.headline)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(accessory ? 0 : 18)
        .foregroundStyle(accessory ? Color.primary : ink)
        .privacySensitive()
        .widgetURL(URL(string: "daytoday://today"))
        .containerBackground(for: .widget) { if !accessory { sky } }
    }

    @ViewBuilder private var accessoryView: some View {
        if entry.locked {
            Label("日记已锁定", systemImage: "lock")
        } else if let day = entry.day, !day.feeling.isEmpty {
            let next = day.items.first { !$0.done }
            if family == .accessoryInline {
                Label(next.map(taskText) ?? weather.title, systemImage: weather.image)
            } else if family == .accessoryCircular {
                if let next {
                    Button(intent: FinishJournalItem(date: day.date, itemID: next.id)) {
                        Image(systemName: "checkmark.circle").font(.title)
                    }.accessibilityLabel("将\(next.text)标为做完")
                } else {
                    Image(systemName: weather.image).font(.title).accessibilityLabel(weather.title)
                }
            } else {
                VStack(alignment: .leading) {
                    Label(weather.title, systemImage: weather.image).font(.caption)
                    if let next {
                        Button(intent: FinishJournalItem(date: day.date, itemID: next.id)) {
                            Label(taskText(next), systemImage: "circle").lineLimit(2)
                        }.buttonStyle(.plain).accessibilityLabel("将\(next.text)标为做完")
                    }
                }
            }
        } else {
            Label("今天的心情", systemImage: "sun.max")
        }
    }

    private var sky: some View {
        let trailing = entry.day?.ending ?? ""
        let right = trailing.isEmpty ? weather.right : WeatherLook.forMood(trailing).right
        return ZStack {
            paper
            if !entry.locked {
                ZStack {
                    LinearGradient(colors: [color(weather.left), color(right)], startPoint: .leading, endPoint: .trailing)
                    if !entry.skyPalette.isEmpty {
                        let lagoon = entry.skyPalette == "lagoon"
                        LinearGradient(colors: [color(lagoon ? 0x63C7CC : 0xB98EE6), color(lagoon ? 0x65A9EB : 0xFA926E)], startPoint: .leading, endPoint: .trailing).opacity(0.44)
                    }
                }
                .mask(LinearGradient(stops: [.init(color: .clear, location: 0.26), .init(color: .black, location: 1)], startPoint: .top, endPoint: .bottom))
            }
        }
    }

    private func dateLabel(_ format: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh-Hans-CN")
        formatter.dateFormat = format
        return formatter.string(from: WidgetStore.logicalDay(entry.date, cutoff: entry.cutoff))
    }

    private func small(_ day: WidgetDay) -> some View {
        let plans = day.items.filter { $0.kind == "intention" }
        let done = plans.reduce(0) { $0 + ($1.done ? 1 : 0) }
        let next = plans.first { !$0.done } ?? day.items.first { !$0.done }
        return VStack(alignment: .leading, spacing: 6) {
            Image(systemName: weather.image).font(.system(size: 20, weight: .medium)).accessibilityHidden(true)
            (Text("今天是").foregroundColor(ink.opacity(0.55)) + Text(weather.title))
                .font(.system(size: 16, weight: .bold))
            Spacer(minLength: 6)
            if let next {
                Button(intent: FinishJournalItem(date: day.date, itemID: next.id)) {
                    Text(taskText(next)).font(.system(size: 13, weight: .semibold)).lineLimit(2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("将\(next.text)标为做完")
            }
            Text("\(dateLabel("EEEE")) · \(plans.count) 件中做完 \(done) 件")
                .font(.system(size: 10, weight: .medium)).foregroundStyle(ink.opacity(0.66))
        }
        .frame(maxHeight: .infinity, alignment: .topLeading)
    }

    private func medium(_ day: WidgetDay) -> some View {
        let pendingPlans = day.items.filter { !$0.done && $0.kind == "intention" }
        let pendingReminders = day.items.filter { !$0.done && $0.kind == "remember" }
        let completed = day.items.filter(\.done)
        return VStack(alignment: .leading, spacing: 6) {
            Text(dateLabel("M月d日 EEEE")).font(.system(size: 11, weight: .medium)).foregroundStyle(ink.opacity(0.66))
            SentenceFlow {
                (Text("今天是").foregroundColor(ink.opacity(0.55)) + Text(Image(systemName: weather.image)).font(.system(size: 12)) + Text(weather.title) + Text("。").foregroundColor(ink.opacity(0.55)))
                    .accessibilityLabel("今天是\(weather.title)。")
                if !pendingPlans.isEmpty {
                    Text("还有：").foregroundStyle(ink.opacity(0.55))
                    itemButtons(pendingPlans, date: day.date)
                }
                if !pendingReminders.isEmpty {
                    Text("别忘了：").foregroundStyle(ink.opacity(0.55))
                    itemButtons(pendingReminders, date: day.date)
                }
            }
            .font(.system(size: 16, weight: .bold))
            .frame(maxHeight: 86, alignment: .topLeading)
            .clipped()
            Spacer(minLength: 0)
            if !completed.isEmpty {
                let names = completed.map(\.text).joined(separator: "、")
                (Text(Image("sticker-check")) + Text(" 做完的：") + Text(names).strikethrough())
                    .font(.system(size: 11, weight: .medium)).foregroundStyle(ink.opacity(0.66)).lineLimit(1)
                    .accessibilityLabel("做完的：\(names)")
            }
        }
    }

    private func itemButtons(_ items: [WidgetItem], date: String) -> some View {
        ForEach(items.prefix(5)) { item in
            Button(intent: FinishJournalItem(date: date, itemID: item.id)) {
                let suffix = item.id == items.last?.id ? "。" : "、"
                (Text(Image("sticker-" + itemIcon(item.sticker))) + Text(" " + taskText(item)) + Text(suffix).foregroundColor(ink.opacity(0.55)))
                    .lineLimit(2).multilineTextAlignment(.leading)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("将\(item.text)标为做完")
        }
    }

    private func taskText(_ item: WidgetItem) -> String {
        item.time.isEmpty ? item.text : item.text + " " + item.time
    }

    private func itemIcon(_ sticker: String) -> String {
        switch sticker {
        case "coffee": "cup"
        case "bowl": "fork"
        case "", "sparkles": "sparkle"
        default: sticker
        }
    }
}

@main
struct DayToDayWidgets: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: widgetKind, provider: TodayProvider()) { TodayWidgetView(entry: $0) }
            .configurationDisplayName("Day to Day")
            .description("看一眼今天的心情和想做的事，直接标记完成。")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular, .accessoryInline])
            .contentMarginsDisabled()
    }
}

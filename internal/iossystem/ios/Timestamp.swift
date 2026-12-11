import Foundation

// Go emits RFC3339Nano. Keep the fractional field separate for CloudKit's
// conflict ordering: Foundation's Date cannot distinguish adjacent nanoseconds.
struct DayTodayTimestamp: Comparable {
    let seconds: Date
    let nanoseconds: Int

    init?(_ value: String, formatter: ISO8601DateFormatter) {
        var wholeSeconds = value
        var fraction = 0
        if let dot = value.firstIndex(of: ".") {
            let start = value.index(after: dot)
            guard let end = value[start...].firstIndex(where: { $0 == "Z" || $0 == "+" || $0 == "-" }) else { return nil }
            let digits = value[start..<end].utf8
            guard (1...9).contains(digits.count) else { return nil }
            for digit in digits {
                guard (48...57).contains(digit) else { return nil }
                fraction = fraction * 10 + Int(digit - 48)
            }
            for _ in digits.count..<9 { fraction *= 10 }
            wholeSeconds = String(value[..<dot])
            wholeSeconds.append(contentsOf: value[end...])
        }
        guard let seconds = formatter.date(from: wholeSeconds) else { return nil }
        self.seconds = seconds
        self.nanoseconds = fraction
    }

    static func < (lhs: Self, rhs: Self) -> Bool {
        if lhs.seconds != rhs.seconds { return lhs.seconds < rhs.seconds }
        return lhs.nanoseconds < rhs.nanoseconds
    }
}

import StoreKitTest
import XCTest

@MainActor
final class DayToDayUITests: XCTestCase {
    private let app = XCUIApplication()

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func requireVisible(_ element: XCUIElement, timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) throws {
        let found = element.waitForExistence(timeout: timeout)
        if !found {
            capture("missing-control")
            print(app.debugDescription)
        }
        // continueAfterFailure alone doesn't stop an async XCTest method.
        _ = try XCTUnwrap(found ? element : nil, "Missing \(element)", file: file, line: line)
    }

    private func requireSaved(_ filenamePart: String) throws {
        // WebKit exposes the live region as a status or its text, depending on the runtime.
        let saved = NSPredicate(format: "label CONTAINS '已保存到' AND label CONTAINS %@", filenamePart)
        try requireVisible(app.descendants(matching: .any).matching(saved).firstMatch)
    }

    private func openSettings() throws {
        let settings = app.buttons["设置"]
        try requireVisible(settings)
        XCTAssertTrue(settings.wait(for: \.isHittable, toEqual: true, timeout: 10))
        settings.tap()
        try requireVisible(app.buttons["关闭"])
    }

    private func openSupporter() throws {
        try openSettings()
        let pack = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '支持包'")).firstMatch
        try requireVisible(pack)
        pack.tap()
    }

    func testSupporterPurchaseRefundAndRestore() async throws {
        continueAfterFailure = false
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Supporter", withExtension: "storekit"))
        let session = try SKTestSession(contentsOf: url)
        session.resetToDefaultState()
        session.disableDialogs = true
        session.clearTransactions()
        defer {
            app.terminate()
            session.clearTransactions()
            session.resetToDefaultState()
        }

        app.launch()
        try openSupporter()
        let buy = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '购买支持包 · '")).firstMatch
        try requireVisible(buy)
        XCTAssertTrue(buy.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        capture("offer")
        buy.tap()
        let poster = app.buttons["天空海报"]
        try requireVisible(poster)
        let transaction = try XCTUnwrap(session.allTransactions().first { $0.productIdentifier == "com.local.daytoday.supporter" })
        capture("purchased")
        XCTAssertTrue(poster.wait(for: \.isHittable, toEqual: true, timeout: 10))
        poster.press(forDuration: 0.15)
        try requireVisible(app.buttons["返回支持包"])
        try requireVisible(app.buttons["导出 PNG"])
        app.buttons["导出 PNG"].tap()
        try requireVisible(app.alerts.buttons["存到本机"])
        app.alerts.buttons["存到本机"].tap()
        try requireSaved("day-to-day-sky-")
        capture("poster-saved")

        app.terminate()
        try session.refundTransaction(identifier: transaction.identifier)
        app.launch()
        try openSupporter()
        try requireVisible(buy)
        XCTAssertTrue(buy.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        try requireVisible(app.buttons["预览天空海报"])
        XCTAssertFalse(app.buttons["天空海报"].exists)
        capture("refunded")

        // An external transaction must be picked up by Restore without a second charge.
        try await session.buyProduct(identifier: transaction.productIdentifier)
        let count = session.allTransactions().count
        app.buttons["恢复购买"].tap()
        try requireVisible(app.buttons["天空海报"])
        XCTAssertEqual(session.allTransactions().count, count)
        capture("restored")
    }

    func testFilesExportOfSampleJournal() throws {
        continueAfterFailure = false
        app.launch()
        defer { app.terminate() }
        try requireVisible(app.buttons["选择今天的心情"])
        capture("first-launch")
        try openSettings()
        app.swipeUp()
        try requireVisible(app.buttons["查看截图示例"])
        app.buttons["查看截图示例"].tap()
        let completed = app.switches["标记未完成：做完幻灯片"]
        try requireVisible(completed)
        XCTAssertEqual(completed.value as? String, "1")
        try openSettings()
        app.swipeUp()
        try requireVisible(app.buttons["导出或删除"])
        app.buttons["导出或删除"].tap()
        try requireVisible(app.buttons["导出 JSON"])
        app.buttons["导出 JSON"].tap()
        try requireVisible(app.alerts.buttons["选择其他位置"])
        app.alerts.buttons["选择其他位置"].tap()
        // On a fresh simulator the Files extension's first snapshot can take over 35 seconds.
        let save = app.navigationBars.buttons["Save"]
        try requireVisible(save, timeout: 75)
        if !save.isEnabled {
            let local = app.staticTexts["On My iPhone"]
            try requireVisible(local)
            local.tap()
        }
        XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        capture("files-picker")
        save.tap()
        try requireSaved(".json")
        capture("files-saved")
    }
}

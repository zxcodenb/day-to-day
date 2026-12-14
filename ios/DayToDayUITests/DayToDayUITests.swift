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

    private func requireVisible(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        if !element.waitForExistence(timeout: 15) {
            capture("missing-control")
            XCTFail("Missing \(element)\n\(app.debugDescription)", file: file, line: line)
        }
    }

    private func openSettings() {
        let settings = app.buttons["设置"]
        requireVisible(settings)
        settings.tap()
    }

    private func openSupporter() {
        openSettings()
        let pack = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '支持包'")).firstMatch
        requireVisible(pack)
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
        openSupporter()
        let buy = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '购买支持包 · '")).firstMatch
        requireVisible(buy)
        XCTAssertTrue(buy.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        capture("offer")
        buy.tap()
        requireVisible(app.buttons["天空海报"])
        let transaction = try XCTUnwrap(session.allTransactions().first { $0.productIdentifier == "com.local.daytoday.supporter" })
        capture("purchased")
        app.buttons["天空海报"].tap()
        requireVisible(app.buttons["导出 PNG"])
        app.buttons["导出 PNG"].tap()
        requireVisible(app.alerts.buttons["存到本机"])
        app.alerts.buttons["存到本机"].tap()
        requireVisible(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'day-to-day-sky-'")).firstMatch)
        capture("poster-saved")

        app.terminate()
        try session.refundTransaction(identifier: transaction.identifier)
        app.launch()
        openSupporter()
        requireVisible(buy)
        XCTAssertTrue(buy.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        requireVisible(app.buttons["预览天空海报"])
        XCTAssertFalse(app.buttons["天空海报"].exists)
        capture("refunded")

        // An external transaction must be picked up by Restore without a second charge.
        try await session.buyProduct(identifier: transaction.productIdentifier)
        let count = session.allTransactions().count
        app.buttons["恢复购买"].tap()
        requireVisible(app.buttons["天空海报"])
        XCTAssertEqual(session.allTransactions().count, count)
        capture("restored")
    }

    func testFilesExportOfSampleJournal() {
        continueAfterFailure = false
        app.launch()
        defer { app.terminate() }
        requireVisible(app.buttons["选择今天的心情"])
        capture("first-launch")
        openSettings()
        app.swipeUp()
        requireVisible(app.buttons["查看截图示例"])
        app.buttons["查看截图示例"].tap()
        requireVisible(app.buttons["标记未完成：做完幻灯片"])
        openSettings()
        app.swipeUp()
        requireVisible(app.buttons["导出或删除"])
        app.buttons["导出或删除"].tap()
        requireVisible(app.buttons["导出 JSON"])
        app.buttons["导出 JSON"].tap()
        requireVisible(app.alerts.buttons["选择其他位置"])
        app.alerts.buttons["选择其他位置"].tap()
        let save = app.buttons["Save"]
        requireVisible(save)
        if !save.isEnabled {
            let local = app.staticTexts["On My iPhone"]
            requireVisible(local)
            local.tap()
        }
        XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        capture("files-picker")
        save.tap()
        requireVisible(app.staticTexts.matching(NSPredicate(format: "label CONTAINS '已保存到' AND label CONTAINS '.json'")).firstMatch)
        capture("files-saved")
    }
}

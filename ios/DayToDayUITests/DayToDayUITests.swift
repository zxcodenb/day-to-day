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

    private func openTheme() throws {
        try openSettings()
        let theme = app.buttons["主题"]
        try requireVisible(theme)
        theme.tap()
    }

    func testThemePosterExport() throws {
        continueAfterFailure = false
        app.launch()
        defer { app.terminate() }
        try openTheme()
        XCTAssertFalse(app.buttons["购买支持包"].exists)
        XCTAssertFalse(app.buttons["恢复购买"].exists)
        let poster = app.buttons["天空海报"]
        try requireVisible(poster)
        let lagoon = app.buttons["浅海"]
        try requireVisible(lagoon)
        XCTAssertTrue(lagoon.isEnabled)
        poster.tap()
        try requireVisible(app.buttons["返回主题"])
        try requireVisible(app.buttons["导出 PNG"])
        app.buttons["导出 PNG"].tap()
        try requireVisible(app.alerts.buttons["存到本机"])
        app.alerts.buttons["存到本机"].tap()
        try requireSaved("day-to-day-sky-")
        capture("poster-saved")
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

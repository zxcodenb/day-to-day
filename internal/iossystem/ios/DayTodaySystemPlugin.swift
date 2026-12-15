import UIKit
import WebKit
import WidgetKit

final class DayTodaySystemPlugin: MyGoPlugin {
    // Built on first use: touching the audio session, notification center or
    // StoreKit while the app launches can stall the main thread on a simulator.
    private lazy var gate = MainActor.assumeIsolated {
        DayTodayJournalGate(active: UIApplication.shared.applicationState == .active)
    }
    private lazy var dictation = MainActor.assumeIsolated { DayTodayDictation() }
    private lazy var reminders = MainActor.assumeIsolated { DayTodayReminders() }
    private lazy var supporter = MainActor.assumeIsolated { DayTodaySupporter() }
    private lazy var cloud = DayTodayCloud()
    private lazy var exports = MainActor.assumeIsolated { DayTodayExportPicker() }

    // iCloud 同步需要付费开发者账号签名的描述文件携带 CloudKit 权限；
    // 免费个人签名没有该权限，直接创建 CKContainer 会触发 CloudKit 异常崩溃。
    private static let hasCloudEntitlement: Bool = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url) else { return false }
        return data.range(of: Data("com.apple.developer.icloud-services".utf8)) != nil
            && data.range(of: Data("com.apple.developer.icloud-container-identifiers".utf8)) != nil
    }()

    func call(_ method: String, _ args: [String: Any], _ reply: @escaping PluginReply) {
        // MyGo calls the plugin on the main thread.
        MainActor.assumeIsolated { dispatch(method, args, reply) }
    }

    @MainActor private func dispatch(_ method: String, _ args: [String: Any], _ reply: @escaping PluginReply) {
        switch method {
        case "container":
            let group = (Bundle.main.object(forInfoDictionaryKey: "DayTodayAppGroup") as? String) ?? "group.com.local.daytoday"
            guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
                return reply(.failure(PluginFailure("ContainerUnavailable", "无法打开日记共享容器。")))
            }
            reply(.success(url.path))
        case "documentsDirectory":
            reply(.success(URL.documentsDirectory.path))
        case "exportFile":
            guard let path = args["path"] as? String else {
                return reply(.failure(PluginFailure("InvalidArguments", "缺少导出文件。")))
            }
            exports.present(URL(fileURLWithPath: path), reply: reply)
        case "configureWebView":
            for scene in UIApplication.shared.connectedScenes {
                guard let windowScene = scene as? UIWindowScene else { continue }
                for window in windowScene.windows { Self.edgeToEdge(in: window) }
            }
            reply(.success(nil))
        case "reloadWidgets":
            WidgetCenter.shared.reloadAllTimelines()
            reply(.success(nil))
        case "status":
            let version = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? ""
            reply(.success(["unlocked": gate.unlocked, "version": version,
                            "appIcon": UIApplication.shared.alternateIconName ?? ""]))
        case "authenticate":
            let reason = args["reason"] as? String
            perform(reply) { await self.gate.authenticate(reason: reason) }
        case "setLockEnabled":
            guard let enabled = args["enabled"] as? Bool else {
                return reply(.failure(PluginFailure("InvalidArguments", "enabled")))
            }
            gate.setEnabled(enabled)
            reply(.success(nil))
        case "showJournalGate":
            gate.showJournalGate()
            reply(.success(nil))
        case "setAppearance":
            let style = args["style"] as? String
            PluginHost.window?.overrideUserInterfaceStyle = style == "dark" ? .dark : style == "light" ? .light : .unspecified
            reply(.success(nil))
        case "setAppIcon":
            guard let name = args["name"] as? String, ["", "Lagoon", "Dusk"].contains(name),
                  UIApplication.shared.supportsAlternateIcons else {
                return reply(.failure(PluginFailure("IconUnavailable", "这台设备暂不支持更换图标。")))
            }
            perform(reply) {
                try await UIApplication.shared.setAlternateIconName(name.isEmpty ? nil : name)
                return UIApplication.shared.alternateIconName ?? ""
            }
        case "startDictation":
            perform(reply) {
                await self.dictation.start()
                return self.dictation.status
            }
        case "dictationStatus":
            reply(.success(dictation.status))
        case "finishDictation":
            perform(reply) { await self.dictation.finish() }
        case "cancelDictation":
            dictation.cancel()
            reply(.success(nil))
        case "notificationPermission":
            perform(reply) { try await self.reminders.requestPermission() }
        case "scheduleNotifications":
            perform(reply) {
                try await self.reminders.schedule(Self.array("requests", in: args))
                return nil
            }
        case "cloudAccount":
            guard Self.hasCloudEntitlement else { return reply(.success("unavailable")) }
            perform(reply) { await self.cloud.account() }
        case "syncCloud":
            guard Self.hasCloudEntitlement else {
                return reply(.failure(PluginFailure("CloudUnavailable", "iCloud 暂时不可用。")))
            }
            perform(reply) { try await self.cloud.sync(Self.array("records", in: args)) }
        case "supporter":
            perform(reply) { await self.supporter.status() }
        case "buySupporter":
            perform(reply) { try await self.supporter.buy() }
        case "restoreSupporter":
            perform(reply) { try await self.supporter.restore() }
        default:
            reply(.failure(PluginFailure("NoMethod", method)))
        }
    }

    /// The page pads itself with env(safe-area-inset-top); letting WKWebView
    /// also inset its content would leave the window colour above the sky.
    private static func edgeToEdge(in view: UIView) {
        if let web = view as? WKWebView { web.scrollView.contentInsetAdjustmentBehavior = .never }
        for child in view.subviews { edgeToEdge(in: child) }
    }

    private static func array(_ key: String, in args: [String: Any]) throws -> [[String: Any]] {
        if args[key] is NSNull { return [] } // Go nil slices use JSON null.
        guard let array = args[key] as? [[String: Any]] else { throw PluginFailure("InvalidArguments", key) }
        return array
    }

    @MainActor private func perform(_ reply: @escaping PluginReply, _ operation: @escaping @MainActor () async throws -> Any?) {
        Task {
            do {
                reply(.success(try await operation()))
            } catch let failure as PluginFailure {
                reply(.failure(failure))
            } catch {
                reply(.failure(PluginFailure("Failed", error.localizedDescription)))
            }
        }
    }
}

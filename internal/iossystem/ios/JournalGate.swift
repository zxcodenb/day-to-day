import LocalAuthentication
import UIKit

@MainActor
final class DayTodayJournalGate: NSObject {
    private static let preference = "DayTodayJournalLockEnabled"
    private var enabled = UserDefaults.standard.bool(forKey: DayTodayJournalGate.preference)
    private var active: Bool
    private var backgrounded = false
    private var gateReady = false
    private var authentication: LAContext?
    private var cover: UIView?
    private var backdrop: UIView?
    private var dimStatusBar = false
    private(set) var unlocked = false

    init(active: Bool) {
        self.active = active
        super.init()
        let center = NotificationCenter.default
        // MyGo uses UIScene; observe app notifications too for hosts without scenes.
        for name in [UIApplication.willResignActiveNotification, UIScene.willDeactivateNotification] {
            center.addObserver(self, selector: #selector(willResignActive(_:)), name: name, object: nil)
        }
        for name in [UIApplication.didEnterBackgroundNotification, UIScene.didEnterBackgroundNotification] {
            center.addObserver(self, selector: #selector(didEnterBackground(_:)), name: name, object: nil)
        }
        for name in [UIApplication.willEnterForegroundNotification, UIScene.willEnterForegroundNotification] {
            center.addObserver(self, selector: #selector(willEnterForeground(_:)), name: name, object: nil)
        }
        for name in [UIApplication.didBecomeActiveNotification, UIScene.didActivateNotification] {
            center.addObserver(self, selector: #selector(didBecomeActive(_:)), name: name, object: nil)
        }
    }

    func setEnabled(_ enabled: Bool) {
        guard self.enabled != enabled else { return }
        self.enabled = enabled
        UserDefaults.standard.set(enabled, forKey: Self.preference)
        if !enabled {
            unlocked = false
            gateReady = false
            authentication?.invalidate()
            authentication = nil
        }
        updateCover()
    }

    func showJournalGate() {
        guard !backgrounded, !unlocked else { return }
        gateReady = true
        updateCover()
    }

    func setStatusBackdrop(_ dim: Bool) {
        dimStatusBar = dim
        updateBackdrop()
    }

    private func updateBackdrop() {
        guard dimStatusBar, let window = PluginHost.window else {
            backdrop?.removeFromSuperview()
            return
        }
        if backdrop?.superview === window { return }
        let shade = backdrop ?? UIView()
        shade.removeFromSuperview()
        shade.isUserInteractionEnabled = false
        shade.backgroundColor = .black.withAlphaComponent(0.23)
        shade.translatesAutoresizingMaskIntoConstraints = false
        if let cover, cover.superview === window {
            window.insertSubview(shade, belowSubview: cover)
        } else {
            window.addSubview(shade)
        }
        NSLayoutConstraint.activate([
            shade.topAnchor.constraint(equalTo: window.topAnchor),
            shade.bottomAnchor.constraint(equalTo: window.safeAreaLayoutGuide.topAnchor),
            shade.leadingAnchor.constraint(equalTo: window.leadingAnchor),
            shade.trailingAnchor.constraint(equalTo: window.trailingAnchor)
        ])
        backdrop = shade
    }

    func authenticate(reason: String?) async -> Bool {
        guard active, authentication == nil else { return false }
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return false }
        authentication = context
        defer {
            if authentication === context { authentication = nil }
            context.invalidate()
        }
        let message = reason.flatMap { $0.isEmpty ? nil : $0 } ?? "确认是你本人，解锁日记。"
        guard (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: message)) == true,
              authentication === context else { return false }
        unlocked = true
        gateReady = false
        updateCover()
        return true
    }

    private func isJournalLifecycle(_ notification: Notification) -> Bool {
        guard let scene = notification.object as? UIScene else { return true }
        return scene === PluginHost.window?.windowScene
    }

    @objc private func willResignActive(_ notification: Notification) {
        guard isJournalLifecycle(notification) else { return }
        active = false
        updateCover()
    }

    @objc private func didEnterBackground(_ notification: Notification) {
        guard isJournalLifecycle(notification) else { return }
        active = false
        backgrounded = true
        unlocked = false
        gateReady = false
        authentication?.invalidate()
        authentication = nil
        updateCover()
    }

    @objc private func willEnterForeground(_ notification: Notification) {
        guard isJournalLifecycle(notification) else { return }
        backgrounded = false
    }

    @objc private func didBecomeActive(_ notification: Notification) {
        guard isJournalLifecycle(notification) else { return }
        active = true
        backgrounded = false
        updateBackdrop()
        updateCover()
    }

    private func updateCover() {
        guard enabled, !active || (!unlocked && !gateReady) else {
            cover?.removeFromSuperview()
            return
        }
        guard let window = PluginHost.window else { return }
        let shield = cover ?? UIView()
        if cover == nil {
            shield.backgroundColor = .systemBackground
            shield.isOpaque = true
            shield.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            shield.accessibilityViewIsModal = true
            cover = shield
        }
        shield.frame = window.bounds
        if shield.superview !== window { window.addSubview(shield) }
        window.bringSubviewToFront(shield)
    }
}

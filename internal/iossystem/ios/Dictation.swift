import AVFoundation
import Speech
import UIKit

@MainActor
final class DayTodayDictation: NSObject {
    private final class Recording {
        let recognizer: SFSpeechRecognizer
        let engine: AVAudioEngine
        let request: SFSpeechAudioBufferRecognitionRequest
        var task: SFSpeechRecognitionTask?
        var capturing = true

        init(_ recognizer: SFSpeechRecognizer, _ engine: AVAudioEngine, _ request: SFSpeechAudioBufferRecognitionRequest) {
            self.recognizer = recognizer
            self.engine = engine
            self.request = request
        }
    }

    private let audio: AVAudioSession
    private var attempt: UUID?
    private var current: Recording?
    private var text = ""
    private var issue = ""
    private var finishWaiters: [CheckedContinuation<String, Never>] = []
    private var finishTimeout: Task<Void, Never>?

    init(audio: AVAudioSession) {
        self.audio = audio
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: audio)
        for name in [UIApplication.willResignActiveNotification, UIScene.willDeactivateNotification] {
            center.addObserver(self, selector: #selector(deactivated(_:)), name: name, object: nil)
        }
        for name in [UIApplication.didEnterBackgroundNotification, UIScene.didEnterBackgroundNotification] {
            center.addObserver(self, selector: #selector(backgrounded(_:)), name: name, object: nil)
        }
    }

    var available: Bool {
        let permission = SFSpeechRecognizer.authorizationStatus()
        return permission != .denied && permission != .restricted &&
            AVAudioApplication.shared.recordPermission != .denied && onDeviceRecognizer() != nil
    }

    var status: [String: Any] {
        ["text": text, "recording": current?.capturing == true, "error": issue]
    }

    func start() async {
        guard attempt == nil else { return }
        text = ""
        issue = ""
        guard let recognizer = onDeviceRecognizer() else {
            issue = "这台设备暂时无法使用当前语言的离线听写。"
            return
        }
        let id = UUID()
        attempt = id
        let speech = await speechPermission()
        guard attempt == id else { return }
        guard speech else {
            issue = "请在系统设置中允许语音识别。"
            end(cancelTask: true)
            return
        }
        let microphone = await AVAudioApplication.requestRecordPermission()
        guard attempt == id else { return }
        guard microphone else {
            issue = "请在系统设置中允许使用麦克风。"
            end(cancelTask: true)
            return
        }
        do {
            try begin(recognizer, id: id)
        } catch {
            issue = error.localizedDescription
            end(cancelTask: true)
        }
    }

    func finish() async -> String {
        guard let recording = current else {
            attempt = nil // A permission sheet may still be open. Do not start afterward.
            return text
        }
        return await withCheckedContinuation { waiter in
            finishWaiters.append(waiter)
            guard finishWaiters.count == 1 else { return }
            stopCapture(recording)
            finishTimeout = Task { [weak self] in
                // endAudio() normally produces a final result. Some recognizers
                // never call back after silence or an audio route shuts down.
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                self?.end(cancelTask: true)
            }
        }
    }

    func cancel() {
        text = ""
        issue = ""
        end(cancelTask: true)
    }

    private func onDeviceRecognizer() -> SFSpeechRecognizer? {
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else { return nil }
        return recognizer
    }

    private func speechPermission() async -> Bool {
        let status = SFSpeechRecognizer.authorizationStatus()
        guard status == .notDetermined else { return status == .authorized }
        return await withCheckedContinuation { waiter in
            SFSpeechRecognizer.requestAuthorization { waiter.resume(returning: $0 == .authorized) }
        }
    }

    private func begin(_ recognizer: SFSpeechRecognizer, id: UUID) throws {
        try audio.setCategory(.record, mode: .measurement)
        try audio.setActive(true)
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.channelCount > 0, format.sampleRate > 0 else {
            deactivateAudio()
            throw PluginFailure("NoMicrophone", "当前没有可用的麦克风。")
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        Self.installTap(on: input, format: format, request: request)
        let recording = Recording(recognizer, engine, request)
        current = recording
        recording.task = recognizer.recognitionTask(with: request) { @Sendable [weak self] result, error in
            let transcription = result?.bestTranscription.formattedString
            let final = result?.isFinal == true
            let message = error?.localizedDescription
            Task { @MainActor in
                guard let self, self.attempt == id else { return }
                if let transcription { self.text = transcription }
                if final {
                    self.end(cancelTask: false)
                } else if let message {
                    if self.finishWaiters.isEmpty || self.text.isEmpty { self.issue = message }
                    self.end(cancelTask: true)
                }
            }
        }
        engine.prepare()
        try engine.start()
    }

    // The tap runs on an audio thread, not on the actor that owns the UI.
    nonisolated private static func installTap(on input: AVAudioInputNode, format: AVAudioFormat, request: SFSpeechAudioBufferRecognitionRequest) {
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
        }
    }

    private func stopCapture(_ recording: Recording) {
        guard recording.capturing else { return }
        recording.capturing = false
        recording.engine.stop()
        recording.engine.inputNode.removeTap(onBus: 0)
        recording.request.endAudio()
        deactivateAudio()
    }

    private func deactivateAudio() {
        try? audio.setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func end(cancelTask: Bool) {
        attempt = nil
        if let recording = current {
            stopCapture(recording)
            if cancelTask { recording.task?.cancel() }
            current = nil
        }
        finishTimeout?.cancel()
        finishTimeout = nil
        for waiter in finishWaiters { waiter.resume(returning: text) }
        finishWaiters.removeAll(keepingCapacity: true)
    }

    @objc private func interrupted(_ notification: Notification) {
        guard let kind = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              kind == AVAudioSession.InterruptionType.began.rawValue else { return }
        stopForInterruption()
    }

    @objc private func deactivated(_ notification: Notification) {
        guard isJournalLifecycle(notification) else { return }
        stopForInterruption()
    }

    private func stopForInterruption() {
        // A permission sheet can deactivate the UI before the tap starts.
        guard current?.capturing == true else { return }
        issue = "听写已中断。"
        end(cancelTask: true)
    }

    @objc private func backgrounded(_ notification: Notification) {
        if isJournalLifecycle(notification) { cancel() }
    }

    private func isJournalLifecycle(_ notification: Notification) -> Bool {
        guard let scene = notification.object as? UIScene else { return true }
        return scene === PluginHost.window?.windowScene
    }
}

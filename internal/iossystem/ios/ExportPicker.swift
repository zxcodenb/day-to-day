import UIKit

/// Go owns the staged file until this picker reports a destination or dismissal.
@MainActor
final class DayTodayExportPicker: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    private var reply: PluginReply?
    private weak var current: UIDocumentPickerViewController?

    func present(_ file: URL, reply: @escaping PluginReply) {
        guard self.reply == nil else {
            return reply(.failure(PluginFailure("ExportInProgress", "请先完成当前导出。")))
        }
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        self.reply = reply
        current = picker
        picker.delegate = self
        picker.presentationController?.delegate = self
        PluginHost.present(picker)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(controller, name: urls.first?.lastPathComponent ?? "")
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(controller, name: "")
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(presentationController.presentedViewController, name: "")
    }

    private func finish(_ controller: UIViewController, name: String) {
        guard controller === current, let reply else { return }
        current = nil
        self.reply = nil
        reply(.success(name))
    }
}

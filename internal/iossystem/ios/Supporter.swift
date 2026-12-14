import StoreKit

@MainActor
final class DayTodaySupporter {
    private let productID = "com.local.daytoday.supporter"
    private let updates: Task<Void, Never>
    private var purchasing = false

    init() {
        let id = productID
        updates = Task {
            for await update in Transaction.updates {
                if case .verified(let transaction) = update, transaction.productID == id {
                    await transaction.finish()
                }
            }
        }
    }

    deinit { updates.cancel() }

    func status() async -> [String: Any] {
        let product = try? await loadProduct()
        return state(product, owned: await ownsProduct())
    }

    func buy() async throws -> [String: Any] {
        guard !purchasing else { throw PluginFailure("PurchaseInProgress", "购买正在处理。") }
        purchasing = true
        defer { purchasing = false }
        if await ownsProduct() { return state(try? await loadProduct(), owned: true) }
        guard AppStore.canMakePayments, let product = try await loadProduct() else {
            throw PluginFailure("ProductUnavailable", "支持包暂时无法购买。")
        }
        let purchase = try await product.purchase()
        switch purchase {
        case .success(let result):
            guard case .verified(let transaction) = result, isSupporter(transaction) else {
                throw PluginFailure("Unverified", "无法验证这笔购买。")
            }
            await transaction.finish()
            return state(product, owned: true)
        case .pending, .userCancelled:
            return state(product, owned: await ownsProduct())
        @unknown default:
            throw PluginFailure("UnknownPurchaseResult", "无法确认购买结果。")
        }
    }

    func restore() async throws -> [String: Any] {
        do {
            try await AppStore.sync()
        } catch StoreKitError.userCancelled {
            throw PluginFailure("RestoreCancelled", "已取消恢复购买。")
        } catch let error as SKError where error.code == .paymentCancelled {
            throw PluginFailure("RestoreCancelled", "已取消恢复购买。")
        } catch {
            throw PluginFailure("RestoreFailed", "无法恢复购买，请检查网络并确认已登录购买时使用的 Apple 账户。")
        }
        return await status()
    }

    private func loadProduct() async throws -> Product? {
        try await Product.products(for: [productID]).first { $0.id == productID && $0.type == .nonConsumable }
    }

    private func ownsProduct() async -> Bool {
        for await result in Transaction.currentEntitlements {
            if case .verified(let transaction) = result, isSupporter(transaction) { return true }
        }
        return false
    }

    private func isSupporter(_ transaction: Transaction) -> Bool {
        transaction.productID == productID && transaction.productType == .nonConsumable && transaction.revocationDate == nil
    }

    private func state(_ product: Product?, owned: Bool) -> [String: Any] {
        ["available": product != nil && AppStore.canMakePayments, "owned": owned, "price": product?.displayPrice ?? ""]
    }
}

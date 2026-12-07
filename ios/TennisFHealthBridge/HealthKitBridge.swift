import Foundation
import HealthKit

struct TennisFWorkoutPayload: Encodable {
    let source: String
    let externalId: String
    let sessionId: String?
    let startedAt: String
    let endedAt: String
    let consentGrantedAt: String
    let metrics: Metrics
    let heartRateSamples: [HeartRateSample]
    let device: Device

    struct Metrics: Encodable {
        let heartRate: HeartRate
        let caloriesKcal: Double?
        let distanceMeters: Double?
    }

    struct HeartRate: Encodable {
        let avg: Int?
        let min: Int?
        let max: Int?
    }

    struct HeartRateSample: Encodable {
        let timestamp: String
        let bpm: Int
    }

    struct Device: Encodable {
        let model: String
        let label: String
    }
}

enum HealthKitBridgeError: LocalizedError {
    case unavailable
    case authorizationDenied
    case noTennisWorkout
    case invalidWorkout
    case server(statusCode: Int, message: String)

    var errorDescription: String? {
        switch self {
        case .unavailable: return "此设备不支持 Apple Health"
        case .authorizationDenied: return "未获得 Apple Health 读取权限"
        case .noTennisWorkout: return "没有找到网球训练记录"
        case .invalidWorkout: return "网球训练记录数据不完整"
        case let .server(statusCode, message): return "同步失败（\(statusCode)）：\(message)"
        }
    }
}

@MainActor
final class HealthKitBridge: ObservableObject {
    @Published private(set) var isAuthorized = false
    @Published private(set) var isSyncing = false
    @Published var message = "尚未连接 Apple Health"

    private let store = HKHealthStore()
    private let endpoint: URL
    private let isoFormatter: ISO8601DateFormatter

    init(endpoint: URL) {
        self.endpoint = endpoint
        self.isoFormatter = ISO8601DateFormatter()
        self.isoFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    }

    func requestAuthorization() async {
        guard HKHealthStore.isHealthDataAvailable() else {
            message = HealthKitBridgeError.unavailable.localizedDescription
            return
        }
        do {
            try await store.requestAuthorization(toShare: [], read: readTypes)
            isAuthorized = true
            message = "Apple Health 已授权"
        } catch {
            isAuthorized = false
            message = HealthKitBridgeError.authorizationDenied.localizedDescription
        }
    }

    func syncLatestTennisWorkout(syncToken: String, sessionId: String? = nil) async {
        guard !syncToken.isEmpty else { message = "缺少 TennisF 同步授权码"; return }
        guard HKHealthStore.isHealthDataAvailable() else { message = HealthKitBridgeError.unavailable.localizedDescription; return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let workout = try await latestTennisWorkout()
            let payload = try await makePayload(workout: workout, sessionId: sessionId)
            try await upload(payload: payload, syncToken: syncToken)
            message = "已同步 \(isoFormatter.string(from: workout.endDate)) 的网球训练"
        } catch {
            message = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private var readTypes: Set<HKObjectType> {
        var types = Set<HKObjectType>()
        types.insert(HKObjectType.workoutType())
        if let type = HKObjectType.quantityType(forIdentifier: .heartRate) { types.insert(type) }
        if let type = HKObjectType.quantityType(forIdentifier: .activeEnergyBurned) { types.insert(type) }
        if let type = HKObjectType.quantityType(forIdentifier: .distanceWalkingRunning) { types.insert(type) }
        return types
    }

    private func latestTennisWorkout() async throws -> HKWorkout {
        try await withCheckedThrowingContinuation { continuation in
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
            let query = HKSampleQuery(sampleType: HKObjectType.workoutType(), predicate: HKQuery.predicateForWorkouts(with: .tennis), limit: 1, sortDescriptors: [sort]) { _, samples, error in
                if let error { continuation.resume(throwing: error); return }
                guard let workout = samples?.first as? HKWorkout else { continuation.resume(throwing: HealthKitBridgeError.noTennisWorkout); return }
                continuation.resume(returning: workout)
            }
            store.execute(query)
        }
    }

    private func makePayload(workout: HKWorkout, sessionId: String?) async throws -> TennisFWorkoutPayload {
        guard workout.endDate > workout.startDate else { throw HealthKitBridgeError.invalidWorkout }
        let samples = try await heartRateSamples(from: workout.startDate, to: workout.endDate)
        let values = samples.map(\.bpm)
        let heartRate = TennisFWorkoutPayload.HeartRate(avg: values.isEmpty ? nil : Int(values.reduce(0, +) / values.count), min: values.min(), max: values.max())
        let calories = workout.totalEnergyBurned?.doubleValue(for: HKUnit.kilocalorie())
        let distance = workout.totalDistance?.doubleValue(for: HKUnit.meter())
        let deviceName = workout.device?.name ?? "Apple Watch"
        return TennisFWorkoutPayload(source: "apple_health", externalId: workout.uuid.uuidString, sessionId: sessionId, startedAt: isoFormatter.string(from: workout.startDate), endedAt: isoFormatter.string(from: workout.endDate), consentGrantedAt: isoFormatter.string(from: Date()), metrics: .init(heartRate: heartRate, caloriesKcal: calories, distanceMeters: distance), heartRateSamples: samples.map { .init(timestamp: isoFormatter.string(from: $0.date), bpm: $0.bpm) }, device: .init(model: deviceName, label: "Apple Health"))
    }

    private struct HeartRateValue { let date: Date; let bpm: Int }

    private func heartRateSamples(from start: Date, to end: Date) async throws -> [HeartRateValue] {
        guard let type = HKObjectType.quantityType(forIdentifier: .heartRate) else { return [] }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
        return try await withCheckedThrowingContinuation { continuation in
            let query = HKSampleQuery(sampleType: type, predicate: predicate, limit: 1000, sortDescriptors: [sort]) { _, samples, error in
                if let error { continuation.resume(throwing: error); return }
                let unit = HKUnit.count().unitDivided(by: HKUnit.minute())
                let values = (samples as? [HKQuantitySample] ?? []).compactMap { sample -> HeartRateValue? in
                    let bpm = sample.quantity.doubleValue(for: unit)
                    guard bpm.isFinite, bpm >= 30, bpm <= 250 else { return nil }
                    return HeartRateValue(date: sample.startDate, bpm: Int(bpm.rounded()))
                }
                continuation.resume(returning: values)
            }
            store.execute(query)
        }
    }

    private func upload(payload: TennisFWorkoutPayload, syncToken: String) async throws {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(UploadBody(syncToken: syncToken, workout: payload))
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw HealthKitBridgeError.server(statusCode: 0, message: "无效响应") }
        // 优先解析 JSON：用 success/error 字段做精确报错；只在完全无法解析时回落到 raw body
        // （之前 server.js 在 success:false 时返回 HTTP 400 而不是 200，这里两种情况都覆盖）
        if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let success = (object["success"] as? Bool) ?? false
            if success { return }
            let message = (object["error"] as? String) ?? "同步失败"
            throw HealthKitBridgeError.server(statusCode: http.statusCode, message: message)
        }
        if !(200..<300).contains(http.statusCode) {
            throw HealthKitBridgeError.server(statusCode: http.statusCode, message: String(data: data, encoding: .utf8) ?? "")
        }
        throw HealthKitBridgeError.server(statusCode: http.statusCode, message: "同步失败")
    }

    private struct UploadBody: Encodable { let syncToken: String; let workout: TennisFWorkoutPayload }
}

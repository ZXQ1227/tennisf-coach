import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var health: HealthKitBridge
    @State private var syncToken = ""
    @State private var sessionId = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Apple Health") {
                    Text(health.message)
                    Button("授权 Apple Health") { Task { await health.requestAuthorization() } }
                    Button(health.isSyncing ? "同步中..." : "同步最近一次网球训练") {
                        Task { await health.syncLatestTennisWorkout(syncToken: syncToken, sessionId: sessionId.isEmpty ? nil : sessionId) }
                    }
                    .disabled(health.isSyncing || syncToken.isEmpty)
                }
                Section("TennisF 授权") {
                    SecureField("粘贴同步授权码", text: $syncToken)
                    TextField("训练 sessionId（可选）", text: $sessionId)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
            }
            .navigationTitle("TennisF 同步")
        }
    }
}

import SwiftUI

@main
struct TennisFHealthBridgeApp: App {
    @StateObject private var health = HealthKitBridge(endpoint: URL(string: "https://cloud1-d0g1q4d5p6fc28083.service.tcloudbase.com/workouts")!)

    var body: some Scene {
        WindowGroup { ContentView().environmentObject(health) }
    }
}

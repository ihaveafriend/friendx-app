import SwiftUI

@main
struct FriendXApp: App {
    @StateObject private var store = FriendXStore()

    var body: some Scene {
        WindowGroup {
            RootTabView(store: store)
        }
    }
}

struct RootTabView: View {
    @ObservedObject var store: FriendXStore
    @State private var selectedTab = 0
    @State private var showSettings = false

    var body: some View {
        TabView(selection: $selectedTab) {
            Day1TabView(store: store, showSettings: $showSettings)
                .tabItem {
                    Label("Day1", systemImage: "bubble.left.and.bubble.right")
                }
                .tag(0)

            NewsTabView(store: store, showSettings: $showSettings)
                .tabItem {
                    Label("News", systemImage: "newspaper")
                }
                .tag(1)

            IdeasTabView(store: store, showSettings: $showSettings)
                .tabItem {
                    Label("Ideas", systemImage: "lightbulb")
                }
                .tag(2)

            TasksTabView(store: store, showSettings: $showSettings)
                .tabItem {
                    Label("Tasks", systemImage: "checkmark.circle")
                }
                .tag(3)

            AgentsTabView(store: store, selectedTab: $selectedTab, showSettings: $showSettings)
                .tabItem {
                    Label("Agents", systemImage: "sparkles")
                }
                .tag(4)
        }
        .sheet(isPresented: $showSettings) {
            SettingsSheetView(store: store)
        }
    }
}

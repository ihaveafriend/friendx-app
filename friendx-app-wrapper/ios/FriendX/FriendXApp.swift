import SwiftUI
import WebKit

@main
struct FriendXApp: App {
    var body: some Scene { WindowGroup { AppShell() } }
}

private struct ProductTab: Identifiable {
    let id: String
    let label: String
    let icon: String
    let url: URL?
    init(_ id: String, _ label: String, _ icon: String, _ url: String? = nil) {
        self.id = id; self.label = label; self.icon = icon; self.url = url.flatMap { URL(string: $0) }
    }
}

private struct PublicCatalog: Decodable {
    let services: [Service]
    struct Service: Decodable, Identifiable {
        let id: String
        let name: String
        let homepage: URL?
        let status: String
    }
}

struct AppShell: View {
    // Owner’s five entry labels; unavailable products remain disabled.
    private let tabs = [
        ProductTab("day1", "Day1", "bubble.left", "https://friendx.top/#day1"),
        ProductTab("news", "News", "newspaper", "https://news.friendx.top/"),
        ProductTab("ideas", "Ideas", "lightbulb"),
        ProductTab("tasks", "Tasks", "checkmark.square"),
        ProductTab("agents", "Agents", "person.2")
    ]
    @StateObject private var day1 = Day1StagingViewModel()
    @State private var draft = ""
    @State private var selected = "day1"
    @State private var day1Placeholder = true
    private let logoIDs: Set<String> = ["model", "check", "home", "day1", "news", "free", "skill", "pass", "browser", "connect", "id", "drive", "voice", "world", "collector", "chat", "live", "office", "experience"]
    @State private var target = URL(string: "https://friendx.top/#day1")!
    @State private var navigationID = UUID()
    @State private var showDrawer = false
    @State private var fullScreen = false
    @State private var directory: [PublicCatalog.Service] = []
    @State private var directoryError = false
    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                VStack(spacing: 0) {
                    if !fullScreen {
                        HStack {
                            circleButton("line.3.horizontal", "产品菜单") { withAnimation(.easeInOut(duration: 0.2)) { showDrawer.toggle() } }
                            Spacer()
                            VStack(spacing: 2) {
                                productLogo(selected, size: 46)
                                Text(selected == "day1" ? "Day1" : (directory.first(where: { $0.id == selected })?.name ?? "FriendX")).font(.caption2).fontWeight(.semibold)
                            }.accessibilityElement(children: .combine)
                            Spacer()
                            Menu {
                                if day1.isEnabled && day1.isSignedIn {
                                    Button("退出登录", role: .destructive) { Task { await day1.signOut() } }
                                }
                                Button("打开原官网") { selected = "home"; navigate(URL(string: "https://friendx.top/")!) }
                                Button("Day1 官网介绍") { selected = "day1"; navigate(URL(string: "https://friendx.top/#day1")!) }
                                Button("全屏网页") { fullScreen = true }
                                Link("在系统浏览器打开官网", destination: FriendXNavigation.home)
                            } label: { Image(systemName: "ellipsis").font(.system(size: 21, weight: .semibold)).frame(width: 44, height: 44).background(.thinMaterial, in: Circle()) }
                            .accessibilityLabel("更多")
                        }.padding(.horizontal, 16).padding(.vertical, 6)
                    }
                    if day1Placeholder {
                        day1ConversationSurface
                    } else {
                        FriendXWebView(target: target, navigationID: navigationID)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    if !fullScreen {
                        HStack(spacing: 2) {
                            ForEach(tabs) { tab in
                                Button {
                                    if tab.id == "day1" { selected = "day1"; day1Placeholder = true }
                                    else if let url = tab.url { selected = tab.id; navigate(url) }
                                } label: {
                                    Image(systemName: tab.icon).font(.system(size: 24, weight: .medium)).frame(maxWidth: .infinity).frame(height: 52)
                                        .background(selected == tab.id ? Color.primary.opacity(0.10) : .clear, in: RoundedRectangle(cornerRadius: 23))
                                }.buttonStyle(.plain).disabled(tab.url == nil).accessibilityLabel(tab.url == nil ? tab.label + " 待接入" : tab.label).accessibilityAddTraits(selected == tab.id ? .isSelected : [])
                            }
                        }.padding(5).background(.regularMaterial, in: Capsule())
                            .overlay(Capsule().strokeBorder(Color.primary.opacity(0.07)))
                            .padding(.horizontal, 18).padding(.vertical, 5)
                    }
                }
                if fullScreen {
                    VStack { HStack { Spacer(); circleButton("rectangle.compress.vertical", "退出全屏") { fullScreen = false } }; Spacer() }.padding(12)
                }
                if showDrawer {
                    Color.black.opacity(0.22).ignoresSafeArea().onTapGesture { withAnimation { showDrawer = false } }
                    VStack(alignment: .leading, spacing: 16) {
                        HStack { Image("BrandIcon").resizable().frame(width: 42, height: 42).clipShape(Circle()); Text("FriendX").font(.title2.bold()); Spacer(); circleButton("xmark", "关闭菜单") { withAnimation { showDrawer = false } } }
                        Button { navigate(URL(string: "https://friendx.top/#products")!); showDrawer = false } label: { Label("官网全部产品", systemImage: "square.grid.2x2").font(.headline) }
                        Divider()
                        ScrollView {
                            VStack(alignment: .leading, spacing: 8) {
                                ForEach(directory) { service in
                                    if let url = service.homepage, FriendXNavigation.isTrusted(url) {
                                        Button { selected = service.id; navigate(url); showDrawer = false } label: {
                                            HStack { productLogo(service.id, size: 32); Text(service.name).font(.body); Spacer(); Image(systemName: "chevron.right").font(.caption) }.padding(.vertical, 8)
                                        }.buttonStyle(.plain)
                                    } else {
                                        HStack { productLogo(service.id, size: 32); Text(service.name); Spacer(); Text("未上线").foregroundStyle(.secondary).font(.caption) }.padding(.vertical, 8)
                                    }
                                }
                                if directoryError { Text("目录暂不可用，请通过官网查看全部产品。").foregroundStyle(.secondary).font(.caption) }
                            }
                        }
                        Button { navigate(FriendXNavigation.home); showDrawer = false } label: { Label("FriendX 官网", systemImage: "house") }
                    }.padding(18).frame(width: geometry.size.width * 0.82, alignment: .leading)
                        .frame(maxHeight: .infinity).background(Color(uiColor: .systemBackground)).transition(.move(edge: .leading))
                }
            }.background(Color(uiColor: .systemBackground))
        }.task { await refreshDirectory() }
    }

    @ViewBuilder
    private var day1ConversationSurface: some View {
        VStack(spacing: 0) {
            if !day1.isEnabled {
                Text("Day1 对话待接入").font(.caption2).foregroundStyle(.secondary).padding(.top, 10)
                Spacer(minLength: 0)
                HStack(spacing: 9) {
                    Image(systemName: "plus").font(.title2)
                    Text("和 Day1 聊聊…").font(.body)
                    Spacer()
                    Image(systemName: "mic").font(.title2)
                    Image(systemName: "arrow.up").font(.title3.bold()).frame(width: 37, height: 37).background(Color.primary.opacity(0.08), in: Circle())
                }.foregroundStyle(.secondary).padding(6).padding(.leading, 8)
                 .background(.regularMaterial, in: Capsule()).overlay(Capsule().strokeBorder(Color.primary.opacity(0.1)))
                 .padding(.horizontal, 17).padding(.bottom, 8)
                 .accessibilityLabel("Day1 对话尚未接通，输入与发送不可用")
            } else if !day1.isSignedIn {
                Button { Task { await day1.signIn() } } label: {
                    Text("使用 Friend ID 登录以开始 Day1 对话").font(.caption).foregroundStyle(.secondary).padding(.top, 14)
                }.buttonStyle(.plain)
                if let err = day1.errorMessage {
                    Text(err).font(.caption2).foregroundStyle(.secondary).padding(.top, 4)
                }
                Spacer(minLength: 0)
                HStack(spacing: 9) {
                    Image(systemName: "plus").font(.title2)
                    Text("登录后和 Day1 聊聊…").font(.body)
                    Spacer()
                    Image(systemName: "mic").font(.title2)
                    Button { Task { await day1.signIn() } } label: {
                        Image(systemName: "arrow.up").font(.title3.bold()).frame(width: 37, height: 37).background(Color.primary.opacity(0.08), in: Circle())
                    }.buttonStyle(.plain)
                }.foregroundStyle(.secondary).padding(6).padding(.leading, 8)
                 .background(.regularMaterial, in: Capsule()).overlay(Capsule().strokeBorder(Color.primary.opacity(0.1)))
                 .padding(.horizontal, 17).padding(.bottom, 8)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        if day1.messages.isEmpty && day1.statusText.isEmpty {
                            Text("已登录，开始和 Day1 对话").font(.caption2).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 10)
                        }
                        ForEach(day1.messages) { msg in
                            HStack {
                                if msg.role == "user" { Spacer(minLength: 40) }
                                Text(msg.content)
                                    .font(.body)
                                    .textSelection(.enabled)
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                                    .background(msg.role == "user" ? Color.primary.opacity(0.08) : Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
                                if msg.role != "user" { Spacer(minLength: 40) }
                            }
                        }
                        if !day1.statusText.isEmpty {
                            Text(day1.statusText).font(.caption2).foregroundStyle(.secondary).frame(maxWidth: .infinity)
                        }
                        if let err = day1.errorMessage {
                            Text(err).font(.caption2).foregroundStyle(.secondary).frame(maxWidth: .infinity)
                        }
                    }.padding(.horizontal, 17).padding(.vertical, 10)
                }
                HStack(spacing: 9) {
                    Image(systemName: "plus").font(.title2).foregroundStyle(.secondary)
                    TextField("和 Day1 聊聊…", text: $draft)
                        .textFieldStyle(.plain)
                        .disabled(day1.isSending)
                        .onSubmit {
                            let text = draft; draft = ""
                            Task { await day1.sendMessage(text) }
                        }
                    Image(systemName: "mic").font(.title2).foregroundStyle(.secondary)
                    Button {
                        let text = draft; draft = ""
                        Task { await day1.sendMessage(text) }
                    } label: {
                        Image(systemName: "arrow.up").font(.title3.bold()).frame(width: 37, height: 37)
                            .background(Color.primary.opacity(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || day1.isSending ? 0.08 : 0.16), in: Circle())
                    }.buttonStyle(.plain).disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || day1.isSending)
                }.padding(6).padding(.leading, 8)
                 .background(.regularMaterial, in: Capsule()).overlay(Capsule().strokeBorder(Color.primary.opacity(0.1)))
                 .padding(.horizontal, 17).padding(.bottom, 8)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private func productLogo(_ id: String, size: CGFloat) -> some View {
        if logoIDs.contains(id) {
            Image("Product-" + id).resizable().scaledToFit().frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: size/4))
        } else {
            Color.clear.frame(width: size, height: size)
        }
    }

    private func circleButton(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 20, weight: .semibold)).frame(width: 44, height: 44)
                .background(.thinMaterial, in: Circle())
        }.buttonStyle(.plain).accessibilityLabel(label)
    }

    private func navigate(_ url: URL) {
        guard FriendXNavigation.isTrusted(url) else { return }
        day1Placeholder = false; target = url; navigationID = UUID()
    }

    @MainActor
    private func refreshDirectory() async {
        do {
            let url = URL(string: "https://friendx.top/agent/catalog.json")!
            let (data, response) = try await URLSession.shared.data(from: url)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  http.url == url, data.count < 1_000_000 else { directoryError = true; return }
            directory = try JSONDecoder().decode(PublicCatalog.self, from: data).services
        } catch { directoryError = true }
    }
}

import AuthenticationServices
import SwiftUI

// MARK: - Shared Header

struct FriendXHeaderBar<Trailing: View>: View {
    let title: String
    let subtitle: String?
    @ViewBuilder let trailing: () -> Trailing

    init(_ title: String, subtitle: String? = nil, @ViewBuilder trailing: @escaping () -> Trailing) {
        self.title = title
        self.subtitle = subtitle
        self.trailing = trailing
    }

    var body: some View {
        HStack(spacing: 10) {
            Image("BrandIcon")
                .resizable()
                .scaledToFit()
                .frame(width: 28, height: 28)
                .clipShape(Circle())
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.headline)
                    .fontWeight(.semibold)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            trailing()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }
}

// MARK: - Day1 Tab (Pure #FFFFFF light background, soft-shadow advisor bubbles, long-press Copy & Select Text)

struct Day1TabView: View {
    @ObservedObject var store: FriendXStore
    @Binding var showSettings: Bool
    @Environment(\.colorScheme) private var colorScheme
    @State private var draft = ""
    @State private var showMemories = false
    @State private var selectableText: String?

    private var pageBackground: Color {
        colorScheme == .light ? Color(red: 1, green: 1, blue: 1) : Color(.systemBackground)
    }

    var body: some View {
        VStack(spacing: 0) {
            FriendXHeaderBar("Day1", subtitle: quotaSubtitle) {
                HStack(spacing: 8) {
                    if store.isSignedIn {
                        Button { showMemories = true } label: {
                            Image(systemName: "brain.head.profile")
                                .font(.system(size: 15, weight: .medium))
                                .frame(width: 34, height: 34)
                                .friendXGlassCapsule()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("个人记忆")

                        Button { store.startNewConversation() } label: {
                            Image(systemName: "square.and.pencil")
                                .font(.system(size: 15, weight: .medium))
                                .frame(width: 34, height: 34)
                                .friendXGlassCapsule()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("新对话")
                    }
                    Button { showSettings = true } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 15, weight: .medium))
                            .frame(width: 34, height: 34)
                            .friendXGlassCapsule()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("设置")
                }
            }

            Divider().opacity(0.4)

            if !store.isSignedIn {
                ScrollView {
                    AuthCardView(store: store, headline: "欢迎来到 FriendX", subheadline: "登录或免费注册 Friend ID，开启你的 Day1 个人 AI 教练（每日免费 20 次对话）。")
                        .padding(20)
                }
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 14) {
                            if store.messages.isEmpty && !store.isSending {
                                VStack(spacing: 12) {
                                    Image("BrandIcon")
                                        .resizable()
                                        .scaledToFit()
                                        .frame(width: 56, height: 56)
                                        .clipShape(Circle())
                                        .shadow(color: .black.opacity(0.12), radius: 10, x: 0, y: 4)
                                    Text("你好，\(store.nickname.isEmpty ? "朋友" : store.nickname)")
                                        .font(.title3.weight(.semibold))
                                    Text("告诉我你现在最想推进的一件事，我陪你拆成今天就能落地的第一步。")
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                        .multilineTextAlignment(.center)
                                        .padding(.horizontal, 28)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.top, 56)
                            }

                            ForEach(store.messages) { msg in
                                ChatBubbleRow(message: msg) { text in
                                    selectableText = text
                                }
                                .id(msg.id)
                            }

                            if let status = store.statusLine {
                                HStack(spacing: 8) {
                                    ProgressView().controlSize(.small)
                                    Text(status)
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                                .background(colorScheme == .light ? Color.white : Color(.secondarySystemBackground))
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                .shadow(color: .black.opacity(0.06), radius: 6, x: 0, y: 2)
                                .id("status_row")
                            }

                            if let err = store.chatError {
                                Text(err)
                                    .font(.footnote)
                                    .foregroundStyle(.red)
                                    .padding(.horizontal, 4)
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 14)
                    }
                    .onChange(of: store.messages.count) { _, _ in
                        if let last = store.messages.last {
                            withAnimation(.easeOut(duration: 0.2)) {
                                proxy.scrollTo(last.id, anchor: .bottom)
                            }
                        }
                    }
                    .onChange(of: store.statusLine) { _, val in
                        if val != nil {
                            withAnimation(.easeOut(duration: 0.2)) {
                                proxy.scrollTo("status_row", anchor: .bottom)
                            }
                        }
                    }
                }

                // Composer bar with iOS 26 Liquid Glass
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("和 Day1 教练聊聊…", text: $draft, axis: .vertical)
                        .lineLimit(1...5)
                        .font(.body)
                        .padding(.vertical, 8)
                        .padding(.leading, 14)

                    Button {
                        let text = draft
                        draft = ""
                        Task { await store.sendDay1Message(text) }
                    } label: {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 32, height: 32)
                            .background(canSend ? Color.accentColor : Color.secondary.opacity(0.35), in: Circle())
                    }
                    .disabled(!canSend)
                    .padding(4)
                }
                .friendXGlassCapsule()
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
            }
        }
        .background(pageBackground.ignoresSafeArea())
        .sheet(isPresented: $showMemories) {
            MemoriesSheetView(store: store)
        }
        .sheet(item: Binding(
            get: { selectableText.map { SelectableItem(text: $0) } },
            set: { selectableText = $0?.text }
        )) { item in
            SelectableTextSheet(text: item.text)
        }
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !store.isSending
    }

    private var quotaSubtitle: String? {
        guard store.isSignedIn, let q = store.quota else { return nil }
        return "今日免费额度剩余 \(q.remainingToday)/\(q.dailyLimit)"
    }
}

private struct SelectableItem: Identifiable {
    let id = UUID()
    let text: String
}

private struct ChatBubbleRow: View {
    let message: ChatMessageItem
    let onSelectText: (String) -> Void
    @Environment(\.colorScheme) private var colorScheme

    private var isUser: Bool { message.role == "user" }

    var body: some View {
        HStack {
            if isUser { Spacer(minLength: 44) }

            Text(message.content)
                .font(.body)
                .foregroundStyle(isUser ? Color.white : Color.primary)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .fill(isUser ? Color.accentColor : (colorScheme == .light ? Color.white : Color(.secondarySystemBackground)))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(isUser ? Color.clear : Color.primary.opacity(colorScheme == .light ? 0.06 : 0.1), lineWidth: 0.5)
                )
                .shadow(color: isUser ? .clear : Color.black.opacity(colorScheme == .light ? 0.07 : 0.25), radius: 7, x: 0, y: 2)
                .contextMenu {
                    Button {
                        UIPasteboard.general.string = message.content
                    } label: {
                        Label("复制", systemImage: "doc.on.doc")
                    }
                    Button {
                        onSelectText(message.content)
                    } label: {
                        Label("选择文本", systemImage: "selection.pin.in.out")
                    }
                }

            if !isUser { Spacer(minLength: 36) }
        }
    }
}

private struct MemoriesSheetView: View {
    @ObservedObject var store: FriendXStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if store.memories.isEmpty {
                    ContentUnavailableView("暂无个人记忆", systemImage: "brain", description: Text("和 Day1 教练聊天时，重要信息会自动沉淀在这里。"))
                } else {
                    ForEach(store.memories) { mem in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(mem.category.uppercased())
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Text(mem.fact)
                                .font(.body)
                        }
                        .padding(.vertical, 2)
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                Task { await store.deleteMemory(id: mem.id) }
                            } label: {
                                Label("删除", systemImage: "trash")
                            }
                        }
                    }
                }
            }
            .navigationTitle("个人记忆")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                }
            }
            .task { await store.loadMemories() }
        }
    }
}

// MARK: - News Tab (Native Fast Feed)

struct NewsTabView: View {
    @ObservedObject var store: FriendXStore
    @Binding var showSettings: Bool
    @State private var category = "all"
    @State private var selectedItem: NewsItem?

    private var filtered: [NewsItem] {
        if category == "all" { return store.newsItems }
        return store.newsItems.filter { $0.category == category }
    }

    var body: some View {
        VStack(spacing: 0) {
            FriendXHeaderBar("News", subtitle: store.newsToday.isEmpty ? "AI 与科技精选" : "更新日期 \(store.newsToday)") {
                Button { showSettings = true } label: {
                    Image(systemName: "gearshape")
                        .font(.system(size: 15, weight: .medium))
                        .frame(width: 34, height: 34)
                        .friendXGlassCapsule()
                }
                .buttonStyle(.plain)
            }

            Picker("分类", selection: $category) {
                Text("全部").tag("all")
                Text("快讯").tag("news")
                Text("表态").tag("statements")
                Text("雷达").tag("radar")
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 16)
            .padding(.bottom, 10)

            Divider().opacity(0.4)

            if store.newsLoading && store.newsItems.isEmpty {
                Spacer()
                ProgressView("正在加载最新资讯…")
                Spacer()
            } else if let err = store.newsError, store.newsItems.isEmpty {
                Spacer()
                ContentUnavailableView {
                    Label("加载失败", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(err)
                } actions: {
                    Button("重试") { Task { await store.refreshNews() } }
                        .buttonStyle(.borderedProminent)
                }
                Spacer()
            } else {
                List(filtered) { item in
                    Button {
                        selectedItem = item
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                Text(categoryLabel(item.category))
                                    .font(.caption2.weight(.semibold))
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(Color.accentColor.opacity(0.12), in: Capsule())
                                    .foregroundStyle(Color.accentColor)
                                Text(item.source)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                Spacer()
                                Text(item.date)
                                    .font(.caption2)
                                    .foregroundStyle(.tertiary)
                            }
                            Text(item.displayTitle)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.primary)
                                .multilineTextAlignment(.leading)
                            if !item.displaySummary.isEmpty {
                                Text(item.displaySummary)
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.leading)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.plain)
                }
                .listStyle(.plain)
                .refreshable {
                    await store.refreshNews()
                }
            }
        }
        .sheet(item: $selectedItem) { item in
            NewsDetailSheet(item: item)
        }
    }

    private func categoryLabel(_ cat: String) -> String {
        switch cat {
        case "news": return "快讯"
        case "statements": return "表态"
        case "radar": return "雷达"
        default: return cat
        }
    }
}

private struct NewsDetailSheet: View {
    let item: NewsItem
    @Environment(\.dismiss) private var dismiss
    @State private var openURL: URL?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text(item.source)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text(item.date)
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                    }
                    Text(item.displayTitle)
                        .font(.title3.weight(.bold))

                    if !item.displaySummary.isEmpty {
                        Text(item.displaySummary)
                            .font(.body)
                            .lineSpacing(4)
                    }

                    if let why = item.displayWhy {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("为什么重要")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.accentColor)
                            Text(why)
                                .font(.subheadline)
                                .lineSpacing(3)
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }

                    if let u = URL(string: item.url), u.scheme == "https" || u.scheme == "http" {
                        Button {
                            openURL = u
                        } label: {
                            Label("阅读原文", systemImage: "safari")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .padding(.top, 8)
                    }
                }
                .padding(20)
            }
            .navigationTitle("资讯详情")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("关闭") { dismiss() }
                }
            }
            .sheet(item: Binding(
                get: { openURL.map { IdentifiableURL(url: $0) } },
                set: { openURL = $0?.url }
            )) { item in
                SafariSheet(url: item.url)
            }
        }
    }
}

private struct IdentifiableURL: Identifiable {
    let id = UUID()
    let url: URL
}

// MARK: - Ideas Tab

struct IdeasTabView: View {
    @ObservedObject var store: FriendXStore
    @Binding var showSettings: Bool
    @State private var showAdd = false
    @State private var newTitle = ""
    @State private var newBody = ""

    var body: some View {
        VStack(spacing: 0) {
            FriendXHeaderBar("Ideas", subtitle: "随时记下灵感与项目想法") {
                HStack(spacing: 8) {
                    if store.isSignedIn {
                        Button { showAdd = true } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 15, weight: .semibold))
                                .frame(width: 34, height: 34)
                                .friendXGlassCapsule()
                        }
                        .buttonStyle(.plain)
                    }
                    Button { showSettings = true } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 15, weight: .medium))
                            .frame(width: 34, height: 34)
                            .friendXGlassCapsule()
                    }
                    .buttonStyle(.plain)
                }
            }
            Divider().opacity(0.4)

            if !store.isSignedIn {
                ScrollView {
                    AuthCardView(store: store, headline: "记录你的灵感", subheadline: "登录后可云端同步个人灵感与项目创意。")
                        .padding(20)
                }
            } else if store.ideas.isEmpty {
                Spacer()
                ContentUnavailableView {
                    Label("还没有灵感记录", systemImage: "lightbulb")
                } description: {
                    Text("点右上角 + 记下你的第一个想法。")
                } actions: {
                    Button("新建灵感") { showAdd = true }
                        .buttonStyle(.borderedProminent)
                }
                Spacer()
            } else {
                List {
                    ForEach(store.ideas) { idea in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(idea.title)
                                .font(.headline)
                            if !idea.body.isEmpty {
                                Text(idea.body)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)
                        .swipeActions {
                            Button(role: .destructive) {
                                Task { await store.deleteIdea(id: idea.id) }
                            } label: {
                                Label("删除", systemImage: "trash")
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .refreshable { await store.loadIdeas() }
            }
        }
        .sheet(isPresented: $showAdd) {
            NavigationStack {
                Form {
                    TextField("灵感标题", text: $newTitle)
                    TextField("补充说明（可选）", text: $newBody, axis: .vertical)
                        .lineLimit(3...8)
                }
                .navigationTitle("新建灵感")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("取消") { showAdd = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("保存") {
                            let t = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                            let b = newBody
                            newTitle = ""
                            newBody = ""
                            showAdd = false
                            if !t.isEmpty { Task { await store.createIdea(title: t, body: b) } }
                        }
                        .disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
        }
    }
}

// MARK: - Tasks Tab

struct TasksTabView: View {
    @ObservedObject var store: FriendXStore
    @Binding var showSettings: Bool
    @State private var showAdd = false
    @State private var newTitle = ""
    @State private var newBody = ""

    var body: some View {
        VStack(spacing: 0) {
            FriendXHeaderBar("Tasks", subtitle: "把目标拆成可完成的待办") {
                HStack(spacing: 8) {
                    if store.isSignedIn {
                        Button { showAdd = true } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 15, weight: .semibold))
                                .frame(width: 34, height: 34)
                                .friendXGlassCapsule()
                        }
                        .buttonStyle(.plain)
                    }
                    Button { showSettings = true } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 15, weight: .medium))
                            .frame(width: 34, height: 34)
                            .friendXGlassCapsule()
                    }
                    .buttonStyle(.plain)
                }
            }
            Divider().opacity(0.4)

            if !store.isSignedIn {
                ScrollView {
                    AuthCardView(store: store, headline: "管理你的行动清单", subheadline: "登录后可创建、勾选并同步你的每日待办。")
                        .padding(20)
                }
            } else if store.tasks.isEmpty {
                Spacer()
                ContentUnavailableView {
                    Label("暂无待办任务", systemImage: "checkmark.circle")
                } description: {
                    Text("点右上角 + 添加今天要完成的第一步。")
                } actions: {
                    Button("新建任务") { showAdd = true }
                        .buttonStyle(.borderedProminent)
                }
                Spacer()
            } else {
                List {
                    ForEach(store.tasks) { task in
                        HStack(spacing: 12) {
                            Button {
                                Task { await store.toggleTask(task) }
                            } label: {
                                Image(systemName: task.status == "done" ? "checkmark.circle.fill" : "circle")
                                    .font(.title3)
                                    .foregroundStyle(task.status == "done" ? Color.green : Color.secondary)
                            }
                            .buttonStyle(.plain)

                            VStack(alignment: .leading, spacing: 2) {
                                Text(task.title)
                                    .font(.body)
                                    .strikethrough(task.status == "done")
                                    .foregroundStyle(task.status == "done" ? .secondary : .primary)
                                if !task.body.isEmpty {
                                    Text(task.body)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .padding(.vertical, 3)
                        .swipeActions {
                            Button(role: .destructive) {
                                Task { await store.deleteTask(id: task.id) }
                            } label: {
                                Label("删除", systemImage: "trash")
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .refreshable { await store.loadTasks() }
            }
        }
        .sheet(isPresented: $showAdd) {
            NavigationStack {
                Form {
                    TextField("任务内容", text: $newTitle)
                    TextField("备注（可选）", text: $newBody, axis: .vertical)
                        .lineLimit(2...6)
                }
                .navigationTitle("新建任务")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("取消") { showAdd = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("添加") {
                            let t = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                            let b = newBody
                            newTitle = ""
                            newBody = ""
                            showAdd = false
                            if !t.isEmpty { Task { await store.createTask(title: t, body: b) } }
                        }
                        .disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
        }
    }
}

// MARK: - Agents Tab

struct AgentsTabView: View {
    @ObservedObject var store: FriendXStore
    @Binding var selectedTab: Int
    @Binding var showSettings: Bool

    var body: some View {
        VStack(spacing: 0) {
            FriendXHeaderBar("Agents", subtitle: "你的 FriendX AI 助手团队") {
                Button { showSettings = true } label: {
                    Image(systemName: "gearshape")
                        .font(.system(size: 15, weight: .medium))
                        .frame(width: 34, height: 34)
                        .friendXGlassCapsule()
                }
                .buttonStyle(.plain)
            }
            Divider().opacity(0.4)

            if !store.isSignedIn {
                ScrollView {
                    AuthCardView(store: store, headline: "认识你的 AI 团队", subheadline: "登录后即可随时调用 Day1 教练、灵感助手与待办助手。")
                        .padding(20)
                }
            } else {
                List(store.agents) { agent in
                    Button {
                        switch agent.id {
                        case "agent_day1": selectedTab = 0
                        case "agent_news": selectedTab = 1
                        case "agent_ideas": selectedTab = 2
                        case "agent_tasks": selectedTab = 3
                        default: selectedTab = 0
                        }
                    } label: {
                        HStack(spacing: 14) {
                            Image(systemName: iconFor(agent.id))
                                .font(.title3)
                                .foregroundStyle(Color.accentColor)
                                .frame(width: 40, height: 40)
                                .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    Text(agent.name)
                                        .font(.headline)
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Text("可用")
                                        .font(.caption2.weight(.medium))
                                        .foregroundStyle(.green)
                                }
                                Text(agent.description)
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                                    .multilineTextAlignment(.leading)
                            }
                        }
                        .padding(.vertical, 6)
                    }
                    .buttonStyle(.plain)
                }
                .listStyle(.plain)
                .refreshable { await store.loadAgents() }
            }
        }
    }

    private func iconFor(_ id: String) -> String {
        switch id {
        case "agent_day1": return "bubble.left.and.bubble.right.fill"
        case "agent_news": return "newspaper.fill"
        case "agent_ideas": return "lightbulb.fill"
        case "agent_tasks": return "checkmark.circle.fill"
        default: return "sparkles"
        }
    }
}

// MARK: - Auth Card (Sign in with Apple + Email Register/Login + Friend ID Web PKCE)

struct AuthCardView: View {
    @ObservedObject var store: FriendXStore
    let headline: String
    let subheadline: String

    @State private var mode = 0 // 0 = Register, 1 = Login
    @State private var email = ""
    @State private var password = ""
    @State private var nickname = ""
    @State private var safariURL: URL?

    var body: some View {
        VStack(spacing: 18) {
            Image("BrandIcon")
                .resizable()
                .scaledToFit()
                .frame(width: 64, height: 64)
                .clipShape(Circle())
                .shadow(color: .black.opacity(0.15), radius: 10, x: 0, y: 4)

            VStack(spacing: 6) {
                Text(headline)
                    .font(.title2.weight(.bold))
                Text(subheadline)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }

            // 1. Native Sign in with Apple (Guideline 4.8)
            SignInWithAppleButton(.continue) { request in
                request.requestedScopes = [.fullName, .email]
            } onCompletion: { result in
                switch result {
                case .success(let auth):
                    guard let cred = auth.credential as? ASAuthorizationAppleIDCredential,
                          let tokenData = cred.identityToken,
                          let tokenStr = String(data: tokenData, encoding: .utf8) else {
                        store.authError = "未能读取 Apple 登录凭证，请重试。"
                        return
                    }
                    let formatter = PersonNameComponentsFormatter()
                    let fullName = cred.fullName.map { formatter.string(from: $0) }
                    Task { await store.signInWithApple(identityToken: tokenStr, fullName: fullName) }
                case .failure(let err):
                    if (err as NSError).code != ASAuthorizationError.canceled.rawValue {
                        store.authError = "Apple 登录未完成，请重试。"
                    }
                }
            }
            .signInWithAppleButtonStyle(.black)
            .frame(height: 48)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .disabled(store.isAuthBusy)

            HStack {
                Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 0.5)
                Text("或使用邮箱").font(.caption).foregroundStyle(.secondary)
                Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 0.5)
            }

            // 2. Native Email Register / Login (creates universal Friend ID account)
            Picker("方式", selection: $mode) {
                Text("注册新账号").tag(0)
                Text("邮箱登录").tag(1)
            }
            .pickerStyle(.segmented)

            VStack(spacing: 10) {
                if mode == 0 {
                    TextField("昵称（可选）", text: $nickname)
                        .textContentType(.nickname)
                        .padding(12)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                TextField("邮箱地址", text: $email)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.emailAddress)
                    .textContentType(.emailAddress)
                    .padding(12)
                    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                SecureField(mode == 0 ? "设置密码（至少 8 位）" : "密码", text: $password)
                    .textContentType(mode == 0 ? .newPassword : .password)
                    .padding(12)
                    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }

            if let err = store.authError {
                Text(err)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            Button {
                Task {
                    if mode == 0 {
                        await store.registerWithEmail(email: email, password: password, nickname: nickname)
                    } else {
                        await store.loginWithEmail(email: email, password: password)
                    }
                }
            } label: {
                HStack {
                    if store.isAuthBusy { ProgressView().tint(.white) }
                    Text(mode == 0 ? "免费注册 Friend ID" : "登录 Friend ID")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 46)
            }
            .buttonStyle(.borderedProminent)
            .disabled(store.isAuthBusy || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || password.isEmpty)

            // 3. Existing Friend ID Web OAuth PKCE Login
            Button {
                Task { await store.signInWithFriendIDWeb() }
            } label: {
                Text("已有旧版 Friend ID？使用网页登录")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .disabled(store.isAuthBusy)

            HStack(spacing: 14) {
                Button("隐私政策") { safariURL = URL(string: "https://friendx.top/privacy") }
                Text("·").foregroundStyle(.tertiary)
                Button("服务条款") { safariURL = URL(string: "https://friendx.top/terms") }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .padding(.top, 4)
        }
        .sheet(item: Binding(
            get: { safariURL.map { IdentifiableURL(url: $0) } },
            set: { safariURL = $0?.url }
        )) { item in
            SafariSheet(url: item.url)
        }
    }
}

// MARK: - Settings Sheet (Quota + Privacy Policy + Logout + Real Account Deletion)

struct SettingsSheetView: View {
    @ObservedObject var store: FriendXStore
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDelete = false
    @State private var safariURL: URL?

    var body: some View {
        NavigationStack {
            List {
                if store.isSignedIn {
                    Section("Friend ID 账号") {
                        HStack(spacing: 12) {
                            Image("BrandIcon")
                                .resizable()
                                .scaledToFit()
                                .frame(width: 44, height: 44)
                                .clipShape(Circle())
                            VStack(alignment: .leading, spacing: 2) {
                                Text(store.nickname.isEmpty ? "FriendX 用户" : store.nickname)
                                    .font(.headline)
                                Text("ID: \(store.userSubject)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)

                        if let q = store.quota {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text("今日免费 AI 对话额度")
                                        .font(.subheadline)
                                    Spacer()
                                    Text("\(q.usedToday) / \(q.dailyLimit)")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(q.remainingToday == 0 ? .red : .secondary)
                                }
                                ProgressView(value: Double(q.usedToday), total: Double(max(1, q.dailyLimit)))
                            }
                            .padding(.vertical, 4)
                        }
                    }
                } else {
                    Section("账号") {
                        Text("当前为访客模式，可浏览 News。切换到 Day1 即可登录或免费注册 Friend ID。")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }

                Section("法律与隐私") {
                    Button {
                        safariURL = URL(string: "https://friendx.top/privacy")
                    } label: {
                        Label("隐私政策", systemImage: "hand.raised")
                    }
                    Button {
                        safariURL = URL(string: "https://friendx.top/terms")
                    } label: {
                        Label("服务条款", systemImage: "doc.text")
                    }
                }

                if store.isSignedIn {
                    Section("账号操作") {
                        Button("退出登录") {
                            Task {
                                await store.signOut()
                                dismiss()
                            }
                        }
                        Button(role: .destructive) {
                            confirmDelete = true
                        } label: {
                            Text("注销账号并永久删除数据")
                        }
                    }
                }

                Section {
                    HStack {
                        Text("版本")
                        Spacer()
                        Text("FriendX 0.2")
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                }
            }
            .alert("确认永久注销账号？", isPresented: $confirmDelete) {
                Button("取消", role: .cancel) {}
                Button("永久删除", role: .destructive) {
                    Task {
                        if await store.deleteAccount() {
                            dismiss()
                        }
                    }
                }
            } message: {
                Text("此操作不可撤销：将立即永久删除你的 Friend ID 账号、全部对话记录、记忆、灵感和待办数据。")
            }
            .sheet(item: Binding(
                get: { safariURL.map { IdentifiableURL(url: $0) } },
                set: { safariURL = $0?.url }
            )) { item in
                SafariSheet(url: item.url)
            }
        }
    }
}

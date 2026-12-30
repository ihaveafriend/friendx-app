import AuthenticationServices
import CryptoKit
import Foundation
import Security
import SwiftUI
import UIKit

struct FriendXConfig {
    let apiBase: URL
    let idBase: URL
    let clientId = "friendx-app"
    let redirectURI = "top.friendx.wrapper:/oauth/callback"
    let scope = "openid profile offline_access day1:read day1:chat"
    let resource = "urn:friendx:app-api"

    static func load() -> FriendXConfig {
        let info = Bundle.main.infoDictionary ?? [:]
        let apiStr = (info["FriendXStagingAPIBase"] as? String) ?? "https://friendx.top/app-api"
        let idStr = (info["FriendXStagingIDBase"] as? String) ?? "https://id.friendx.top"
        return FriendXConfig(
            apiBase: URL(string: apiStr) ?? URL(string: "https://friendx.top/app-api")!,
            idBase: URL(string: idStr) ?? URL(string: "https://id.friendx.top")!
        )
    }
}

struct ChatMessageItem: Identifiable, Equatable {
    let id: String
    let role: String // "user" | "assistant"
    let content: String
    let createdAt: String
}

struct MemoryItem: Identifiable, Equatable, Decodable {
    let id: String
    let category: String
    let fact: String
    let createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, category, fact
        case createdAt = "created_at"
    }
}

struct DailyQuota: Equatable, Decodable {
    let dailyLimit: Int
    let usedToday: Int
    let remainingToday: Int
    let resetsAt: String

    enum CodingKeys: String, CodingKey {
        case dailyLimit = "daily_limit"
        case usedToday = "used_today"
        case remainingToday = "remaining_today"
        case resetsAt = "resets_at"
    }
}

struct NewsItem: Identifiable, Equatable, Decodable {
    let id: String
    let date: String
    let source: String
    let url: String
    let category: String
    let zh: LocalizedContent?
    let en: LocalizedContent?

    struct LocalizedContent: Equatable, Decodable {
        let title: String?
        let summary: String?
        let whyItMatters: String?
        let quote: String?
        let speaker: String?
        let tags: [String]?

        enum CodingKeys: String, CodingKey {
            case title, summary, quote, speaker, tags
            case whyItMatters = "why_it_matters"
        }
    }

    var displayTitle: String {
        if let t = zh?.title, !t.isEmpty { return t }
        if let t = en?.title, !t.isEmpty { return t }
        return id
    }

    var displaySummary: String {
        if let s = zh?.summary, !s.isEmpty { return s }
        if let s = en?.summary, !s.isEmpty { return s }
        if let q = zh?.quote, !q.isEmpty { return q }
        return ""
    }

    var displayWhy: String? {
        if let w = zh?.whyItMatters, !w.isEmpty { return w }
        if let w = en?.whyItMatters, !w.isEmpty { return w }
        return nil
    }
}

struct IdeaItem: Identifiable, Equatable, Decodable {
    let id: String
    let title: String
    let body: String
    let status: String
    let createdAt: String
    let updatedAt: String

    enum CodingKeys: String, CodingKey {
        case id, title, body, status
        case createdAt = "created_at"
        case updatedAt = "updated_at"
    }
}

struct TaskItem: Identifiable, Equatable, Decodable {
    let id: String
    let title: String
    let body: String
    let status: String
    let dueAt: String?
    let createdAt: String
    let updatedAt: String

    enum CodingKeys: String, CodingKey {
        case id, title, body, status
        case dueAt = "due_at"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
    }
}

struct AgentItem: Identifiable, Equatable, Decodable {
    let id: String
    let name: String
    let description: String
    let status: String
}

private struct StoredTokens: Codable {
    let accessToken: String
    let refreshToken: String?
    let expiresAt: Date
}

private enum TokenKeychain {
    private static let service = "top.friendx.wrapper.auth"
    private static let account = "friend-id-tokens"

    static func save(_ tokens: StoredTokens) {
        guard let data = try? JSONEncoder().encode(tokens) else { return }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func load() -> StoredTokens? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(StoredTokens.self, from: data)
    }

    static func clear() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
    }
}

private final class WebAuthAnchor: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow }) ?? ASPresentationAnchor()
    }
}

@MainActor
final class FriendXStore: ObservableObject {
    let config = FriendXConfig.load()

    // Auth & profile
    @Published var isSignedIn = false
    @Published var isAuthBusy = false
    @Published var authError: String?
    @Published var nickname = ""
    @Published var userSubject = ""
    @Published var workspaceId = ""
    @Published var quota: DailyQuota?

    // Day1 chat
    @Published var conversationId: String?
    @Published var messages: [ChatMessageItem] = []
    @Published var memories: [MemoryItem] = []
    @Published var isSending = false
    @Published var statusLine: String?
    @Published var chatError: String?

    // News
    @Published var newsItems: [NewsItem] = []
    @Published var newsLoading = false
    @Published var newsError: String?
    @Published var newsToday = ""
    private var newsETag: String?

    // Ideas, Tasks, Agents
    @Published var ideas: [IdeaItem] = []
    @Published var tasks: [TaskItem] = []
    @Published var agents: [AgentItem] = []
    @Published var workspaceError: String?

    private var tokens: StoredTokens?
    private let anchor = WebAuthAnchor()

    init() {
        if let saved = TokenKeychain.load() {
            tokens = saved
            isSignedIn = true
            Task { await bootstrapSignedIn() }
        }
        Task { await refreshNews() }
    }

    // MARK: - Auth: Sign in with Apple

    func signInWithApple(identityToken: String, fullName: String?) async {
        isAuthBusy = true
        authError = nil
        defer { isAuthBusy = false }

        var payload: [String: Any] = [
            "identity_token": identityToken,
            "signup_source": "ios_app"
        ]
        if let fullName, !fullName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["full_name"] = fullName.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        await performNativeAuth(path: "/api/native/apple", payload: payload)
    }

    // MARK: - Auth: Email Register / Login

    func registerWithEmail(email: String, password: String, nickname: String) async {
        isAuthBusy = true
        authError = nil
        defer { isAuthBusy = false }

        var payload: [String: Any] = [
            "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
            "password": password,
            "signup_source": "ios_app"
        ]
        let trimmedNick = nickname.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedNick.isEmpty {
            payload["nickname"] = trimmedNick
        }
        await performNativeAuth(path: "/api/native/email/register", payload: payload)
    }

    func loginWithEmail(email: String, password: String) async {
        isAuthBusy = true
        authError = nil
        defer { isAuthBusy = false }

        let payload: [String: Any] = [
            "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
            "password": password
        ]
        await performNativeAuth(path: "/api/native/email/login", payload: payload)
    }

    private func performNativeAuth(path: String, payload: [String: Any]) async {
        var req = URLRequest(url: config.idBase.appendingPathComponent(path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if (200...299).contains(code) {
                try saveTokenPayload(data)
                await bootstrapSignedIn()
            } else {
                if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let msg = obj["message"] as? String {
                    authError = msg
                } else {
                    authError = "登录失败（\(code)），请重试。"
                }
            }
        } catch {
            authError = "网络连接失败，请稍后重试。"
        }
    }

    // MARK: - Auth: Google / X through Friend ID (ASWebAuthenticationSession + PKCE)

    func signInWithSocial(_ provider: String) async {
        guard provider == "google" || provider == "x" else { return }
        isAuthBusy = true
        authError = nil
        defer { isAuthBusy = false }

        let verifier = Self.randomURLSafe(32)
        let appState = Self.randomURLSafe(24)
        var comps = URLComponents(url: URL(string: "oauth/\(provider)/start", relativeTo: config.idBase)!.absoluteURL, resolvingAgainstBaseURL: false)!
        comps.queryItems = [
            URLQueryItem(name: "app_state", value: appState),
            URLQueryItem(name: "code_challenge", value: Self.pkceChallenge(for: verifier)),
            URLQueryItem(name: "signup_source", value: "ios_app")
        ]
        guard let authURL = comps.url else { authError = "登录地址无效"; return }

        do {
            let callbackURL: URL = try await withCheckedThrowingContinuation { cont in
                let session = ASWebAuthenticationSession(url: authURL, callbackURLScheme: "top.friendx.wrapper") { url, err in
                    if let err { cont.resume(throwing: err); return }
                    guard let url else { cont.resume(throwing: URLError(.badServerResponse)); return }
                    cont.resume(returning: url)
                }
                session.presentationContextProvider = anchor
                session.prefersEphemeralWebBrowserSession = false
                session.start()
            }
            let items = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let gotState = items.first(where: { $0.name == "state" })?.value
            guard gotState == appState else {
                authError = "登录回调校验失败"
                return
            }
            if let message = items.first(where: { $0.name == "error" })?.value, !message.isEmpty {
                authError = message
                return
            }
            guard let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty else {
                authError = "登录未完成，请重试。"
                return
            }
            var req = URLRequest(url: URL(string: "api/native/oauth/exchange", relativeTo: config.idBase)!.absoluteURL)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: ["code": code, "code_verifier": verifier])
            let (data, resp) = try await URLSession.shared.data(for: req)
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if (200...299).contains(status) {
                try saveTokenPayload(data)
                await bootstrapSignedIn()
            } else if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let msg = obj["message"] as? String {
                authError = msg
            } else {
                authError = "登录失败（\(status)），请重试。"
            }
        } catch {
            if (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue {
                authError = "登录未完成，请重试。"
            }
        }
    }

    // MARK: - Auth: Friend ID Web PKCE (for existing Friend ID / Chat accounts)

    func signInWithFriendIDWeb() async {
        isAuthBusy = true
        authError = nil
        defer { isAuthBusy = false }

        let verifier = Self.randomURLSafe(32)
        let state = Self.randomURLSafe(24)
        var comps = URLComponents(url: config.idBase.appendingPathComponent("auth"), resolvingAgainstBaseURL: false)!
        comps.queryItems = [
            URLQueryItem(name: "client_id", value: config.clientId),
            URLQueryItem(name: "redirect_uri", value: config.redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: config.scope),
            URLQueryItem(name: "resource", value: config.resource),
            URLQueryItem(name: "code_challenge", value: Self.pkceChallenge(for: verifier)),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state)
        ]
        guard let authURL = comps.url else { authError = "登录地址无效"; return }

        do {
            let callbackURL: URL = try await withCheckedThrowingContinuation { cont in
                let session = ASWebAuthenticationSession(url: authURL, callbackURLScheme: "top.friendx.wrapper") { url, err in
                    if let err { cont.resume(throwing: err); return }
                    guard let url else { cont.resume(throwing: URLError(.badServerResponse)); return }
                    cont.resume(returning: url)
                }
                session.presentationContextProvider = anchor
                session.prefersEphemeralWebBrowserSession = false
                session.start()
            }
            let items = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let gotState = items.first(where: { $0.name == "state" })?.value
            let code = items.first(where: { $0.name == "code" })?.value
            guard gotState == state, let code, !code.isEmpty else {
                authError = "登录回调校验失败"
                return
            }
            try await exchangeCode(code: code, verifier: verifier)
            await bootstrapSignedIn()
        } catch {
            if (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue {
                authError = "网页登录未完成，请重试。"
            }
        }
    }

    private func exchangeCode(code: String, verifier: String) async throws {
        var req = URLRequest(url: config.idBase.appendingPathComponent("token"))
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var body = URLComponents()
        body.queryItems = [
            URLQueryItem(name: "grant_type", value: "authorization_code"),
            URLQueryItem(name: "client_id", value: config.clientId),
            URLQueryItem(name: "code", value: code),
            URLQueryItem(name: "redirect_uri", value: config.redirectURI),
            URLQueryItem(name: "code_verifier", value: verifier),
            URLQueryItem(name: "resource", value: config.resource)
        ]
        req.httpBody = body.percentEncodedQuery?.data(using: .utf8)
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.userAuthenticationRequired)
        }
        try saveTokenPayload(data)
    }

    private func saveTokenPayload(_ data: Data) throws {
        guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let at = obj["access_token"] as? String, !at.isEmpty else {
            throw URLError(.cannotDecodeContentData)
        }
        let rt = obj["refresh_token"] as? String
        let exp = (obj["expires_in"] as? Double) ?? 1800
        let saved = StoredTokens(accessToken: at, refreshToken: rt, expiresAt: Date().addingTimeInterval(max(60, exp - 30)))
        tokens = saved
        TokenKeychain.save(saved)
        isSignedIn = true
    }

    private func validAccessToken() async -> String? {
        guard let current = tokens else { return nil }
        if current.expiresAt > Date() { return current.accessToken }
        guard let rt = current.refreshToken, !rt.isEmpty else { return nil }

        var req = URLRequest(url: config.idBase.appendingPathComponent("token"))
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var body = URLComponents()
        body.queryItems = [
            URLQueryItem(name: "grant_type", value: "refresh_token"),
            URLQueryItem(name: "client_id", value: config.clientId),
            URLQueryItem(name: "refresh_token", value: rt),
            URLQueryItem(name: "resource", value: config.resource)
        ]
        req.httpBody = body.percentEncodedQuery?.data(using: .utf8)
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                clearLocalSession()
                return nil
            }
            try saveTokenPayload(data)
            return tokens?.accessToken
        } catch {
            return nil
        }
    }

    func signOut() async {
        if let rt = tokens?.refreshToken, !rt.isEmpty {
            var req = URLRequest(url: config.idBase.appendingPathComponent("token/revocation"))
            req.httpMethod = "POST"
            req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            var body = URLComponents()
            body.queryItems = [
                URLQueryItem(name: "client_id", value: config.clientId),
                URLQueryItem(name: "token", value: rt)
            ]
            req.httpBody = body.percentEncodedQuery?.data(using: .utf8)
            _ = try? await URLSession.shared.data(for: req)
        }
        clearLocalSession()
    }

    func deleteAccount() async -> Bool {
        guard let token = await validAccessToken() else {
            authError = "登录已失效，请重新登录后再操作。"
            return false
        }
        isAuthBusy = true
        authError = nil
        defer { isAuthBusy = false }

        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/account"))
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if (resp as? HTTPURLResponse)?.statusCode == 200 {
                clearLocalSession()
                return true
            }
            authError = "注销账号失败，请稍后重试。"
            return false
        } catch {
            authError = "网络异常，注销未完成。"
            return false
        }
    }

    private func clearLocalSession() {
        tokens = nil
        TokenKeychain.clear()
        isSignedIn = false
        nickname = ""
        userSubject = ""
        workspaceId = ""
        quota = nil
        conversationId = nil
        messages = []
        memories = []
        ideas = []
        tasks = []
        agents = []
        statusLine = nil
        chatError = nil
    }

    // MARK: - Bootstrap & Workspace Data

    func bootstrapSignedIn() async {
        guard let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/me"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if code == 401 {
                clearLocalSession()
                return
            }
            guard code == 200,
                  let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let meData = root["data"] as? [String: Any],
                  let wsId = meData["personal_workspace_id"] as? String else { return }
            workspaceId = wsId
            if let user = meData["user"] as? [String: Any] {
                nickname = (user["nickname"] as? String) ?? ""
                userSubject = (user["subject"] as? String) ?? ""
            }
            if let qObj = meData["quota"],
               let qBytes = try? JSONSerialization.data(withJSONObject: qObj),
               let qDecoded = try? JSONDecoder().decode(DailyQuota.self, from: qBytes) {
                quota = qDecoded
            }
            async let a: Void = loadConversationsAndMessages()
            async let b: Void = loadMemories()
            async let c: Void = loadIdeas()
            async let d: Void = loadTasks()
            async let e: Void = loadAgents()
            _ = await (a, b, c, d, e)
        } catch {
            chatError = "加载工作区失败，请下拉重试。"
        }
    }

    // MARK: - Day1 Chat & Memories

    func loadConversationsAndMessages() async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/day1/conversations"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200,
                  let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let d = root["data"] as? [String: Any],
                  let items = d["items"] as? [[String: Any]] else { return }
            if let first = items.first, let cid = first["id"] as? String {
                conversationId = cid
                var mReq = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/day1/conversations/\(cid)/messages"))
                mReq.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                let (mData, mResp) = try await URLSession.shared.data(for: mReq)
                if (mResp as? HTTPURLResponse)?.statusCode == 200,
                   let mRoot = try JSONSerialization.jsonObject(with: mData) as? [String: Any],
                   let md = mRoot["data"] as? [String: Any],
                   let mItems = md["messages"] as? [[String: Any]] {
                    messages = mItems.compactMap { row in
                        guard let id = row["id"] as? String,
                              let role = row["role"] as? String,
                              let content = row["content"] as? String else { return nil }
                        return ChatMessageItem(id: id, role: role, content: content, createdAt: (row["created_at"] as? String) ?? "")
                    }
                }
            }
        } catch {}
    }

    func startNewConversation() {
        conversationId = nil
        messages = []
        chatError = nil
        statusLine = nil
    }

    func sendDay1Message(_ rawText: String) async {
        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isSending else { return }
        if workspaceId.isEmpty { await bootstrapSignedIn() }
        guard !workspaceId.isEmpty, let token = await validAccessToken() else {
            chatError = "请先登录 Friend ID。"
            return
        }

        isSending = true
        chatError = nil
        statusLine = "正在连接 Day1 教练…"
        defer { isSending = false; statusLine = nil }

        let tempId = "local_" + UUID().uuidString
        messages.append(ChatMessageItem(id: tempId, role: "user", content: text, createdAt: ""))

        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/day1/chat/stream"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        var body: [String: Any] = ["messages": [["role": "user", "content": text]]]
        if let cid = conversationId { body["conversation_id"] = cid }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if code == 429 {
                messages.removeAll { $0.id == tempId }
                chatError = "今日免费 AI 额度已用完（20 次/天），明日自动恢复。"
                await refreshQuota()
                return
            }
            guard code == 200 else {
                messages.removeAll { $0.id == tempId }
                chatError = "发送失败（\(code)），请稍后重试。"
                return
            }
            for try await line in bytes.lines {
                guard line.hasPrefix("data: ") else { continue }
                let jsonStr = String(line.dropFirst(6))
                guard let data = jsonStr.data(using: .utf8),
                      let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let type = ev["type"] as? String else { continue }
                if type == "status", let t = ev["text"] as? String {
                    statusLine = t
                } else if type == "error" {
                    chatError = (ev["detail"] as? String) ?? "模型服务暂时不可用，请重试。"
                } else if type == "done", let payload = ev["payload"] as? [String: Any] {
                    if let cid = payload["conversation_id"] as? String { conversationId = cid }
                    if let reply = payload["reply"] as? String, !reply.isEmpty {
                        let asstId = (payload["assistant_message_id"] as? String) ?? UUID().uuidString
                        messages.append(ChatMessageItem(id: asstId, role: "assistant", content: reply, createdAt: ""))
                    }
                    await refreshQuota()
                    await loadMemories()
                }
            }
        } catch {
            chatError = "网络中断，请稍后重试。"
        }
    }

    func refreshQuota() async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/day1/quota"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200,
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let qObj = root["data"],
           let qBytes = try? JSONSerialization.data(withJSONObject: qObj),
           let qDecoded = try? JSONDecoder().decode(DailyQuota.self, from: qBytes) {
            quota = qDecoded
        }
    }

    func loadMemories() async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/day1/memories"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200,
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let d = root["data"] as? [String: Any],
           let itemsObj = d["items"],
           let bytes = try? JSONSerialization.data(withJSONObject: itemsObj),
           let decoded = try? JSONDecoder().decode([MemoryItem].self, from: bytes) {
            memories = decoded
        }
    }

    func deleteMemory(id: String) async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/day1/memories/\(id)"))
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200 {
            memories.removeAll { $0.id == id }
        }
    }

    // MARK: - News (Public, Fast Gzip + ETag)

    func refreshNews() async {
        newsLoading = newsItems.isEmpty
        newsError = nil
        defer { newsLoading = false }

        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/news"))
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("gzip", forHTTPHeaderField: "Accept-Encoding")
        if let etag = newsETag {
            req.setValue(etag, forHTTPHeaderField: "If-None-Match")
        }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse else { return }
            if http.statusCode == 304 { return }
            guard http.statusCode == 200 else {
                newsError = "加载资讯失败（\(http.statusCode)）"
                return
            }
            if let et = http.value(forHTTPHeaderField: "ETag") { newsETag = et }
            struct NewsEnvelope: Decodable {
                let data: NewsPayload
                struct NewsPayload: Decodable {
                    let today: String?
                    let news: [NewsItem]?
                    let statements: [NewsItem]?
                    let radar: [NewsItem]?
                }
            }
            let decoded = try JSONDecoder().decode(NewsEnvelope.self, from: data)
            newsToday = decoded.data.today ?? ""
            var combined: [NewsItem] = []
            combined.append(contentsOf: decoded.data.news ?? [])
            combined.append(contentsOf: decoded.data.statements ?? [])
            combined.append(contentsOf: decoded.data.radar ?? [])
            newsItems = combined.sorted { $0.date > $1.date }
        } catch {
            if newsItems.isEmpty { newsError = "暂时无法获取最新资讯，下拉重试。" }
        }
    }

    // MARK: - Ideas / Tasks / Agents

    func loadIdeas() async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/ideas"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200,
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let d = root["data"] as? [String: Any],
           let items = d["items"],
           let bytes = try? JSONSerialization.data(withJSONObject: items),
           let decoded = try? JSONDecoder().decode([IdeaItem].self, from: bytes) {
            ideas = decoded
        }
    }

    func createIdea(title: String, body: String) async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/ideas"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["title": title, "body": body])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 201 {
            await loadIdeas()
        }
    }

    func deleteIdea(id: String) async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/ideas/\(id)"))
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200 {
            ideas.removeAll { $0.id == id }
        }
    }

    func loadTasks() async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/tasks"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200,
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let d = root["data"] as? [String: Any],
           let items = d["items"],
           let bytes = try? JSONSerialization.data(withJSONObject: items),
           let decoded = try? JSONDecoder().decode([TaskItem].self, from: bytes) {
            tasks = decoded
        }
    }

    func createTask(title: String, body: String) async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/tasks"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["title": title, "body": body])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 201 {
            await loadTasks()
        }
    }

    func toggleTask(_ item: TaskItem) async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        let nextStatus = item.status == "done" ? "todo" : "done"
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/tasks/\(item.id)"))
        req.httpMethod = "PATCH"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["status": nextStatus])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200 {
            await loadTasks()
        }
    }

    func deleteTask(id: String) async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/tasks/\(id)"))
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200 {
            tasks.removeAll { $0.id == id }
        }
    }

    func loadAgents() async {
        guard !workspaceId.isEmpty, let token = await validAccessToken() else { return }
        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(workspaceId)/agents"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           (resp as? HTTPURLResponse)?.statusCode == 200,
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let d = root["data"] as? [String: Any],
           let items = d["items"],
           let bytes = try? JSONSerialization.data(withJSONObject: items),
           let decoded = try? JSONDecoder().decode([AgentItem].self, from: bytes) {
            agents = decoded
        }
    }

    // MARK: - PKCE Helpers

    private static func randomURLSafe(_ byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func pkceChallenge(for verifier: String) -> String {
        let digest = SHA256.hash(data: Data(verifier.utf8))
        return Data(digest).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

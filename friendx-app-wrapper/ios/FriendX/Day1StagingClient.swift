import Foundation
import AuthenticationServices
import CryptoKit
import Security
import UIKit

struct Day1StagingConfig {
    let apiBase: URL
    let idBase: URL
    let clientId: String
    let redirectURI: String
    let resource: String

    static func load() -> Day1StagingConfig? {
        let env = ProcessInfo.processInfo.environment
        let info = Bundle.main.infoDictionary ?? [:]
        let envEnabled = env["FRIENDX_STAGING_ENABLED"] == "1" || env["FRIENDX_STAGING_API_BASE"] != nil
        let plistEnabled = (info["FriendXStagingEnabled"] as? Bool) == true
        guard envEnabled || plistEnabled else { return nil }

        let apiStr = (env["FRIENDX_STAGING_API_BASE"] ?? (info["FriendXStagingAPIBase"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let idStr = (env["FRIENDX_STAGING_ID_BASE"] ?? (info["FriendXStagingIDBase"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let apiURL = URL(string: apiStr), let idURL = URL(string: idStr),
              let apiScheme = apiURL.scheme?.lowercased(), let idScheme = idURL.scheme?.lowercased(),
              (apiScheme == "https" || (apiScheme == "http" && (apiURL.host == "127.0.0.1" || apiURL.host == "localhost"))),
              (idScheme == "https" || (idScheme == "http" && (idURL.host == "127.0.0.1" || idURL.host == "localhost"))) else {
            return nil
        }
        return Day1StagingConfig(
            apiBase: apiURL,
            idBase: idURL,
            clientId: "friendx-app",
            redirectURI: "top.friendx.wrapper:/oauth/callback",
            resource: "urn:friendx:app-api"
        )
    }
}

struct Day1ChatMessage: Identifiable, Equatable {
    let id: String
    let role: String
    let content: String
}

private struct StoredTokens: Codable {
    let accessToken: String
    let refreshToken: String?
    let expiresAt: TimeInterval
}

private enum TokenKeychain {
    private static let service = "top.friendx.wrapper.staging.auth"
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
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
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
            .first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }
}

@MainActor
final class Day1StagingViewModel: ObservableObject {
    let config: Day1StagingConfig?
    @Published var isSignedIn = false
    @Published var workspaceId: String?
    @Published var conversationId: String?
    @Published var messages: [Day1ChatMessage] = []
    @Published var statusText: String = ""
    @Published var isSending = false
    @Published var errorMessage: String?

    private let anchor = WebAuthAnchor()
    private var authSession: ASWebAuthenticationSession?

    init(config: Day1StagingConfig? = Day1StagingConfig.load()) {
        self.config = config
        if config != nil, TokenKeychain.load() != nil {
            self.isSignedIn = true
            Task { await loadWorkspaceAndHistory() }
        }
    }

    var isEnabled: Bool { config != nil }

    private static func randomURLSafe(_ byteCount: Int = 32) -> String {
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

    func signIn() async {
        guard let config else { return }
        errorMessage = nil
        let verifier = Self.randomURLSafe(48)
        let challenge = Self.pkceChallenge(for: verifier)
        let state = Self.randomURLSafe(24)
        let nonce = Self.randomURLSafe(24)

        var comps = URLComponents(url: config.idBase.appendingPathComponent("auth"), resolvingAgainstBaseURL: false)!
        comps.queryItems = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: config.clientId),
            URLQueryItem(name: "redirect_uri", value: config.redirectURI),
            URLQueryItem(name: "scope", value: "openid profile offline_access day1:read day1:chat"),
            URLQueryItem(name: "resource", value: config.resource),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "nonce", value: nonce),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256")
        ]
        guard let authURL = comps.url else { return }

        do {
            let callbackURL: URL = try await withCheckedThrowingContinuation { cont in
                let session = ASWebAuthenticationSession(url: authURL, callbackURLScheme: "top.friendx.wrapper") { url, err in
                    if let err { cont.resume(throwing: err); return }
                    guard let url else { cont.resume(throwing: URLError(.badServerResponse)); return }
                    cont.resume(returning: url)
                }
                session.presentationContextProvider = anchor
                session.prefersEphemeralWebBrowserSession = false
                self.authSession = session
                session.start()
            }
            guard let cbComps = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false),
                  let returnedState = cbComps.queryItems?.first(where: { $0.name == "state" })?.value,
                  returnedState == state,
                  let code = cbComps.queryItems?.first(where: { $0.name == "code" })?.value else {
                errorMessage = "登录回调校验失败"
                return
            }
            try await exchangeCode(code: code, verifier: verifier, config: config)
            isSignedIn = true
            await loadWorkspaceAndHistory()
        } catch {
            errorMessage = "登录未完成，请重试"
        }
    }

    private func exchangeCode(code: String, verifier: String, config: Day1StagingConfig) async throws {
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
              let access = obj["access_token"] as? String else {
            throw URLError(.cannotParseResponse)
        }
        let refresh = obj["refresh_token"] as? String
        let expiresIn = (obj["expires_in"] as? Double) ?? 300
        TokenKeychain.save(StoredTokens(accessToken: access, refreshToken: refresh, expiresAt: Date().timeIntervalSince1970 + expiresIn - 15))
    }

    private func validAccessToken() async -> String? {
        guard let config, let stored = TokenKeychain.load() else { return nil }
        if Date().timeIntervalSince1970 < stored.expiresAt { return stored.accessToken }
        guard let refresh = stored.refreshToken else {
            TokenKeychain.clear(); isSignedIn = false; return nil
        }
        var req = URLRequest(url: config.idBase.appendingPathComponent("token"))
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var body = URLComponents()
        body.queryItems = [
            URLQueryItem(name: "grant_type", value: "refresh_token"),
            URLQueryItem(name: "client_id", value: config.clientId),
            URLQueryItem(name: "refresh_token", value: refresh),
            URLQueryItem(name: "resource", value: config.resource)
        ]
        req.httpBody = body.percentEncodedQuery?.data(using: .utf8)
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                TokenKeychain.clear(); isSignedIn = false; return nil
            }
            try saveTokenPayload(data)
            return TokenKeychain.load()?.accessToken
        } catch {
            return nil
        }
    }

    func signOut() async {
        if let config, let stored = TokenKeychain.load(), let token = stored.refreshToken ?? Optional(stored.accessToken) {
            var req = URLRequest(url: config.idBase.appendingPathComponent("token/revocation"))
            req.httpMethod = "POST"
            req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            var body = URLComponents()
            body.queryItems = [
                URLQueryItem(name: "client_id", value: config.clientId),
                URLQueryItem(name: "token", value: token)
            ]
            req.httpBody = body.percentEncodedQuery?.data(using: .utf8)
            _ = try? await URLSession.shared.data(for: req)
        }
        TokenKeychain.clear()
        isSignedIn = false
        workspaceId = nil
        conversationId = nil
        messages = []
        statusText = ""
        errorMessage = nil
    }

    func loadWorkspaceAndHistory() async {
        guard let config, let token = await validAccessToken() else { isSignedIn = false; return }
        do {
            var meReq = URLRequest(url: config.apiBase.appendingPathComponent("v1/me"))
            meReq.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            let (meData, meResp) = try await URLSession.shared.data(for: meReq)
            guard let http = meResp as? HTTPURLResponse, http.statusCode == 200,
                  let meObj = try JSONSerialization.jsonObject(with: meData) as? [String: Any],
                  let data = meObj["data"] as? [String: Any],
                  let wsId = data["personal_workspace_id"] as? String else {
                if let http = meResp as? HTTPURLResponse, http.statusCode == 401 {
                    TokenKeychain.clear(); isSignedIn = false
                }
                return
            }
            workspaceId = wsId
            var convReq = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(wsId)/day1/conversations"))
            convReq.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            let (convData, convResp) = try await URLSession.shared.data(for: convReq)
            guard let cHttp = convResp as? HTTPURLResponse, cHttp.statusCode == 200,
                  let cObj = try JSONSerialization.jsonObject(with: convData) as? [String: Any],
                  let cData = cObj["data"] as? [String: Any],
                  let items = cData["items"] as? [[String: Any]],
                  let firstId = items.first?["id"] as? String else { return }
            conversationId = firstId
            var msgReq = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(wsId)/day1/conversations/\(firstId)/messages"))
            msgReq.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            let (msgData, msgResp) = try await URLSession.shared.data(for: msgReq)
            guard let mHttp = msgResp as? HTTPURLResponse, mHttp.statusCode == 200,
                  let mObj = try JSONSerialization.jsonObject(with: msgData) as? [String: Any],
                  let mData = mObj["data"] as? [String: Any],
                  let rows = mData["messages"] as? [[String: Any]] else { return }
            messages = rows.compactMap { row in
                guard let id = row["id"] as? String, let role = row["role"] as? String, let content = row["content"] as? String else { return nil }
                return Day1ChatMessage(id: id, role: role, content: content)
            }
        } catch {
            errorMessage = "读取历史对话失败"
        }
    }

    func sendMessage(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending, let config else { return }
        if workspaceId == nil { await loadWorkspaceAndHistory() }
        guard let wsId = workspaceId, let token = await validAccessToken() else {
            isSignedIn = false
            return
        }
        isSending = true
        errorMessage = nil
        statusText = "正在发送…"
        messages.append(Day1ChatMessage(id: UUID().uuidString, role: "user", content: trimmed))
        defer { isSending = false; statusText = "" }

        var req = URLRequest(url: config.apiBase.appendingPathComponent("v1/workspaces/\(wsId)/day1/chat/stream"))
        req.httpMethod = "POST"
        req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        var payload: [String: Any] = ["messages": [["role": "user", "content": trimmed]]]
        if let conversationId { payload["conversation_id"] = conversationId }
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)

        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                errorMessage = "发送失败，请稍后重试"
                return
            }
            for try await line in bytes.lines {
                guard line.hasPrefix("data: ") else { continue }
                let jsonStr = String(line.dropFirst(6))
                guard let data = jsonStr.data(using: .utf8),
                      let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let type = ev["type"] as? String else { continue }
                if type == "status", let t = ev["text"] as? String {
                    statusText = t
                } else if type == "done", let p = ev["payload"] as? [String: Any], let reply = p["reply"] as? String {
                    if let cid = p["conversation_id"] as? String { conversationId = cid }
                    messages.append(Day1ChatMessage(id: (p["assistant_message_id"] as? String) ?? UUID().uuidString, role: "assistant", content: reply))
                } else if type == "error", let detail = ev["detail"] as? String {
                    errorMessage = detail
                }
            }
        } catch {
            errorMessage = "网络中断，请重试"
        }
    }
}

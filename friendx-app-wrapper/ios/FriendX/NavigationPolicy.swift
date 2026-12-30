import Foundation

enum FriendXNavigation {
    // Explicit public product domains listed on the actual FriendX homepage.
    // No wildcard subdomain trust and no plain HTTP.
    static let home = URL(string: "https://friendx.top/")!
    static let trustedHosts: Set<String> = [
        "friendx.top", "chat.friendx.top", "check.friendx.top",
        "drive.friendx.top", "experience.friendx.top", "free.friendx.top",
        "id.friendx.top", "live.friendx.top", "model.friendx.top",
        "news.friendx.top", "office.friendx.top", "pass.friendx.top",
        "skill.friendx.top", "voice.friendx.top", "world.friendx.top"
    ]

    static func isTrusted(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https",
              url.user == nil, url.password == nil,
              let host = url.host?.lowercased(),
              url.port == nil || url.port == 443 else { return false }
        return trustedHosts.contains(host)
    }

    static func isExternalWeb(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host != nil &&
        url.user == nil && url.password == nil && !isTrusted(url)
    }

    static func isGoogleAuthorization(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host?.lowercased() == "accounts.google.com"
    }
}

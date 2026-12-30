import SwiftUI
import WebKit
import UIKit

struct FriendXWebView: UIViewControllerRepresentable {
    let target: URL
    let navigationID: UUID
    func makeUIViewController(context: Context) -> WebContainer {
        let controller = WebContainer()
        controller.setTarget(target, navigationID: navigationID)
        return controller
    }
    func updateUIViewController(_ controller: WebContainer, context: Context) {
        controller.setTarget(target, navigationID: navigationID)
    }
}

final class WebContainer: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var lastNavigationID: UUID?
    private var launchTarget: URL = FriendXNavigation.home
    func setTarget(_ url: URL, navigationID: UUID) {
        guard FriendXNavigation.isTrusted(url), lastNavigationID != navigationID else { return }
        lastNavigationID = navigationID; launchTarget = url
        if isViewLoaded { webView.load(URLRequest(url: url)) }
    }
    private let webView: WKWebView = {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        // Keep standard WebKit security, UA, cookies, and system media prompts.
        // No script bridge, credential interception, custom trust, or JS injection.
        return WKWebView(frame: .zero, configuration: configuration)
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor)
        ])
        webView.load(URLRequest(url: launchTarget))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if FriendXNavigation.isTrusted(url) { decisionHandler(.allow); return }

        // No untrusted frame navigation. Ordinary images/scripts are governed
        // by standard WebKit rules, not an authentication or network proxy.
        decisionHandler(.cancel)
        if navigationAction.targetFrame?.isMainFrame == false { return }
        let method = navigationAction.request.httpMethod?.uppercased() ?? "GET"
        if FriendXNavigation.isGoogleAuthorization(url) {
            offerSystemLogin() // Start again in browser; never copy cookies or OAuth state.
        } else if FriendXNavigation.isExternalWeb(url), method == "GET",
                  navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        } else if url.scheme?.lowercased() == "mailto",
                  navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        } else if FriendXNavigation.isExternalWeb(url) {
            // Redirects or POSTs are not replayed as browser GETs.
            offerOpenCurrentPage()
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if navigationResponse.isForMainFrame {
            guard let url = navigationResponse.response.url, FriendXNavigation.isTrusted(url) else {
                decisionHandler(.cancel)
                offerOpenCurrentPage()
                return
            }
        }
        decisionHandler(.allow)
    }

    // Preserve target=_blank links without a second invisible webview.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard navigationAction.targetFrame == nil,
              let url = navigationAction.request.url else { return nil }
        if FriendXNavigation.isTrusted(url) {
            webView.load(navigationAction.request)
        } else if FriendXNavigation.isGoogleAuthorization(url) {
            offerSystemLogin()
        } else if FriendXNavigation.isExternalWeb(url),
                  navigationAction.navigationType == .linkActivated,
                  (navigationAction.request.httpMethod ?? "GET").uppercased() == "GET" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        } else if url.scheme?.lowercased() == "mailto",
                  navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        showPageError()
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        showPageError()
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // Media capture requires iOS permission and a verified first-party page.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let validOrigin = origin.protocol == "https" && (origin.port == 0 || origin.port == 443) &&
            FriendXNavigation.trustedHosts.contains(origin.host.lowercased()) &&
            frame.isMainFrame
        decisionHandler(validOrigin ? .prompt : .deny)
    }

    private func currentTrustedPage() -> URL {
        if let url = webView.url, FriendXNavigation.isTrusted(url) { return url }
        return FriendXNavigation.home
    }
    private func offerSystemLogin() {
        presentBrowserOffer(title: "请在系统浏览器登录",
            message: "Google 不支持在内嵌网页中完成授权。请在系统浏览器重新打开当前页面并登录。浏览器登录不保证同步到 App。")
    }
    private func offerOpenCurrentPage() {
        presentBrowserOffer(title: "在浏览器打开",
            message: "此页面需要系统浏览器。为保护账号，不会转发网页提交的数据。")
    }
    private func presentBrowserOffer(title: String, message: String) {
        guard presentedViewController == nil else { return }
        let safeURL = currentTrustedPage()
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "打开浏览器", style: .default) { _ in
            UIApplication.shared.open(safeURL, options: [:], completionHandler: nil)
        })
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        present(alert, animated: true)
    }
    private func showPageError() {
        guard presentedViewController == nil else { return }
        let safeURL = currentTrustedPage()
        let alert = UIAlertController(title: "网页暂时无法访问", message: "检查网络连接后重试。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "重试", style: .default) { [weak self] _ in
            self?.webView.load(URLRequest(url: safeURL))
        })
        alert.addAction(UIAlertAction(title: "打开浏览器", style: .default) { _ in
            UIApplication.shared.open(safeURL, options: [:], completionHandler: nil)
        })
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        present(alert, animated: true)
    }
}

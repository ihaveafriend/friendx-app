# FriendX App wrapper — review candidate

**Not released. No IPA, signing, App Store upload, Developer Program enrollment, credential access, provider request, live website modification or paid action was performed.**

## Product shape (current design)

Native iOS shell, one connected WKWebView that loads the actual FriendX website and current product pages. The web implementation stays source of truth; no copied webpage, simulated product content, JS injection, local business database or authentication clone. Native navigation is an outer frame (white, centered official brand, left product drawer, floating tab capsule); user can go full screen. The official public catalog is read on launch; its current 19 records do not yet contain every product card such as Model. The browser review drawer additionally reads the official homepage links on demand, giving 20 deduplicated entries, without hardcoding Model. The native source uses the public catalog and the official full product directory link; the central catalog must be corrected before App review. The **官网全部产品** link opens the live website matrix, which remains the authoritative complete product list. The app cannot automatically discover trusted subdomains: verify and add new official domains to the allowlist on release, without replacing site content.

Five labels in owner-approved order:

|Tab|State in candidate|
|---|---|
|Day1|Official website introduction https://friendx.top/#day1; no actual public dialogue verified. day1.friendx.top root HTTP404; existing backend does not establish a web chat entry, TestFlight invitation URL not present on homepage.|
|News|Public https://news.friendx.top/ — direct page|
|Ideas|Pending actual web product; no fake opportunities|
|Tasks|Pending user/organization-scoped authorized web route; no task database|
|Agents|Pending per-user/organization Agent workspace, not the current owner-only workplace|

Friend ID is reached via public product directory and existing website. Do not deploy the company workspace as the consumer Agent tab; the current official Team intro is public, but its workspace link returned HTTP303 /workspace/login without reading any private data. Real tenant isolation, invitation, authorization, account deletion, app callback, native system notification / audio value and App Store review acceptance are not implemented by this wrapper.

## PWA candidate

The install-only candidate is `pwa/app/index.html`, manifest, install CSS/JS and icons. Review HTML/CSS/JS are excluded from any deployment. The eventual installation endpoint would be same-origin https://friendx.top/app/ after owner approval. `manifest.webmanifest` id '/', scope '/', start_url '/#day1', display standalone. The install page explains iPhone Safari Share → Add to Home Screen → Open as Web App (where present). Original site's `/` remains unchanged. The start URL opens the actual Day1 intro, never a copied site. Same-origin scope cannot encompass other product subdomains, so product navigation may open system/browser context. No service worker, offline page caching, identity proxy, or cross-origin session copying. Chrome installation prompts are browser-dependent; Safari/iPhone physical installation still needs real device validation. The local test server intentionally redirects to live website, rather than pretending to be the production origin.

`pwa/app/preview.html` is a design-review page only; it displays the current unavailable Day1 card and five links/disabled status, not an alternate product. Its V3 layout is an empty conversation with real Day1 icon and disabled composer; no fake AI messages. Catalog and live homepage navigation links are fetched read-only, and verified official logos are used. The native shell mirrors this disabled pending state and icon-only tabs, with actual website navigation for News and the other verified product links. It must not replace the existing website or be presented as already-installed App.

## iOS source candidate

Open `ios/FriendX.xcodeproj` on a Mac with Xcode, choose a simulator and build the FriendX scheme. The Xcode project source is supplied but not compiled on Linux. Bundle identifier top.friendx.wrapper is a candidate, not registered. For later real device deployment / App Store, configure owner-controlled Team and verified identity integration; no Apple developer registration or fee has been incurred. Do not use a private account for distribution.

- One WKWebView, standard cookies / TLS / user agent / system media prompts; no credential extraction, no JS bridge or bypass; top-level loads HTTPS first-party allowlist only. Third party links use system browser. Google auth in embedded views is not supported; the shell offers reopening the current verified page in the system browser, without transferring credentials/OAuth state. Browser login may not share WKWebView session. Actual Friend ID/OIDC callback and WebKit media behavior must be tested after appropriate integration, before claiming full feature parity.
- On a Mac, unsigned simulator build:
  ```
  xcodebuild -project ios/FriendX.xcodeproj -scheme FriendX -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build
  ```
- Verify real iPhone install, app/website auth, private tenant boundaries, website updates, microphone/camera permissions, external link navigation, file download/upload, Live fullscreen and voice before accepting a release. Do not circumvent provider authentication.
- A mere website wrapper can be rejected under App Store Review Guidelines 4.2 minimum functionality; a genuine native experience and review-ready functions are required. Review and distribution are separate steps needing owner approval.

## Evidence

Actual HTTPS website and current catalog were checked. Temporary local Chrome at 390×844 (2x PNG) rendered review screen and opened/closed drawer: 20 real deduplicated public product rows (19 API records + one official homepage link); three unavailable tabs correctly disabled; no horizontal overflow; manifest readable (start '/#day1', scope '/', standalone), install link navigated to the actual https://friendx.top/. Preview is Chrome emulation, not iOS simulator or real iPhone. No login or private calls were made.

Sources: Apple Safari web app installation https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27 ; MDN manifest start_url https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/start_url ; scope https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/scope ; Apple WKNavigationDelegate https://developer.apple.com/documentation/webkit/wknavigationdelegate ; Google OAuth embedded user agent restrictions https://developers.google.com/identity/protocols/oauth2/native-app ; Apple review guidelines https://developer.apple.com/app-store/review/guidelines/#minimum-functionality .

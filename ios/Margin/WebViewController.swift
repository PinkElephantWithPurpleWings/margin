import UIKit
import WebKit

/// The whole app: one full-screen WKWebView showing the user's Margin server.
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private let spinner = UIActivityIndicatorView(style: .large)
    private let errorView = LoadErrorView()
    /// The server the web view was last pointed at (to notice a change made in the Settings app).
    private var loadedServer: URL?
    private var askedOnce = false
    private var downloads: [ObjectIdentifier: URL] = [:]

    // Runs in every page before the app's own scripts. The web app listens for the
    // `margin-pencil` window event (app/js/editor.js → pencilAction('doubleTap' | 'squeeze'));
    // window.marginPencil(action) is the function the native side calls to send it.
    private static let bridgeScript: String = {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1"
        return """
        (function () {
          window.marginNative = { platform: 'ios', app: 'Margin', version: '\(version)', pencil: true,
                                  preferredTapAction: null, preferredSqueezeAction: null };
          if (!window.marginPencil) {
            window.marginPencil = function (action) {
              window.dispatchEvent(new CustomEvent('margin-pencil', { detail: action }));
            };
          }
        })();
        """
    }()

    // MARK: - Setup

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()                   // cookies, IndexedDB, localStorage are kept
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsPictureInPictureMediaPlayback = true
        config.dataDetectorTypes = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        if #available(iOS 15.4, *) { config.preferences.isElementFullscreenEnabled = true }
        config.userContentController.addUserScript(
            WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        web.isOpaque = false
        web.backgroundColor = UIColor(named: "LaunchBackground")
        web.underPageBackgroundColor = UIColor(named: "LaunchBackground")
        if #available(iOS 16.4, *) { web.isInspectable = true }

        // The page itself handles safe areas (viewport-fit=cover + env(safe-area-inset-*)) and
        // scrolling; its viewport tag (user-scalable=no) stops the whole app from pinch-zooming,
        // so the editor gets the pinch for zooming pages. The outer scroll view stays still.
        let scroll = web.scrollView
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.bounces = false
        scroll.alwaysBounceVertical = false
        scroll.alwaysBounceHorizontal = false

        // Apple Pencil double-tap (Pencil 2 and Pro) and squeeze (Pencil Pro)
        let pencil = UIPencilInteraction()
        pencil.delegate = self
        web.addInteraction(pencil)

        // Three fingers held down for a second: reload or change the server address
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(showAppMenu(_:)))
        hold.numberOfTouchesRequired = 3
        hold.minimumPressDuration = 1.0
        hold.cancelsTouchesInView = false
        hold.delegate = self
        web.addGestureRecognizer(hold)

        webView = web
        let root = UIView()
        root.backgroundColor = UIColor(named: "LaunchBackground")
        root.addSubview(web)
        web.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: root.topAnchor),
            web.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])

        spinner.hidesWhenStopped = true
        spinner.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(spinner)
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: root.centerYAnchor),
        ])

        errorView.isHidden = true
        errorView.translatesAutoresizingMaskIntoConstraints = false
        errorView.onRetry = { [weak self] in self?.loadServer(force: true) }
        errorView.onChange = { [weak self] in self?.askForServer(message: nil) }
        root.addSubview(errorView)
        NSLayoutConstraint.activate([
            errorView.topAnchor.constraint(equalTo: root.topAnchor),
            errorView.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            errorView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            errorView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])
        view = root
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(self, selector: #selector(cameBack),
                                               name: UIScene.willEnterForegroundNotification, object: nil)
        loadServer(force: false)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if ServerAddress.current == nil && !askedOnce {
            askedOnce = true
            askForServer(message: nil)
        }
    }

    /// Back from the background: if the address was changed in the Settings app, open the new one.
    @objc private func cameBack() {
        if let server = ServerAddress.current, server != loadedServer { loadServer(force: true) }
        else if ServerAddress.current == nil && presentedViewController == nil { askForServer(message: nil) }
    }

    private func loadServer(force: Bool) {
        guard let server = ServerAddress.current else { return }
        if !force && server == loadedServer { return }
        loadedServer = server
        errorView.isHidden = true
        spinner.startAnimating()
        webView.load(URLRequest(url: server))
    }

    // MARK: - Server address

    private func askForServer(message: String?) {
        let first = ServerAddress.current == nil
        let alert = UIAlertController(
            title: first ? "Welcome to Margin" : "Server address",
            message: message ?? "Type the address of your Margin server, the one you open in Safari. For example: https://notes.example.com",
            preferredStyle: .alert)
        alert.addTextField { field in
            field.placeholder = "https://notes.example.com"
            field.text = ServerAddress.currentText
            field.keyboardType = .URL
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.spellCheckingType = .no
            field.clearButtonMode = .whileEditing
            field.returnKeyType = .go
        }
        if !first {
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        }
        alert.addAction(UIAlertAction(title: "Open", style: .default) { [weak self, weak alert] _ in
            guard let self = self else { return }
            let text = alert?.textFields?.first?.text ?? ""
            guard let url = ServerAddress.normalize(text) else {
                self.askForServer(message: "That doesn't look like a web address. Try something like https://notes.example.com")
                return
            }
            ServerAddress.save(url)
            self.loadServer(force: true)
        })
        present(over: alert)
    }

    @objc private func showAppMenu(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began, presentedViewController == nil else { return }
        let sheet = UIAlertController(title: "Margin", message: ServerAddress.current?.absoluteString,
                                      preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "Reload", style: .default) { [weak self] _ in
            self?.loadServer(force: true)
        })
        sheet.addAction(UIAlertAction(title: "Change server address…", style: .default) { [weak self] _ in
            self?.askForServer(message: nil)
        })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        if let pop = sheet.popoverPresentationController {
            let point = gesture.location(in: view)
            pop.sourceView = view
            pop.sourceRect = CGRect(origin: point, size: CGSize(width: 1, height: 1))
        }
        present(over: sheet)
    }

    /// Presents on top of whatever is already showing (an alert from the page, a share sheet…).
    private func present(over controller: UIViewController) {
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        top.present(controller, animated: true)
    }

    // MARK: - Files out (exported PDFs, downloads) → share sheet

    private func share(_ file: URL) {
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        present(over: sheet)
    }

    private func showMessage(_ title: String, _ text: String) {
        let alert = UIAlertController(title: title, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(over: alert)
    }

    // MARK: - Apple Pencil → page

    private func sendPencil(_ action: String) {
        let tap = Self.name(of: UIPencilInteraction.preferredTapAction)
        var squeeze = "none"
        if #available(iOS 17.5, *) { squeeze = Self.name(of: UIPencilInteraction.preferredSqueezeAction) }
        let js = """
        if (window.marginNative) { window.marginNative.preferredTapAction = '\(tap)'; window.marginNative.preferredSqueezeAction = '\(squeeze)'; }
        window.marginPencil && window.marginPencil('\(action)');
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    /// What the page should do for the action chosen in Settings → Apple Pencil.
    /// The page knows two: 'doubleTap' (switch between the pen and the eraser) and
    /// 'squeeze' (open the tool palette next to the pen tip).
    private static func pageAction(for preferred: UIPencilPreferredAction) -> String? {
        switch preferred {
        case .ignore: return nil
        case .switchEraser, .switchPrevious: return "doubleTap"
        case .showColorPalette, .showInkAttributes: return "squeeze"
        default:
            if #available(iOS 17.5, *) {
                if preferred == .showContextualPalette { return "squeeze" }
                if preferred == .runSystemShortcut { return nil }   // iPadOS runs the shortcut itself
            }
            return "doubleTap"
        }
    }

    private static func name(of preferred: UIPencilPreferredAction) -> String {
        switch preferred {
        case .ignore: return "ignore"
        case .switchEraser: return "switchEraser"
        case .switchPrevious: return "switchPrevious"
        case .showColorPalette: return "showColorPalette"
        case .showInkAttributes: return "showInkAttributes"
        default:
            if #available(iOS 17.5, *) {
                if preferred == .showContextualPalette { return "showContextualPalette" }
                if preferred == .runSystemShortcut { return "runSystemShortcut" }
            }
            return "unknown"
        }
    }
}

// MARK: - UIPencilInteractionDelegate

extension WebViewController: UIPencilInteractionDelegate {
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction,
                           didReceiveTap tap: UIPencilInteraction.Tap) {
        if let action = Self.pageAction(for: UIPencilInteraction.preferredTapAction) { sendPencil(action) }
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction,
                           didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        // act once, when the squeeze is let go (like Apple's own apps)
        guard squeeze.phase == .ended else { return }
        if let action = Self.pageAction(for: UIPencilInteraction.preferredSqueezeAction) { sendPencil(action) }
    }

    /// iPadOS 16–17.4 (Apple Pencil 2 double-tap)
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        if let action = Self.pageAction(for: UIPencilInteraction.preferredTapAction) { sendPencil(action) }
    }
}

// MARK: - Gestures

extension WebViewController: UIGestureRecognizerDelegate {
    /// The three-finger hold never blocks the page's own touches.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}

// MARK: - WKNavigationDelegate

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
            decisionHandler(.allow); return
        }
        switch scheme {
        case "blob", "data", "about", "javascript":
            decisionHandler(.allow)
        case "http", "https":
            // A tapped link to another website opens in Safari; Margin itself stays here.
            let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
            if mainFrame && navigationAction.navigationType == .linkActivated
                && !ServerAddress.isSameServer(url, as: loadedServer) {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
            } else {
                decisionHandler(.allow)
            }
        default:
            // mailto:, tel:, maps… go to the app that handles them
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disposition = http.value(forHTTPHeaderField: "Content-Disposition"),
           disposition.lowercased().hasPrefix("attachment") {
            decisionHandler(.download); return
        }
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimating()
        errorView.isHidden = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    private func failed(_ error: Error) {
        spinner.stopAnimating()
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return }   // became a download
        errorView.show(server: loadedServer?.absoluteString ?? "", detail: error.localizedDescription)
    }

    /// iPadOS stopped the page's process (for example to free memory): start it again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView.url != nil { webView.reload() } else { loadServer(force: true) }
    }
}

// MARK: - WKUIDelegate (alerts, confirms, new windows)

extension WebViewController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // window.open / target=_blank: files are saved, Margin pages open here, other sites in Safari
        guard let url = navigationAction.request.url else { return nil }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "blob" || scheme == "data" {
            webView.startDownload(using: navigationAction.request) { [weak self] download in
                download.delegate = self
            }
        } else if ServerAddress.isSameServer(url, as: loadedServer) {
            webView.load(navigationAction.request)
        } else {
            UIApplication.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(over: alert)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(over: alert)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text)
        })
        present(over: alert)
    }
}

// MARK: - WKDownloadDelegate

extension WebViewController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("Exports", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = suggestedFilename.isEmpty ? "Margin export" : suggestedFilename
        let file = folder.appendingPathComponent(name)
        downloads[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        share(file)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        showMessage("Couldn't save the file", error.localizedDescription)
    }
}

// MARK: - "Can't reach your server" screen

final class LoadErrorView: UIView {
    var onRetry: (() -> Void)?
    var onChange: (() -> Void)?
    private let detailLabel = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(named: "LaunchBackground")

        let title = UILabel()
        title.text = "Can't reach your Margin server"
        title.font = .preferredFont(forTextStyle: .title2)
        title.textAlignment = .center
        title.numberOfLines = 0

        detailLabel.font = .preferredFont(forTextStyle: .body)
        detailLabel.textColor = .secondaryLabel
        detailLabel.textAlignment = .center
        detailLabel.numberOfLines = 0

        var retryConfig = UIButton.Configuration.filled()
        retryConfig.title = "Try again"
        retryConfig.baseBackgroundColor = UIColor(red: 0x0F / 255, green: 0x6E / 255, blue: 0x7A / 255, alpha: 1)
        let retry = UIButton(configuration: retryConfig, primaryAction: UIAction { [weak self] _ in self?.onRetry?() })

        var changeConfig = UIButton.Configuration.plain()
        changeConfig.title = "Change server address"
        let change = UIButton(configuration: changeConfig, primaryAction: UIAction { [weak self] _ in self?.onChange?() })

        let stack = UIStackView(arrangedSubviews: [title, detailLabel, retry, change])
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 460),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: layoutMarginsGuide.trailingAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func show(server: String, detail: String) {
        detailLabel.text = "\(server)\n\n\(detail)\n\nIs Tailscale (or your VPN) turned on, and is the server running?"
        isHidden = false
    }
}

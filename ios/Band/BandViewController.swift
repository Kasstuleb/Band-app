import CoreAudioKit
import UIKit
import WebKit

/// One screen: the web app, filling it. What the app adds to the web page is
/// MIDI (USB and Bluetooth keyboards), saving exported files, and a message
/// when there is no internet on the very first start.
final class BandViewController: UIViewController, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    private let home = URL(string: "https://kasstuleb.github.io/Band-app/")!
    private var webView: WKWebView!
    private let midi = MIDIBridge()
    private let notice = UIStackView()
    private var downloads: [ObjectIdentifier: URL] = [:]

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 27 / 255, green: 26 / 255, blue: 32 / 255, alpha: 1)

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        // with the site named in Info.plist, this lets the web app keep itself for offline use
        config.limitsNavigationsToAppBoundDomains = true
        let content = WKUserContentController()
        content.addUserScript(WKUserScript(source: MIDIBridge.polyfill, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        content.add(self, name: "bandMIDI")
        config.userContentController = content

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view.addSubview(webView)

        midi.onSources = { [weak self] list in
            guard let data = try? JSONSerialization.data(withJSONObject: list), let json = String(data: data, encoding: .utf8) else { return }
            self?.webView.evaluateJavaScript("window.__bandMIDI && window.__bandMIDI.sources(\(json))", completionHandler: nil)
        }
        midi.onMessage = { [weak self] id, bytes in
            let list = bytes.map { String($0) }.joined(separator: ",")
            self?.webView.evaluateJavaScript("window.__bandMIDI && window.__bandMIDI.message('\(id)',[\(list)])", completionHandler: nil)
        }

        buildNotice()
        webView.load(URLRequest(url: home))
    }

    // MARK: no internet on the first start

    private func buildNotice() {
        let title = UILabel()
        title.text = "Band"
        title.font = .systemFont(ofSize: 34, weight: .bold)
        title.textColor = .white
        let text = UILabel()
        text.text = "Band needs the internet the first time it is opened, to fetch itself. After that it works offline. Connect, then try again."
        text.numberOfLines = 0
        text.textColor = UIColor(white: 0.75, alpha: 1)
        text.font = .systemFont(ofSize: 17)
        let again = UIButton(type: .system)
        again.setTitle("Try again", for: .normal)
        again.titleLabel?.font = .systemFont(ofSize: 17, weight: .semibold)
        again.addTarget(self, action: #selector(tryAgain), for: .touchUpInside)
        notice.axis = .vertical
        notice.spacing = 14
        notice.alignment = .leading
        notice.addArrangedSubview(title)
        notice.addArrangedSubview(text)
        notice.addArrangedSubview(again)
        notice.translatesAutoresizingMaskIntoConstraints = false
        notice.isHidden = true
        view.addSubview(notice)
        NSLayoutConstraint.activate([
            notice.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            notice.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            notice.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
            notice.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 28),
        ])
    }

    @objc private func tryAgain() {
        notice.isHidden = true
        webView.isHidden = false
        webView.load(URLRequest(url: home))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        webView.isHidden = true
        notice.isHidden = false
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        notice.isHidden = true
        webView.isHidden = false
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: links, microphone, downloads

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        // a link to anywhere else opens in Safari
        if let url = navigationAction.request.url, let host = url.host, host != home.host, url.scheme == "https" || url.scheme == "http", navigationAction.targetFrame == nil || navigationAction.targetFrame?.isMainFrame == true {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // the system has already asked for the microphone; the page need not ask again each time
        decisionHandler(origin.host == home.host ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(suggestedFilename.isEmpty ? "Band export" : suggestedFilename)
        downloads[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        // hand the exported song, WAV or MIDI file to Files, AirDrop, Mail and so on
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        share.popoverPresentationController?.permittedArrowDirections = []
        present(share, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
    }

    // MARK: MIDI

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "bandMIDI", let what = message.body as? String else { return }
        if what == "start" {
            midi.start()
        } else if what == "bluetooth" {
            showBluetooth()
        }
    }

    /// The system's own list of Bluetooth MIDI keyboards nearby: tap one to connect it.
    private func showBluetooth() {
        let list = CABTMIDICentralViewController()
        list.navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(closeBluetooth))
        let nav = UINavigationController(rootViewController: list)
        nav.modalPresentationStyle = .formSheet
        present(nav, animated: true)
    }

    @objc private func closeBluetooth() {
        dismiss(animated: true)
        midi.start()
    }
}

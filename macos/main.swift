import AppKit
import Foundation
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, NSMenuDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var splashView: NSView!
    private var statusItem: NSStatusItem!
    private var serverProcess: Process?
    private let port = 18460
    private var baseURL: URL { URL(string: "http://127.0.0.1:\(port)")! }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMainMenu()
        setupStatusBar()
        setupWindow()
        showMainWindow()
        ensureServerAndLoad()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = serverProcess, proc.isRunning {
            proc.terminate()
        }
    }

    // Closing the window hides it while keeping menu bar quick switcher alive
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    // MARK: - Window & LLM Hub Style Native Splash

    private func setupWindow() {
        let frame = NSRect(x: 0, y: 0, width: 1240, height: 820)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Gemini Tools · Google Pro 街机多账号控制台"
        window.minSize = NSSize(width: 960, height: 640)
        window.center()
        window.setFrameAutosaveName("GeminiToolsArcadeWindow")
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.toolbarStyle = .unified

        let root = NSView(frame: frame)
        root.autoresizingMask = [.width, .height]
        window.contentView = root

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        webView = WKWebView(frame: root.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        root.addSubview(webView)

        splashView = buildNativeSplashView(frame: root.bounds)
        root.addSubview(splashView)
    }

    private func makeSplashEmblemImage(size: CGFloat) -> NSImage {
        let img = NSImage(size: NSSize(width: size, height: size))
        img.lockFocus()
        if let ctx = NSGraphicsContext.current?.cgContext {
            let cs = CGColorSpaceCreateDeviceRGB()
            let c = CGPoint(x: size * 0.5, y: size * 0.5)
            let outerR = size * 0.44
            let outerRect = CGRect(x: c.x - outerR, y: c.y - outerR, width: outerR * 2, height: outerR * 2)

            // Crisp Google Yellow / Gold arcade rim
            ctx.saveGState()
            ctx.addEllipse(in: outerRect)
            ctx.clip()
            let gold = [
                CGColor(colorSpace: cs, components: [1.0, 0.91, 0.46, 1.0])!,
                CGColor(colorSpace: cs, components: [0.98, 0.74, 0.02, 1.0])!
            ] as CFArray
            if let g = CGGradient(colorsSpace: cs, colors: gold, locations: [0.0, 1.0]) {
                ctx.drawLinearGradient(g, start: CGPoint(x: 0, y: size), end: CGPoint(x: size, y: 0), options: [])
            }
            ctx.restoreGState()

            // Pure white Gemini inner disc
            let innerR = outerR * 0.86
            let innerRect = CGRect(x: c.x - innerR, y: c.y - innerR, width: innerR * 2, height: innerR * 2)
            ctx.setFillColor(CGColor(colorSpace: cs, components: [1.0, 1.0, 1.0, 1.0])!)
            ctx.fillEllipse(in: innerRect)

            // Authentic 4-Color Gemini Sparkle (Red top, Yellow left, Green bottom, Blue right)
            let r = innerR * 0.74
            let tipR = r * 0.055
            let w = r * 0.285
            let p = CGMutablePath()
            p.move(to: CGPoint(x: c.x - tipR * 0.65, y: c.y + r - tipR * 0.55))
            p.addQuadCurve(to: CGPoint(x: c.x + tipR * 0.65, y: c.y + r - tipR * 0.55), control: CGPoint(x: c.x, y: c.y + r + tipR * 0.45))
            p.addCurve(to: CGPoint(x: c.x + r - tipR * 0.55, y: c.y + tipR * 0.65), control1: CGPoint(x: c.x + w * 0.72, y: c.y + w * 1.15), control2: CGPoint(x: c.x + w * 1.15, y: c.y + w * 0.72))
            p.addQuadCurve(to: CGPoint(x: c.x + r - tipR * 0.55, y: c.y - tipR * 0.65), control: CGPoint(x: c.x + r + tipR * 0.45, y: c.y))
            p.addCurve(to: CGPoint(x: c.x + tipR * 0.65, y: c.y - r + tipR * 0.55), control1: CGPoint(x: c.x + w * 1.15, y: c.y - w * 0.72), control2: CGPoint(x: c.x + w * 0.72, y: c.y - w * 1.15))
            p.addQuadCurve(to: CGPoint(x: c.x - tipR * 0.65, y: c.y - r + tipR * 0.55), control: CGPoint(x: c.x, y: c.y - r - tipR * 0.45))
            p.addCurve(to: CGPoint(x: c.x - r + tipR * 0.55, y: c.y - tipR * 0.65), control1: CGPoint(x: c.x - w * 0.72, y: c.y - w * 1.15), control2: CGPoint(x: c.x - w * 1.15, y: c.y - w * 0.72))
            p.addQuadCurve(to: CGPoint(x: c.x - r + tipR * 0.55, y: c.y + tipR * 0.65), control: CGPoint(x: c.x - r - tipR * 0.45, y: c.y))
            p.addCurve(to: CGPoint(x: c.x - tipR * 0.65, y: c.y + r - tipR * 0.55), control1: CGPoint(x: c.x - w * 1.15, y: c.y + w * 0.72), control2: CGPoint(x: c.x - w * 0.72, y: c.y + w * 1.15))
            p.closeSubpath()

            ctx.saveGState()
            ctx.addPath(p)
            ctx.clip()
            ctx.setFillColor(CGColor(colorSpace: cs, components: [0.22, 0.52, 0.96, 1.0])!)
            ctx.fill(innerRect)

            let draws: [(CGPoint, CGFloat, [CGFloat])] = [
                (CGPoint(x: c.x - r * 0.08, y: c.y - r * 0.88), r * 1.02, [0.07, 0.72, 0.33]),
                (CGPoint(x: c.x - r * 0.06, y: c.y + r * 0.88), r * 0.98, [0.98, 0.24, 0.20]),
                (CGPoint(x: c.x - r * 0.52, y: c.y + r * 0.38), r * 0.56, [1.0, 0.48, 0.06]),
                (CGPoint(x: c.x - r * 0.52, y: c.y - r * 0.38), r * 0.56, [0.54, 0.86, 0.14]),
                (CGPoint(x: c.x - r * 0.92, y: c.y), r * 0.84, [1.0, 0.84, 0.0]),
                (CGPoint(x: c.x + r * 0.46, y: c.y), r * 0.92, [0.18, 0.52, 1.0])
            ]
            for (pt, rad, rgb) in draws {
                let cols = [
                    CGColor(colorSpace: cs, components: [rgb[0], rgb[1], rgb[2], 1.0])!,
                    CGColor(colorSpace: cs, components: [rgb[0], rgb[1], rgb[2], 0.90])!,
                    CGColor(colorSpace: cs, components: [rgb[0], rgb[1], rgb[2], 0.0])!
                ] as CFArray
                if let g = CGGradient(colorsSpace: cs, colors: cols, locations: [0.0, 0.45, 1.0]) {
                    ctx.drawRadialGradient(g, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: rad, options: [])
                }
            }
            ctx.restoreGState()
        }
        img.unlockFocus()
        return img
    }

    private func buildNativeSplashView(frame: NSRect) -> NSView {
        let overlay = NSView(frame: frame)
        overlay.autoresizingMask = [.width, .height]
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = NSColor(calibratedRed: 0.973, green: 0.980, blue: 0.992, alpha: 1.0).cgColor

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false

        let emblemView = NSImageView()
        emblemView.imageScaling = .scaleProportionallyUpOrDown
        emblemView.translatesAutoresizingMaskIntoConstraints = false
        emblemView.widthAnchor.constraint(equalToConstant: 112).isActive = true
        emblemView.heightAnchor.constraint(equalToConstant: 112).isActive = true
        emblemView.image = makeSplashEmblemImage(size: 224)

        let title = NSTextField(labelWithString: "Gemini Tools · Arcade Console")
        title.font = NSFont.systemFont(ofSize: 22, weight: .heavy)
        title.textColor = NSColor(calibratedRed: 0.102, green: 0.451, blue: 0.910, alpha: 1.0)

        let subtitle = NSTextField(labelWithString: "正在热身代理护航管道… 加载 Google Pro 账号保险库")
        subtitle.font = NSFont.systemFont(ofSize: 14, weight: .semibold)
        subtitle.textColor = NSColor(calibratedRed: 0.373, green: 0.388, blue: 0.408, alpha: 1.0)

        stack.addArrangedSubview(emblemView)
        stack.addArrangedSubview(title)
        stack.addArrangedSubview(subtitle)
        overlay.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: overlay.centerYAnchor)
        ])
        return overlay
    }

    private func hideNativeSplash() {
        guard !splashView.isHidden else { return }
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.28
            splashView.animator().alphaValue = 0
        }, completionHandler: {
            DispatchQueue.main.async {
                self.splashView.isHidden = true
            }
        })
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        hideNativeSplash()
    }

    // MARK: - Menus & Status Bar

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 Gemini Tools", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        let checkUpdMenu = NSMenuItem(title: "检查更新…", action: #selector(triggerUpdateCheck), keyEquivalent: "")
        checkUpdMenu.target = self
        appMenu.addItem(checkUpdMenu)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 Gemini Tools", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 Gemini Tools", action: #selector(quitApp), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        let winMenuItem = NSMenuItem()
        let winMenu = NSMenu(title: "视图")
        let reloadItem = NSMenuItem(title: "刷新页面", action: #selector(reloadWebView), keyEquivalent: "r")
        reloadItem.target = self
        winMenu.addItem(reloadItem)
        winMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenuItem.submenu = winMenu
        mainMenu.addItem(winMenuItem)

        NSApp.mainMenu = mainMenu
    }

    private func makeStatusBarTemplateIcon() -> NSImage {
        let size: CGFloat = 18
        let img = NSImage(size: NSSize(width: size, height: size))
        img.lockFocus()
        if let ctx = NSGraphicsContext.current?.cgContext {
            // Compact rounded arcade coin/switch outline (distinct from Gemini's standalone sparkle!)
            let rect = CGRect(x: 1.5, y: 1.5, width: size - 3, height: size - 3)
            let path = CGPath(roundedRect: rect, cornerWidth: 4.5, cornerHeight: 4.5, transform: nil)
            ctx.setStrokeColor(NSColor.black.cgColor)
            ctx.setLineWidth(1.5)
            ctx.addPath(path)
            ctx.strokePath()

            // Horizontal double-arrow account switch glyph inside
            ctx.setLineWidth(1.4)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)
            // Top right-pointing arrow
            ctx.move(to: CGPoint(x: 4.8, y: 11.4))
            ctx.addLine(to: CGPoint(x: 13.0, y: 11.4))
            ctx.move(to: CGPoint(x: 10.6, y: 13.4))
            ctx.addLine(to: CGPoint(x: 13.0, y: 11.4))
            ctx.addLine(to: CGPoint(x: 10.6, y: 9.4))
            // Bottom left-pointing arrow
            ctx.move(to: CGPoint(x: 13.2, y: 6.6))
            ctx.addLine(to: CGPoint(x: 5.0, y: 6.6))
            ctx.move(to: CGPoint(x: 7.4, y: 8.6))
            ctx.addLine(to: CGPoint(x: 5.0, y: 6.6))
            ctx.addLine(to: CGPoint(x: 7.4, y: 4.6))
            ctx.strokePath()
        }
        img.unlockFocus()
        img.isTemplate = true
        return img
    }

    private func setupStatusBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            button.image = makeStatusBarTemplateIcon()
            button.title = ""
            button.toolTip = "Gemini Tools · Google Pro 快捷切号"
        }
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu
    }

    private struct QuickSlot {
        let id: String
        let name: String
        let email: String
        let active: Bool
        let hasAuth: Bool
    }

    private func fetchSlotsQuick() -> (slots: [QuickSlot], running: Bool, proxy: String) {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/state") else { return ([], false, "") }
        let sem = DispatchSemaphore(value: 0)
        var slots: [QuickSlot] = []
        var running = false
        var proxy = ""

        var req = URLRequest(url: url, timeoutInterval: 0.7)
        req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        URLSession.shared.dataTask(with: req) { data, _, _ in
            defer { sem.signal() }
            guard let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            if let g = obj["geminiApp"] as? [String: Any] {
                running = g["running"] as? Bool ?? false
            }
            if let ep = obj["effectiveProxy"] as? [String: Any], (ep["enabled"] as? Bool ?? false) {
                proxy = ep["url"] as? String ?? ""
            }
            if let list = obj["desktopSlots"] as? [[String: Any]] {
                for item in list {
                    let id = item["id"] as? String ?? ""
                    let name = item["name"] as? String ?? id
                    let email = item["email"] as? String ?? ""
                    let active = item["active"] as? Bool ?? false
                    let vault = item["vault"] as? [String: Any]
                    let hasAuth = (vault?["hasSnapshot"] as? Bool ?? false) && (vault?["hasAuth"] as? Bool ?? false)
                    slots.append(QuickSlot(id: id, name: name, email: email, active: active, hasAuth: hasAuth))
                }
            }
        }.resume()
        _ = sem.wait(timeout: .now() + 0.8)
        return (slots, running, proxy)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()

        let openItem = NSMenuItem(title: "打开 Gemini Tools 街机控制台", action: #selector(showMainWindow), keyEquivalent: "")
        openItem.target = self
        menu.addItem(openItem)

        let launchItem = NSMenuItem(title: "✦ 代理护航启动 Gemini", action: #selector(handleQuickLaunch), keyEquivalent: "")
        launchItem.target = self
        menu.addItem(launchItem)

        menu.addItem(.separator())

        let info = fetchSlotsQuick()
        let statusLine = NSMenuItem(
            title: info.running
                ? "Gemini 运行中 · 代理: \(info.proxy.isEmpty ? "直连" : info.proxy)"
                : "Gemini 未运行 · 代理: \(info.proxy.isEmpty ? "直连" : info.proxy)",
            action: nil,
            keyEquivalent: ""
        )
        statusLine.isEnabled = false
        menu.addItem(statusLine)

        if info.slots.isEmpty {
            let emptyItem = NSMenuItem(title: "暂无桌面端账号（打开控制台添加或导入）", action: nil, keyEquivalent: "")
            emptyItem.isEnabled = false
            menu.addItem(emptyItem)
        } else {
            let hdr = NSMenuItem(title: "一键切换 Google Pro 账号", action: nil, keyEquivalent: "")
            hdr.isEnabled = false
            menu.addItem(hdr)

            for s in info.slots {
                let mark = s.active ? "●" : (s.hasAuth ? "○" : "◌")
                let sub = s.email.isEmpty ? (s.hasAuth ? "已绑定" : "待登录") : s.email
                let item = NSMenuItem(title: "\(mark) \(s.name)  (\(sub))", action: #selector(handleQuickSwitch(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = [s.id, s.hasAuth ? "switch" : "fresh"]
                menu.addItem(item)
            }
        }

        menu.addItem(.separator())
        let stopItem = NSMenuItem(title: "优雅关闭 Gemini 客户端", action: #selector(handleQuickStop), keyEquivalent: "")
        stopItem.target = self
        menu.addItem(stopItem)

        let browserItem = NSMenuItem(title: "在浏览器中打开控制台", action: #selector(openInBrowser), keyEquivalent: "")
        browserItem.target = self
        menu.addItem(browserItem)

        let updateItem = NSMenuItem(title: "检查新版本更新…", action: #selector(triggerUpdateCheck), keyEquivalent: "")
        updateItem.target = self
        menu.addItem(updateItem)

        menu.addItem(.separator())
        let quitItem = NSMenuItem(title: "退出 Gemini Tools", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
    }

    private func postQuickAction(_ path: String, body: [String: Any] = [:]) {
        guard let url = URL(string: "http://127.0.0.1:\(port)\(path)") else { return }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    @objc private func handleQuickLaunch() { postQuickAction("/api/desktop/launch") }
    @objc private func handleQuickStop() { postQuickAction("/api/desktop/stop") }
    @objc private func openInBrowser() { NSWorkspace.shared.open(baseURL) }

    @objc private func handleQuickSwitch(_ sender: NSMenuItem) {
        guard let pair = sender.representedObject as? [String], pair.count == 2 else { return }
        if pair[1] == "switch" {
            postQuickAction("/api/desktop/slots/\(pair[0])/switch")
        } else {
            showMainWindow()
            postQuickAction("/api/desktop/slots/\(pair[0])/fresh-login")
        }
    }

    @objc private func showMainWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func triggerUpdateCheck() {
        showMainWindow()
        webView.evaluateJavaScript("window.checkUpdatesNow && window.checkUpdatesNow(true)", completionHandler: nil)
    }

    @objc private func reloadWebView() { webView.reload() }
    @objc private func quitApp() { NSApp.terminate(nil) }

    // MARK: - Local Node Server Lifecycle

    private func findNodeBinary() -> String? {
        for path in ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"] {
            if FileManager.default.isExecutableFile(atPath: path) { return path }
        }
        let nvmDir = NSHomeDirectory() + "/.nvm/versions/node"
        if let versions = try? FileManager.default.contentsOfDirectory(atPath: nvmDir) {
            for v in versions.sorted().reversed() {
                let p = "\(nvmDir)/\(v)/bin/node"
                if FileManager.default.isExecutableFile(atPath: p) { return p }
            }
        }
        return nil
    }

    private func locateServerScript() -> String? {
        if let resPath = Bundle.main.resourcePath {
            let bundled = (resPath as NSString).appendingPathComponent("workbench/server.mjs")
            if FileManager.default.fileExists(atPath: bundled) { return bundled }
        }
        if let envPath = ProcessInfo.processInfo.environment["GEMINI_TOOLS_SERVER"],
           FileManager.default.fileExists(atPath: envPath) {
            return envPath
        }
        let cwdFallback = FileManager.default.currentDirectoryPath + "/server.mjs"
        if FileManager.default.fileExists(atPath: cwdFallback) { return cwdFallback }
        return nil
    }

    private func isServerHealthy() -> Bool {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/state") else { return false }
        let sem = DispatchSemaphore(value: 0)
        var ok = false
        var req = URLRequest(url: url, timeoutInterval: 0.4)
        req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            if let http = resp as? HTTPURLResponse, http.statusCode == 200 { ok = true }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 0.5)
        return ok
    }

    private func ensureServerAndLoad() {
        DispatchQueue.global(qos: .userInitiated).async {
            if !self.isServerHealthy() {
                guard let nodeBin = self.findNodeBinary(),
                      let serverScript = self.locateServerScript() else {
                    DispatchQueue.main.async {
                        self.hideNativeSplash()
                        self.showFatalHTML("未找到 Node.js 或 Gemini Tools 服务端脚本。")
                    }
                    return
                }

                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: nodeBin)
                proc.arguments = [serverScript]
                var env = ProcessInfo.processInfo.environment
                env["GEMINI_TOOLS_PORT"] = "\(self.port)"
                env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
                proc.environment = env

                let logDir = NSHomeDirectory() + "/.gemini_tools"
                try? FileManager.default.createDirectory(atPath: logDir, withIntermediateDirectories: true)
                let logPath = logDir + "/app-server.log"
                FileManager.default.createFile(atPath: logPath, contents: nil)
                if let handle = FileHandle(forWritingAtPath: logPath) {
                    handle.seekToEndOfFile()
                    proc.standardOutput = handle
                    proc.standardError = handle
                }

                do {
                    try proc.run()
                    self.serverProcess = proc
                } catch {
                    DispatchQueue.main.async {
                        self.hideNativeSplash()
                        self.showFatalHTML("启动本地服务失败：\(error.localizedDescription)")
                    }
                    return
                }

                for _ in 0..<45 {
                    if self.isServerHealthy() { break }
                    Thread.sleep(forTimeInterval: 0.15)
                }
            }

            DispatchQueue.main.async {
                self.webView.load(URLRequest(url: self.baseURL))
            }
        }
    }

    private func showFatalHTML(_ msg: String) {
        let html = """
        <!doctype html><html><body style="background:#faf4e4;color:#991b1b;font-family:-apple-system,sans-serif;display:flex;height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;">
        <div style="max-width:460px;text-align:center;line-height:1.6;">\(msg)</div>
        </body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "好")
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确认")
        alert.addButton(withTitle: "取消")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
        return nil
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()

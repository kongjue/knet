import Foundation

// Exercise the app's real Swift -> C -> Go bridge with disposable directories.
// Disallow redirects and cookie reuse, including across the two boot cycles.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@main
struct BridgeCheck {
    enum Failure: Error { case bootstrap, authentication, capabilities, shutdown }

    static func run() async throws {
        let base = CommandLine.arguments[1]
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.connectionProxyDictionary = [:]
        config.timeoutIntervalForRequest = 5
        let session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let bridge = CoreBridge.shared
        var previous: String?
        for _ in 0..<2 {
            let app = try bridge.start(workDir: base + "/work", profileDir: base + "/profile",
                                       version: "0.0.0-preview")
            defer { bridge.stop() }
            guard bridge.isAlive(), !app.token.isEmpty, app.token != previous,
                  NavigationPolicy.isAllowedLoopbackURL(app.url, allowedPort: app.port),
                  NavigationPolicy.isAllowedLoopbackURL(app.baseURL, allowedPort: app.port)
            else { throw Failure.bootstrap }

            let api = app.baseURL.appendingPathComponent("api/capabilities")
            for token in [previous, app.token] {
                var request = URLRequest(url: api)
                if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
                let (data, response) = try await session.data(for: request)
                let status = (response as? HTTPURLResponse)?.statusCode
                if token != app.token {
                    guard status == 401 else { throw Failure.authentication }
                    continue
                }
                guard status == 200,
                      let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      body["platform"] as? String == "ios", body["ok"] as? Bool == true,
                      body["upload_supported"] as? Bool == true,
                      body["download_supported"] as? Bool == true
                else { throw Failure.capabilities }
            }
            let (html, page) = try await session.data(from: app.url)
            guard (page as? HTTPURLResponse)?.statusCode == 200,
                  String(decoding: html, as: UTF8.self).contains("KNet")
            else { throw Failure.bootstrap }
            previous = app.token
        }
        guard !bridge.isAlive() else { throw Failure.shutdown }
    }

    static func main() async {
        do {
            try await run()
            print("PASS: iOS bridge on macOS, authenticated UI, capabilities, session rotation and shutdown")
        } catch {
            // Never print requests, token-bearing URLs or native error details.
            print("FAIL: iOS host bridge check", (error as? Failure).map { String(describing: $0) } ?? "runtime")
            exit(1)
        }
    }
}

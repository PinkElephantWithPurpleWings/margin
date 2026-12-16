import Foundation

/// The address of the user's Margin server. Nothing is built in: the app asks on first launch.
/// It is kept in UserDefaults under "serverURL", which is also the field in
/// Settings → Apps → Margin, so it can be changed there too.
enum ServerAddress {
    static let key = "serverURL"

    static var current: URL? {
        normalize(UserDefaults.standard.string(forKey: key) ?? "")
    }

    static var currentText: String {
        UserDefaults.standard.string(forKey: key) ?? ""
    }

    static func save(_ url: URL?) {
        UserDefaults.standard.set(url?.absoluteString ?? "", forKey: key)
    }

    /// Turns what someone typed ("notes.example.com", " https://notes.example.com/ ") into a URL.
    /// No scheme means https. Returns nil when it isn't a usable web address.
    static func normalize(_ raw: String) -> URL? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        let lower = text.lowercased()
        if !lower.hasPrefix("http://") && !lower.hasPrefix("https://") {
            text = "https://" + text
        }
        guard var parts = URLComponents(string: text),
              let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parts.host, !host.isEmpty, !host.contains(" ") else { return nil }
        parts.scheme = scheme
        if parts.path.isEmpty { parts.path = "/" }
        return parts.url
    }

    /// True when `url` belongs to the same server (same scheme, host and port).
    static func isSameServer(_ url: URL, as server: URL?) -> Bool {
        guard let server = server else { return false }
        return url.scheme?.lowercased() == server.scheme?.lowercased()
            && url.host?.lowercased() == server.host?.lowercased()
            && (url.port ?? defaultPort(url)) == (server.port ?? defaultPort(server))
    }

    private static func defaultPort(_ url: URL) -> Int {
        url.scheme?.lowercased() == "http" ? 80 : 443
    }
}

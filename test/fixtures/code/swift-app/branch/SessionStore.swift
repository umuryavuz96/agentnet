final class SessionStore {
    var token: String?
    func save(token: String) { self.token = token }
}

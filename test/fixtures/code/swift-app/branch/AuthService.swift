final class AuthService {
    let api: AuthAPI
    let store: SessionStore
    init(api: AuthAPI, store: SessionStore) { self.api = api; self.store = store }
    func requestCode(email: String) -> Bool {
        api.post(path: "/codes", body: email) == "202"
    }
    func verify(email: String, code: String) -> Bool {
        let token = api.post(path: "/sessions", body: email + code)
        store.save(token: token)
        return true
    }
}

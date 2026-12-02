final class AuthService {
    let api: AuthAPI
    let store: SessionStore
    init(api: AuthAPI, store: SessionStore) { self.api = api; self.store = store }
    func signIn(email: String, password: String) {
        let token = api.post(path: "/sessions", body: email + password)
        store.save(token: token)
    }
}

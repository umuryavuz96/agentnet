final class CodeViewModel {
    let auth: AuthService
    let email: String
    init(auth: AuthService, email: String) { self.auth = auth; self.email = email }
    func verify(code: String) -> Bool { auth.verify(email: email, code: code) }
}

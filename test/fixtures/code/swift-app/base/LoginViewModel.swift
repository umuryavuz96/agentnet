final class LoginViewModel {
    let auth: AuthService
    init(auth: AuthService) { self.auth = auth }
    func title() -> String { "Sign in" }
    func signIn(email: String, password: String) { auth.signIn(email: email, password: password) }
}

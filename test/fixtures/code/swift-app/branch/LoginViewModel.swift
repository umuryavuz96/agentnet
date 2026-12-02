final class LoginViewModel {
    let auth: AuthService
    var codeSent = false
    init(auth: AuthService) { self.auth = auth }
    func title() -> String { "Sign in with a code" }
    func canRequestCode(email: String) -> Bool { email.contains("@") }
    func requestCode(email: String) {
        codeSent = auth.requestCode(email: email)
        if codeSent { CodeView(model: CodeViewModel(auth: auth, email: email)).open() }
    }
}

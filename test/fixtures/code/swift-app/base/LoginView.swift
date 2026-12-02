struct LoginView {
    var model: LoginViewModel
    func body() -> String { model.title() }
    func tapSignIn(email: String, password: String) { model.signIn(email: email, password: password) }
}

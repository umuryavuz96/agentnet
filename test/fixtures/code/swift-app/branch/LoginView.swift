struct LoginView {
    var model: LoginViewModel
    func body() -> String { model.title() }
    func tapEmailMeACode(email: String) {
        if model.canRequestCode(email: email) { model.requestCode(email: email) }
    }
    func resend(email: String) { model.auth.requestCode(email: email) }
}

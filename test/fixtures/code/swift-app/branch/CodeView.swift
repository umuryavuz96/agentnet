struct CodeView {
    var model: CodeViewModel
    func open() {}
    func submit(code: String) { _ = model.verify(code: code) }
}

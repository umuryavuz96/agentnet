protocol Pricing { func price() -> Int }
struct Item: Pricing {
    func price() -> Int { 3 }
}
class Cart {
    var items: [Item] = []
    func total() -> Int { items.map { $0.price() }.reduce(0, +) + Tax().rate() }
}
struct Tax { func rate() -> Int { 1 } }
func checkout() -> Int { Cart().total() }

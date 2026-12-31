// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "SheetSidesHost",
  platforms: [.iOS(.v17)],
  targets: [.executableTarget(name: "SheetSidesHost", path: ".", swiftSettings: [.swiftLanguageMode(.v5)])]
)

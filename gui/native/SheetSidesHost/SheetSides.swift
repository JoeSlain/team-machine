import SwiftUI

// UIKit gives a sheet the window's side insets at every height, but the closed iPhone Duo's
// inset is only its clock column, which a sheet that starts below it never meets. one of these
// in a sheet, and in each page pushed inside it, gives that side back. it returns with the
// finger over the last stretch before the column.
public struct SheetSides: View {
  public var body: some View { SheetSidesAnchor() }
}

private struct SheetSidesAnchor: UIViewRepresentable {
  func makeUIView(context: Context) -> AnchorView { AnchorView() }
  func updateUIView(_ view: AnchorView, context: Context) {}
}

private final class AnchorView: UIView {
  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    var responder = next
    while let current = responder, !(current is UIViewController) { responder = current.next }
    guard var controller = responder as? UIViewController else { return }
    while let parent = controller.parent { controller = parent }
    guard controller.presentingViewController != nil, controller.modalPresentationStyle != .fullScreen else { return }
    let follower = controller.view.subviews.lazy.compactMap { $0 as? SheetFollower }.first ?? SheetFollower(sheet: controller)
    follower.follow()
  }
}

// lays out when its sheet changes height, then follows it on screen until it rests: a sheet let
// go of has its final height at once and springs there, and its sides move with what is seen.
private final class SheetFollower: UIView {
  private static let travel: CGFloat = 80
  private weak var sheet: UIViewController?
  private var link: CADisplayLink?
  private var lastTop: CGFloat = 0
  private var restingFrames = 0

  init(sheet: UIViewController) {
    self.sheet = sheet
    super.init(frame: sheet.view.bounds)
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    isUserInteractionEnabled = false
    sheet.view.insertSubview(self, at: 0)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func layoutSubviews() {
    super.layoutSubviews()
    follow()
  }

  override func willMove(toWindow window: UIWindow?) {
    super.willMove(toWindow: window)
    if window == nil { stop() }
  }

  func follow() {
    restingFrames = 0
    update()
    guard link == nil, window != nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(update))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  private func stop() {
    link?.invalidate()
    link = nil
  }

  @objc private func update() {
    guard #available(iOS 27.1, *), let sheet, let view = sheet.view, let window = view.window else { return }
    let shown = view.layer.presentation() ?? view.layer
    let top = shown.convert(shown.bounds, to: window.layer.presentation() ?? window.layer).minY
    restingFrames = top == lastTop ? restingFrames + 1 : 0
    lastTop = top
    if restingFrames > 10 { stop() }
    let columns = window.reservedRegions(kind: .occlusion).map(\.frame)
    let given = sheet.additionalSafeAreaInsets
    func released(_ inset: CGFloat, _ system: CGFloat, _ meets: (CGRect) -> Bool) -> CGFloat {
      guard inset > 0, let end = columns.filter({ meets($0) && $0.width > inset - 1 }).map(\.maxY).max() else { return 0 }
      return -(system * min(max((top - end) / Self.travel, 0), 1)).rounded()
    }
    let insets = UIEdgeInsets(
      top: 0, left: released(window.safeAreaInsets.left, view.safeAreaInsets.left - given.left) { $0.minX < 1 },
      bottom: 0, right: released(window.safeAreaInsets.right, view.safeAreaInsets.right - given.right) { $0.maxX > window.bounds.maxX - 1 })
    if given != insets { sheet.additionalSafeAreaInsets = insets }
    matchPages(in: sheet, insets)
  }

  // a navigation controller lays its pages out by the window's insets, whatever its sheet gave up.
  private func matchPages(in controller: UIViewController, _ insets: UIEdgeInsets) {
    for child in controller.children {
      if controller is UINavigationController, child.additionalSafeAreaInsets != insets {
        child.additionalSafeAreaInsets = insets
      }
      matchPages(in: child, insets)
    }
  }
}
